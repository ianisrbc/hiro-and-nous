import { createClient } from "npm:@supabase/supabase-js@2.119.2";
export function env(k: string) {
  const v = Deno.env.get(k);
  if (!v) throw new Error("Configuration serveur incomplète");
  return v;
}
export const db = createClient(
  env("SUPABASE_URL"),
  env("SUPABASE_SERVICE_ROLE_KEY"),
  { auth: { persistSession: false, autoRefreshToken: false } },
);
export function checked<T>(r: { data: T; error: unknown }) {
  if (r.error) throw new Error("Opération en base impossible");
  return r.data;
}
export class Fault extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function identity(req: Request) {
  const token = req.headers.get("Authorization")?.replace(/^Bearer /, "");
  if (!token) throw new Fault(401, "Connexion requise");
  const {
    data: { user },
    error,
  } = await db.auth.getUser(token);
  if (error || !user) throw new Fault(401, "Session expirée");
  const member = checked(
    await db.from("members").select("seat").eq("uid", user.id).maybeSingle(),
  );
  if (!member) throw new Fault(403, "Invitation requise");
  return { seat: Number(member.seat), uid: user.id, token };
}
/** Client soumis aux droits du parent connecté (RLS, auteur imposé par la base). */
export function asUser(token: string) {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: "Bearer " + token } },
  });
}
export const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
export const un64 = (s: string) =>
  Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function aes() {
  return crypto.subtle.importKey(
    "raw",
    un64(env("CALENDAR_KEY")),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}
export async function seal(s: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return (
    b64(iv) +
    "." +
    b64(
      new Uint8Array(
        await crypto.subtle.encrypt(
          { name: "AES-GCM", iv },
          await aes(),
          new TextEncoder().encode(s),
        ),
      ),
    )
  );
}
export async function unseal(s: string) {
  const [iv, c] = s.split(".");
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: un64(iv) },
      await aes(),
      un64(c),
    ),
  );
}
export const callback = () =>
  env("SUPABASE_URL") + "/functions/v1/google-calendar-callback";
export async function tokens(fields: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      ...fields,
      client_id: env("GOOGLE_CLIENT_ID"),
      client_secret: env("GOOGLE_CLIENT_SECRET"),
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok)
    throw new Fault(
      res.status === 400 ? 401 : 503,
      "Connexion Google à renouveler ou service momentanément indisponible",
    );
  return await res.json();
}
export async function google(seat: number) {
  const con = checked(
    await db.from("connections").select("*").eq("seat", seat).maybeSingle(),
  );
  if (!con) throw new Fault(409, "Agenda à connecter");
  const { access_token } = await tokens({
    grant_type: "refresh_token",
    refresh_token: await unseal(con.secret),
  });
  return {
    personal: con.personal as string[],
    request: (path: string, init: RequestInit = {}) =>
      fetch("https://www.googleapis.com/calendar/v3/" + path, {
        ...init,
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: "Bearer " + access_token,
          "Content-Type": "application/json",
          ...init.headers,
        },
      }),
  };
}
export async function jsonResult(
  r: Response,
  provider: "Google Agenda" | "Groq" = "Google Agenda",
) {
  if (r.ok) return await r.json();
  if (r.status === 429)
    throw new Fault(
      429,
      "Quota de " + provider + " atteint. Réessayez plus tard.",
    );
  if (provider === "Groq") {
    const body = await r.json().catch(() => null);
    const code = body?.error?.code;
    if (
      r.status === 404 ||
      code === "model_decommissioned" ||
      code === "model_not_found"
    )
      throw new Fault(
        502,
        "Le modèle configuré est indisponible sur ce compte Groq.",
      );
    if (r.status === 401 || r.status === 403)
      throw new Fault(
        502,
        "Groq refuse l’accès. Vérifiez la clé et les modèles autorisés côté serveur.",
      );
    if (code === "tool_use_failed")
      throw new Fault(
        422,
        "L’assistant n’a pas pu préparer cette proposition. Précisez le jour et le créneau.",
      );
  }
  throw new Fault(502, provider + " a renvoyé une erreur (" + r.status + ").");
}
