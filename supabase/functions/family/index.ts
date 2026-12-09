import { env, identity, db, checked, Fault } from "../_shared/base.ts";
import {
  consent,
  calendars,
  saveCalendar,
  availability,
} from "../_shared/calendar.ts";
import { assistant, transcribe } from "../_shared/assistant.ts";
import { worker } from "../_shared/sync.ts";
import { voice } from "../_shared/voice.ts";
import { codes } from "../_shared/codes.ts";
const actionLabels = new Map([
  ["audio", "la dictée"],
  ["chat", "l’assistant"],
  ["connect", "la connexion Google"],
  ["list", "la liste des agendas"],
  ["save", "la sélection des agendas"],
  ["busy", "la vérification des disponibilités"],
  ["retry", "le réessai de synchronisation"],
  ["voice", "l’assistant vocal"],
  ["code", "les codes du foyer"],
  ["push", "l’activation des notifications"],
]);
Deno.serve(async (req) => {
  const origin = new URL(env("APP_URL")).origin;
  const headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
  };
  if (req.headers.get("Origin") && req.headers.get("Origin") !== origin)
    return new Response(null, { status: 403 });
  if (req.method === "OPTIONS") return new Response(null, { headers });
  try {
    if (req.method !== "POST") throw new Fault(405, "Méthode non autorisée");
    const { seat, uid, token } = await identity(req);
    const audio = req.headers.get("Content-Type")?.startsWith("audio/");
    const limit = audio ? 5_000_000 : 16000;
    const reader = req.body?.getReader();
    if (!reader) throw new Fault(400, "Requête vide");
    let bytes = 0;
    const parts: Uint8Array<ArrayBuffer>[] = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > limit) {
        await reader.cancel();
        throw new Fault(413, "Envoi trop volumineux");
      }
      parts.push(new Uint8Array(value));
    }
    const body = new Blob(parts, {
      type: req.headers.get("Content-Type") || "",
    });
    const p = audio ? { action: "audio" } : JSON.parse(await body.text());
    const label = actionLabels.get(p?.action);
    if (!label || (p.action === "audio" && !audio))
      throw new Fault(400, "Action inconnue");
    const seconds = checked(
      await db.rpc("reserve_action", { person: seat, operation: p.action }),
    );
    if (seconds > 0) {
      const time = new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        hour: "2-digit",
        minute: "2-digit",
      }).format(Date.now() + seconds * 1000);
      return Response.json(
        {
          error:
            "Limite horaire pour " +
            label +
            ". Réessayez à " +
            time +
            " (heure de Paris).",
        },
        {
          status: 429,
          headers: { ...headers, "Retry-After": String(seconds) },
        },
      );
    }
    let data;
    switch (p.action) {
      case "audio":
        data = await transcribe(body);
        break;
      case "chat":
        data = await assistant(seat, p.text, p.start);
        break;
      case "voice":
        data = await voice(seat, token, p.text);
        break;
      case "push":
        data = { key: Deno.env.get("VAPID_PUBLIC_KEY") ?? null };
        break;
      case "code":
        data = await codes(seat, p);
        break;
      case "connect":
        data = await consent(seat, uid);
        break;
      case "list":
        data = await calendars(seat);
        break;
      case "save":
        data = await saveCalendar(seat, p.personal, p.shared);
        break;
      case "busy":
        data = await availability(p.start, p.end);
        break;
      case "retry":
        checked(
          await db
            .from("sync_jobs")
            .update({
              attempts: 0,
              next_at: new Date().toISOString(),
              status: "en attente",
            })
            .in("status", [
              "échec temporaire",
              "reconnexion requise",
              "conflit externe",
            ]),
        );
        data = await worker();
        break;
      default:
        throw new Fault(400, "Action inconnue");
    }
    return Response.json(data, { headers });
  } catch (e) {
    return Response.json(
      {
        error:
          e instanceof Fault
            ? e.message
            : "Service indisponible, réessayez plus tard.",
      },
      { status: e instanceof Fault ? e.status : 503, headers },
    );
  }
});
