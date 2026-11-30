import { db, checked, callback, env, tokens, seal } from "../_shared/base.ts";
Deno.serve(async (req) => {
  const target = new URL(env("APP_URL"));
  target.hash = "agendas";
  try {
    const q = new URL(req.url).searchParams;
    const state = checked(
      await db
        .from("oauth_states")
        .delete()
        .eq("state", q.get("state"))
        .gt("expires", new Date().toISOString())
        .select()
        .single(),
    );
    const member = checked(
      await db.from("members").select("uid").eq("seat", state.seat).single(),
    );
    if (!member || state.uid !== member.uid || !q.get("code"))
      throw new Error();
    const t = await tokens({
      grant_type: "authorization_code",
      redirect_uri: callback(),
      code: q.get("code")!,
      code_verifier: state.verifier,
    });
    const profile = await fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      { headers: { Authorization: "Bearer " + t.access_token } },
    );
    if (!profile.ok) throw new Error();
    const info = await profile.json();
    const {
      data: { user },
    } = await db.auth.admin.getUserById(member.uid);
    if (
      !info.email_verified ||
      !user?.identities?.some(
        (i) => i.provider === "google" && i.identity_data?.sub === info.sub,
      ) ||
      !t.refresh_token
    )
      throw new Error();
    checked(
      await db
        .from("connections")
        .upsert({ seat: state.seat, secret: await seal(t.refresh_token) }),
    );
  } catch {
    target.hash = "agendas?connexion=erreur";
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location: target.href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
});
