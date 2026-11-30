import { db, checked, google, Fault, env } from "./base.ts";
import { instant, syncFailure } from "./event.ts";
type Job = {
  day: string;
  kind: "matin" | "soir";
  version: number;
  lease: string;
  attempts: number;
};
async function runJob(j: Job, dest: { seat: number; calendar: string }) {
  const slot = checked(
    await db
      .from("slots")
      .select("*")
      .eq("day", j.day)
      .eq("kind", j.kind)
      .single(),
  );
  if (slot.version !== j.version) return;
  const cfg = checked(await db.from("settings").select("*").single());
  const match = { day: j.day, kind: j.kind };
  const link = checked(
    await db.from("event_links").select("*").match(match).maybeSingle(),
  );
  const g = await google(dest.seat),
    base = "calendars/" + encodeURIComponent(dest.calendar) + "/events";
  const seed = env("SUPABASE_URL") + j.day + j.kind;
  const digest = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed)),
    ),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
  const id = link?.event_id ?? digest + "a" + j.version;
  const path = base + "/" + id;
  const requireOk = (r: Response) => {
    if (!r.ok) throw new Fault(r.status, "Synchronisation impossible");
  };
  if (slot.owner <= 0 && !link) return;
  const response = await g.request(path);
  let remote = null;
  if (response.ok) {
    remote = await response.json();
    if (remote.status === "cancelled") remote = null;
  } else if (![404, 410].includes(response.status)) requireOk(response);
  const marker = remote?.extendedProperties?.private?.hiro;
  if (remote && marker !== digest) throw new Fault(409, "Événement non géré");
  if (link && (!remote || remote.etag !== link.etag))
    throw new Fault(409, "Modification externe");
  if (slot.owner <= 0) {
    requireOk(
      await g.request(path, {
        method: "DELETE",
        headers: { "If-Match": link.etag },
      }),
    );
    checked(await db.from("event_links").delete().match(match));
    return;
  }
  const member = checked(
    await db
      .from("members")
      .select("name")
      .eq("seat", slot.owner)
      .maybeSingle(),
  );
  const name =
    member?.name ??
    checked(
      await db
        .from("invitations")
        .select("name")
        .eq("seat", slot.owner)
        .single(),
    )!.name;
  const start = instant(j.day, cfg[j.kind]);
  const end = start + cfg.minutes * 60000;
  const body = {
    summary:
      name +
      " - " +
      (j.kind === "matin" ? "Dépôt crèche" : "Récupération crèche"),
    start: {
      dateTime: new Date(start).toISOString(),
      timeZone: "Europe/Paris",
    },
    end: { dateTime: new Date(end).toISOString(), timeZone: "Europe/Paris" },
    extendedProperties: { private: { hiro: digest } },
  };
  const same =
    remote &&
    remote.summary === body.summary &&
    Date.parse(remote.start.dateTime) === start &&
    Date.parse(remote.end.dateTime) === end;
  if (remote && !link && !same)
    throw new Fault(409, "Rapprochement nécessaire");
  if (!same) {
    const res = await g.request(remote ? path : base, {
      method: remote ? "PATCH" : "POST",
      headers: remote ? { "If-Match": link.etag } : {},
      body: JSON.stringify(remote ? body : { ...body, id }),
    });
    requireOk(res);
    remote = await res.json();
  }
  checked(
    await db
      .from("event_links")
      .upsert({ ...match, event_id: id, etag: remote.etag }),
  );
}
export async function worker() {
  const dest = checked(await db.from("destination").select("*").maybeSingle());
  if (!dest) return { pending: true };
  const jobs = checked(await db.rpc("claim_jobs")) as Job[];
  for (const j of jobs) {
    let result;
    try {
      await runJob(j, dest);
      result = {
        status: "synchronisé",
        attempts: 0,
        next_at: new Date(Date.now() + 86400000).toISOString(),
      };
    } catch (e) {
      result = syncFailure(e instanceof Fault ? e.status : 503, j.attempts);
    }
    checked(
      await db.from("sync_jobs").update(result).match({
        day: j.day,
        kind: j.kind,
        version: j.version,
        lease: j.lease,
      }),
    );
  }
  return { processed: jobs.length };
}
