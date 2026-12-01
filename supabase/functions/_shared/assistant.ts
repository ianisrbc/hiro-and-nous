import { availability } from "./calendar.ts";
import {
  balance,
  windowSlots,
  periodDays,
  weekday,
  blocked,
  label,
  type Slot,
} from "./planning.ts";
import { db, checked, env, Fault, jsonResult } from "./base.ts";
import { instant } from "./event.ts";
const endpoint = "https://api.groq.com/openai/v1/";
async function call(path: string, body: FormData | string) {
  return jsonResult(
    await fetch(endpoint + path, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env("GROQ_API_KEY"),
        ...(typeof body === "string"
          ? { "Content-Type": "application/json" }
          : {}),
      },
      body,
      signal: AbortSignal.timeout(40000),
    }),
    "Groq",
  );
}
export async function transcribe(blob: Blob) {
  if (
    !blob.size ||
    blob.size > 5_000_000 ||
    !/^audio\/(mp4|webm|ogg|mpeg|wav)/.test(blob.type)
  )
    throw new Fault(400, "Format ou taille audio invalide");
  const form = new FormData();
  form.set(
    "file",
    blob,
    "message." +
      (blob.type.includes("mp4")
        ? "m4a"
        : blob.type.split("/")[1].split(";")[0]),
  );
  form.set(
    "model",
    Deno.env.get("GROQ_WHISPER_MODEL") || "whisper-large-v3-turbo",
  );
  form.set("language", "fr");
  const r = await call("audio/transcriptions", form);
  return { text: String(r.text).slice(0, 2000) };
}
export async function assistant(person: number, text: string, start: string) {
  if (
    typeof text !== "string" ||
    !text.trim() ||
    text.length > 2000 ||
    !/^\d{4}-\d\d-\d\d$/.test(start)
  )
    throw new Fault(400, "Demande invalide");
  const cfg = checked(await db.from("settings").select("*").single());
  const end = new Date(Date.parse(start) + 13 * 86400000)
    .toISOString()
    .slice(0, 10);
  const saved =
    checked(
      await db.from("slots").select("*").gte("day", start).lte("day", end),
    ) ?? [];
  const rules = checked(await db.from("rules").select("*")) ?? [],
    busy =
      checked(
        await db
          .from("busy")
          .select("*")
          .gt("expires", new Date().toISOString()),
      ) ?? [];
  const history = (
    checked(
      await db
        .from("messages")
        .select("assistant,body")
        .eq("seat", person)
        .order("created_at", { ascending: false })
        .limit(4),
    ) ?? []
  ).reverse();
  const prefs = checked(
    await db.from("preferences").select("seat,body").limit(12),
  );
  const slots = windowSlots(start, cfg, saved).map((slot) => {
    const at = instant(slot.day, cfg[slot.kind]);
    const available = [1, 2].filter(
      (p) =>
        !rules.some(
          (r) =>
            r.seat === p &&
            r.kind === slot.kind &&
            (r.day === slot.day ||
              r.weekday === (new Date(slot.day).getUTCDay() || 7)),
        ) &&
        !busy.some(
          (b) =>
            b.seat === p &&
            Date.parse(b.starts) < at + cfg.minutes * 60000 &&
            Date.parse(b.ends) > at,
        ),
    );
    return { ...slot, available };
  });
  const tool = {
    type: "function",
    function: {
      name: "propose_swap",
      description: "Préparer une modification à confirmer",
      parameters: {
        type: "object",
        properties: {
          changes: {
            type: "array",
            items: {
              type: "object",
              properties: {
                index: { type: "integer" },
                owner: { type: "integer", enum: [1, 2] },
              },
              required: ["index", "owner"],
            },
          },
        },
        required: ["changes"],
      },
    },
  };
  const r = await call(
    "chat/completions",
    JSON.stringify({
      model: Deno.env.get("GROQ_CHAT_MODEL") || "openai/gpt-oss-20b",
      temperature: 0.1,
      max_completion_tokens: 1200,
      tools: [
        tool,
        {
          type: "function",
          function: {
            name: "reserve_recurring",
            description:
              "Préparer pour le parent qui parle tous les créneaux d’un jour de semaine sur une période inclusive, même future ou hors du planning affiché.",
            parameters: {
              type: "object",
              properties: {
                first: {
                  type: "string",
                  description: "Premier jour de la période YYYY-MM-DD",
                },
                last: {
                  type: "string",
                  description: "Dernier jour inclus YYYY-MM-DD",
                },
                weekday: {
                  type: "integer",
                  minimum: 1,
                  maximum: 7,
                  description: "1=lundi, 7=dimanche",
                },
                kind: { type: "string", enum: ["matin", "soir"] },
              },
              required: ["first", "last", "weekday", "kind"],
            },
          },
        },

        ...[
          {
            name: "get_planning",
            description: "Lire le planning à une date précise",
            field: "day",
          },
          {
            name: "get_availability",
            description: "Lire les contraintes connues pour une date",
            field: "day",
          },
          {
            name: "propose_preference",
            description:
              "Formuler une préférence à faire confirmer explicitement",
            field: "preference",
          },
          {
            name: "optimize_planning",
            description: "Calculer une répartition équitable sur la période",
            field: "",
          },
        ].map((t) => ({
          type: "function",
          function: {
            name: t.name,
            description: t.description,
            parameters: {
              type: "object",
              properties: t.field ? { [t.field]: { type: "string" } } : {},
              required: t.field ? [t.field] : [],
            },
          },
        })),
      ],
      messages: [
        {
          role: "system",
          content:
            "Assistant familial francophone. Utilise les indices (base zéro) des créneaux. Propose un échange équilibré si possible. Si date ou intention ambiguë demande une précision. La disponibilité Google peut être inconnue. Ne prétends jamais appliquer de changement. Les réponses courtes précisent la demande précédente. Pour « m’occuper de », « prendre » ou « réserver » des créneaux récurrents, utilise reserve_recurring dès que le jour, le moment et la période sont connus. Un mois de fin inclus va jusqu’à son dernier jour. Ne demande pas de préférence ni d’échange. Un planning futur vide peut être créé.",
        },
        {
          role: "user",
          content: JSON.stringify({
            today: new Intl.DateTimeFormat("sv-SE", {
              timeZone: "Europe/Paris",
            }).format(new Date()),
            person,
            slots,
            prefs,
          }),
        },
        ...history
          .filter(
            (_, idx) =>
              !(
                idx === history.length - 1 &&
                !history[idx].assistant &&
                history[idx].body === text
              ),
          )
          .map((h) => ({
            role: h.assistant ? "assistant" : "user",
            content: String(h.body).slice(0, 2000),
          })),
        { role: "user", content: text },
      ],
    }),
  );
  const m = r.choices?.[0]?.message;
  if (!m) throw new Fault(502, "Réponse IA illisible");
  let reply = String(m.content || "").slice(0, 2000);
  const changes: Slot[] = [];
  let preference: string | null = null;
  if (m.tool_calls?.length) {
    const fn = m.tool_calls[0].function;
    const args = JSON.parse(fn.arguments);
    if (fn.name === "reserve_recurring") {
      const days = periodDays(args.first, args.last);
      if (
        !days ||
        !Number.isInteger(args.weekday) ||
        args.weekday < 1 ||
        args.weekday > 7 ||
        !["matin", "soir"].includes(args.kind)
      )
        throw new Fault(
          422,
          "Précisez une période de six mois maximum, un jour et un créneau.",
        );
      const scheduled =
        checked(
          await db
            .from("slots")
            .select("*")
            .gte("day", args.first)
            .lte("day", args.last),
        ) ?? [];
      const warnings = (await availability(args.first, args.last)).warnings;
      const periods =
        checked(
          await db
            .from("busy")
            .select("*")
            .gt("expires", new Date().toISOString()),
        ) ?? [];
      const exceptions: string[] = [];
      let assigned = 0;
      for (const s of windowSlots(args.first, cfg, scheduled, days).filter(
        (s) => s.kind === args.kind && weekday(s.day) === args.weekday,
      )) {
        const at = instant(s.day, cfg[s.kind]);
        if (s.owner === person) {
          assigned++;
          continue;
        }
        if (
          s.owner === -1 ||
          blocked(s, person, rules) ||
          periods.some(
            (b) =>
              b.seat === person &&
              Date.parse(b.starts) < at + cfg.minutes * 60000 &&
              Date.parse(b.ends) > at,
          )
        ) {
          exceptions.push(label(s.day));
          continue;
        }
        changes.push({ ...s, owner: person as 1 | 2 });
      }
      reply = changes.length
        ? "Je vous propose " +
          changes.length +
          " créneaux : " +
          changes
            .map(
              (c) =>
                label(c.day, { day: "numeric", month: "short" }) + " " + c.kind,
            )
            .join(", ") +
          ". Relisez le lot pour l’appliquer."
        : "Aucun nouveau créneau à proposer sur cette période.";
      if (assigned) reply += " Déjà attribués à vous : " + assigned + ".";
      if (exceptions.length)
        reply +=
          " Hors proposition (fermé ou indisponible) : " +
          exceptions.join(", ") +
          ".";
      if (warnings.length) reply += " " + warnings.join(" ");
    } else if (fn.name === "propose_preference") {
      if (
        typeof args.preference !== "string" ||
        !args.preference.trim() ||
        args.preference.length > 500
      )
        throw new Fault(422, "Préférence invalide");
      preference = args.preference.trim();
      reply = "Préférence à confirmer : " + preference;
    } else if (fn.name === "get_planning" || fn.name === "get_availability") {
      if (
        typeof args.day !== "string" ||
        args.day < start ||
        args.day > end ||
        !/^\d{4}-\d\d-\d\d$/.test(args.day)
      )
        throw new Fault(422, "Date hors période");
      const selected = slots.filter((s) => s.day === args.day);
      reply = selected.length
        ? label(args.day) +
          " — " +
          selected
            .map(
              (s) =>
                s.kind +
                " : " +
                (fn.name === "get_planning"
                  ? s.owner < 0
                    ? "fermé"
                    : s.owner
                      ? "parent " + s.owner
                      : "à attribuer"
                  : s.available.length
                    ? "aucun conflit connu pour " +
                      s.available.map((p) => "parent " + p).join(" et ")
                    : "deux parents indisponibles"),
            )
            .join(". ")
        : "Aucun créneau pour cette date.";
    } else if (fn.name === "optimize_planning") {
      const constraints = slots.flatMap((s) =>
        [1, 2]
          .filter((p) => !s.available.includes(p))
          .map((seat) => ({ day: s.day, kind: s.kind, weekday: null, seat })),
      );
      changes.push(...balance(slots, constraints));
      reply = changes.length
        ? "Répartition équilibrée à examiner."
        : "La répartition respecte déjà les contraintes et l’équilibre possible.";
    } else if (fn.name === "propose_swap") {
      const parsed = args.changes;
      if (!Array.isArray(parsed) || !parsed.length || parsed.length > 28)
        throw new Fault(502, "Suggestion invalide");
      const seen = new Set();
      for (const c of parsed) {
        const s = slots[c.index];
        if (
          !Number.isInteger(c.index) ||
          !s ||
          seen.has(c.index) ||
          s.owner === -1 ||
          s.owner === c.owner ||
          !s.available.includes(c.owner)
        )
          throw new Fault(422, "Suggestion incompatible avec les contraintes");
        seen.add(c.index);
        changes.push({
          day: s.day,
          kind: s.kind,
          version: s.version,
          owner: c.owner,
        });
      }
    } else throw new Fault(422, "Outil inconnu");
    if (changes.length && fn.name !== "reserve_recurring") {
      const counts = [1, 2].map(
        (p) =>
          slots.filter(
            (s) =>
              (changes.find((c) => c.day === s.day && c.kind === s.kind)
                ?.owner ?? s.owner) === p,
          ).length,
      );
      reply =
        "Répartition proposée : " +
        counts[0] +
        " créneaux pour le parent 1 et " +
        counts[1] +
        " pour le parent 2. Vous pouvez ajouter cette proposition au lot.";
    }
  }
  if (!reply) throw new Fault(502, "Réponse vide");
  checked(
    await db
      .from("messages")
      .insert({ seat: person, body: reply, assistant: true }),
  );
  return { reply, changes, preference, revision: cfg.revision };
}
