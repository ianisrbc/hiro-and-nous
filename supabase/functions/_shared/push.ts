// Web Push sans dépendance : VAPID (RFC 8292) et chiffrement aes128gcm (RFC 8291).
import { db, checked, env } from "./base.ts";
const enc = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;
export const b64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
export const unb64url = (s: string): Bytes =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
    c.charCodeAt(0),
  );
const concat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
};
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, [
    "deriveBits",
  ]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt, info },
      key,
      bytes * 8,
    ),
  );
}
/** Chiffre un message pour un abonnement (p256dh et auth en base64url). */
export async function encrypt(
  payload: string,
  p256dh: string,
  auth: string,
  salt = crypto.getRandomValues(new Uint8Array(16)),
) {
  const uaPublic = unb64url(p256dh);
  const local = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;
  const asPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", local.publicKey),
  );
  const peer = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: peer },
      local.privateKey,
      256,
    ),
  );
  const ikm = await hkdf(
    unb64url(auth),
    shared,
    concat(enc.encode("WebPush: info\0"), uaPublic, asPublic),
    32,
  );
  const cek = await hkdf(
    salt,
    ikm,
    enc.encode("Content-Encoding: aes128gcm\0"),
    16,
  );
  const nonce = await hkdf(
    salt,
    ikm,
    enc.encode("Content-Encoding: nonce\0"),
    12,
  );
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, [
    "encrypt",
  ]);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      key,
      concat(enc.encode(payload), new Uint8Array([2])),
    ),
  );
  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}
/** En-tête Authorization VAPID pour l'origine du service push. */
export async function vapid(endpoint: string) {
  const pub = unb64url(env("VAPID_PUBLIC_KEY"));
  const key = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: b64url(pub.slice(1, 33)),
      y: b64url(pub.slice(33, 65)),
      d: env("VAPID_PRIVATE_KEY"),
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const part = (o: unknown) => b64url(enc.encode(JSON.stringify(o)));
  const unsigned =
    part({ typ: "JWT", alg: "ES256" }) +
    "." +
    part({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      sub: Deno.env.get("VAPID_SUBJECT") || "mailto:hiro@example.invalid",
    });
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      enc.encode(unsigned),
    ),
  );
  return (
    "vapid t=" +
    unsigned +
    "." +
    b64url(signature) +
    ", k=" +
    env("VAPID_PUBLIC_KEY")
  );
}
type Note = {
  id: string;
  body: string;
  kind: string;
  url: string | null;
  recipient: number | null;
};
type Subscription = {
  endpoint: string;
  seat: number;
  p256dh: string;
  auth: string;
};
/** Envoie les notifications récentes pas encore poussées, selon les préférences de chacun. */
export async function pushPending() {
  if (!Deno.env.get("VAPID_PRIVATE_KEY")) return { pushed: 0 };
  const waiting: { id: string }[] =
    checked(
      await db
        .from("notifications")
        .select("id")
        .is("pushed_at", null)
        .gt("created_at", new Date(Date.now() - 3600000).toISOString())
        .order("created_at")
        .limit(20),
    ) ?? [];
  if (!waiting.length) return { pushed: 0 };
  // Réclamer les lignes : un second appel simultané ne les renverra pas.
  const notes: Note[] =
    checked(
      await db
        .from("notifications")
        .update({ pushed_at: new Date().toISOString() })
        .is("pushed_at", null)
        .in(
          "id",
          waiting.map((n) => n.id),
        )
        .select("id,body,kind,url,recipient"),
    ) ?? [];
  const subs: Subscription[] =
    checked(await db.from("push_subscriptions").select("*")) ?? [];
  const prefs: { seat: number; muted: string[] }[] =
    checked(await db.from("push_prefs").select("*")) ?? [];
  let pushed = 0;
  const gone = new Set<string>();
  for (const n of notes)
    for (const s of subs) {
      if (n.recipient !== null && n.recipient !== s.seat) continue;
      if (prefs.find((p) => p.seat === s.seat)?.muted.includes(n.kind))
        continue;
      try {
        const res = await fetch(s.endpoint, {
          method: "POST",
          headers: {
            Authorization: await vapid(s.endpoint),
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: "86400",
            Urgency: n.kind === "urgent" ? "high" : "normal",
          },
          body: await encrypt(
            JSON.stringify({
              title: "Hiro & Nous",
              body: n.body,
              url: n.url || "#accueil",
              tag: n.kind === "urgent" ? "urgent-" + n.id : n.kind,
            }),
            s.p256dh,
            s.auth,
          ),
          signal: AbortSignal.timeout(10000),
        });
        if (res.status === 404 || res.status === 410) gone.add(s.endpoint);
        else if (res.ok) pushed++;
        await res.body?.cancel();
      } catch {
        /* Service push injoignable : la notification reste visible dans l'app. */
      }
    }
  if (gone.size)
    checked(
      await db
        .from("push_subscriptions")
        .delete()
        .in("endpoint", [...gone]),
    );
  return { pushed };
}
/** Tâches de fond du foyer : push en attente, rappels de papiers, purge. */
export async function household() {
  checked(await db.rpc("document_reminders"));
  checked(await db.rpc("purge_household"));
  return pushPending();
}
