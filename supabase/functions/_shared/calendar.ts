import {
  db,
  env,
  checked,
  Fault,
  b64,
  callback,
  google,
  jsonResult,
} from "./base.ts";
export async function consent(seat: number, uid: string) {
  const state = crypto.randomUUID(),
    verifier = crypto.randomUUID() + crypto.randomUUID();
  const challenge = b64(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  checked(
    await db
      .from("oauth_states")
      .delete()
      .lt("expires", new Date().toISOString()),
  );
  checked(
    await db
      .from("oauth_states")
      .insert({
        seat,
        uid,
        state,
        verifier,
        expires: new Date(Date.now() + 600000).toISOString(),
      }),
  );
  const scopes = [
    "calendar.calendarlist.readonly",
    "calendar.events",
    "calendar.freebusy",
  ].map((x) => "https://www.googleapis.com/auth/" + x);
  return {
    url:
      "https://accounts.google.com/o/oauth2/v2/auth?" +
      new URLSearchParams({
        client_id: env("GOOGLE_CLIENT_ID"),
        redirect_uri: callback(),
        response_type: "code",
        scope: ["openid", "email", ...scopes].join(" "),
        access_type: "offline",
        prompt: "consent",
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }),
  };
}
export async function calendars(seat: number) {
  const g = await google(seat);
  const items: { id: string; summary: string; accessRole: string }[] = [];
  let next = "";
  do {
    const page = await jsonResult(
      await g.request(
        "users/me/calendarList?" +
          new URLSearchParams({
            fields: "items(id,summary,accessRole),nextPageToken",
            maxResults: "250",
            pageToken: next,
          }),
      ),
    );
    items.push(...(page.items ?? []));
    next = page.nextPageToken;
  } while (next);
  return {
    items,
    personal: g.personal,
    shared: checked(
      await db.from("destination").select("seat,calendar").maybeSingle(),
    ),
  };
}
export async function saveCalendar(
  seat: number,
  personal: string[],
  shared: string,
) {
  const list = await calendars(seat);
  if (
    !Array.isArray(personal) ||
    personal.length > 12 ||
    personal.some((id) => !list.items.some((x) => x.id === id))
  )
    throw new Fault(400, "Sélection personnelle invalide");
  if (personal.includes(list.shared?.calendar ?? shared))
    throw new Fault(400, "Séparez les agendas personnels et commun.");
  if (
    shared &&
    !list.shared &&
    Deno.env.get("TEST_CALENDAR_ONLY") === "true" &&
    !list.items.some((c) => c.id === shared && /\btest\b/i.test(c.summary))
  )
    throw new Fault(
      400,
      "Pour la recette, choisissez un agenda dont le nom contient le mot Test.",
    );
  if (shared && !list.shared) {
    if (
      !list.items.some(
        (x) => x.id === shared && ["writer", "owner"].includes(x.accessRole),
      )
    )
      throw new Fault(400, "Agenda commun non accessible en écriture");
    checked(
      await db.from("destination").insert({ id: 1, seat, calendar: shared }),
    );
  }

  checked(await db.from("connections").update({ personal }).eq("seat", seat));
  checked(await db.rpc("replace_busy", { person: seat, periods: [] }));
  return { ok: true };
}
export async function availability(start: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(start)) throw new Fault(400, "Date invalide");
  const min = Date.parse(start + "T00:00Z") - 86400000;
  const warnings: string[] = [];
  for (const seat of [1, 2]) {
    try {
      const g = await google(seat);
      if (!g.personal.length) throw new Error();
      const reply = await jsonResult(
        await g.request("freeBusy", {
          method: "POST",
          body: JSON.stringify({
            timeMin: new Date(min).toISOString(),
            timeMax: new Date(min + 17 * 86400000).toISOString(),
            items: g.personal.map((id) => ({ id })),
          }),
        }),
      );
      const periods = g.personal.flatMap((id) => {
        const c = reply.calendars[id];
        if (!c || c.errors) throw new Error();
        return c.busy;
      });
      checked(await db.rpc("replace_busy", { person: seat, periods }));
    } catch {
      warnings.push(
        "Disponibilités Google inconnues pour le parent " + seat + ".",
      );
    }
  }
  return { warnings };
}
