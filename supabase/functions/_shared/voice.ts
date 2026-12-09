// Assistant vocal du foyer sur l'API Claude (Haiku 5.5), avec une boucle d'outils manuelle.
// Il lit et écrit les courses et les tâches, lit le planning et prépare des demandes
// que l'autre parent doit accepter. Il n'a aucun accès aux codes, documents ni à la santé.
import Anthropic from "npm:@anthropic-ai/sdk@1.19.0";
import { asUser, db, checked, env, Fault } from "./base.ts";
import { guessAisle, splitQty } from "./aisles.ts";
import {
  label,
  monday,
  plus,
  today,
  windowSlots,
  weekday,
} from "./planning.ts";
type Client = ReturnType<typeof asUser>;
export type Undo = {
  table: "groceries" | "todos";
  id: string;
  op: "delete" | "uncheck";
};
type Ctx = {
  user: Client;
  seat: number;
  names: Map<number, string>;
  undo: Undo[];
  done: string[];
};
const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/œ/g, "oe")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
const day = (v: unknown) => {
  if (typeof v !== "string" || !/^\d{4}-\d\d-\d\d$/.test(v))
    throw new Error("Date attendue au format AAAA-MM-JJ.");
  return v;
};
const who = (ctx: Ctx, v: unknown) =>
  v === "moi" ? ctx.seat : v === "autre" ? 3 - ctx.seat : null;
const person = (ctx: Ctx, n: number | null) =>
  n === null
    ? "nous deux"
    : n === -1
      ? "crèche fermée"
      : n === 0
        ? "personne"
        : (ctx.names.get(n) ?? "l’autre parent");
const fail = (r: { error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
};
export const tools: Anthropic.Tool[] = [
  {
    name: "courses_lister",
    description:
      "Liste des courses à acheter, par rayon. À utiliser pour un récapitulatif des courses ou pour vérifier si un article y est déjà.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "courses_ajouter",
    description:
      "Ajoute un ou plusieurs articles à la liste de courses commune. La quantité est facultative (ex. « 12 », « 1 kg »).",
    input_schema: {
      type: "object",
      properties: {
        articles: {
          type: "array",
          minItems: 1,
          maxItems: 15,
          items: {
            type: "object",
            properties: {
              nom: { type: "string" },
              quantite: { type: "string" },
            },
            required: ["nom"],
          },
        },
      },
      required: ["articles"],
    },
  },
  {
    name: "courses_cocher",
    description:
      "Marque comme achetés des articles de la liste (correspondance approximative sur le nom).",
    input_schema: {
      type: "object",
      properties: { noms: { type: "array", items: { type: "string" } } },
      required: ["noms"],
    },
  },
  {
    name: "taches_lister",
    description:
      "Tâches communes non faites, avec échéance, personne et tags. Le ménage correspond au tag « ménage » : utilise tag=ménage pour savoir qui gère le ménage.",
    input_schema: {
      type: "object",
      properties: {
        tag: { type: "string", description: "Tag sans #, en minuscules" },
        personne: { type: "string", enum: ["moi", "autre", "nous"] },
      },
    },
  },
  {
    name: "tache_ajouter",
    description:
      "Ajoute une tâche commune. Échéance et personne facultatives (par défaut : nous deux, sans échéance).",
    input_schema: {
      type: "object",
      properties: {
        titre: { type: "string" },
        echeance: { type: "string", description: "AAAA-MM-JJ" },
        pour: { type: "string", enum: ["moi", "autre", "nous"] },
        tags: { type: "array", items: { type: "string" }, maxItems: 8 },
      },
      required: ["titre"],
    },
  },
  {
    name: "planning_lire",
    description:
      "Qui fait le dépôt (matin) et la récupération (soir) à la crèche, jour par jour, sur 31 jours au plus.",
    input_schema: {
      type: "object",
      properties: {
        debut: { type: "string", description: "AAAA-MM-JJ" },
        fin: { type: "string", description: "AAAA-MM-JJ inclus" },
      },
      required: ["debut", "fin"],
    },
  },
  {
    name: "demande_express",
    description:
      "Le parent qui parle ne peut pas assurer son créneau d'aujourd'hui ou de demain : envoie une demande urgente à l'autre parent, qui doit l'accepter.",
    input_schema: {
      type: "object",
      properties: {
        jour: { type: "string", description: "AAAA-MM-JJ" },
        moment: { type: "string", enum: ["matin", "soir"] },
        message: { type: "string", maxLength: 140 },
      },
      required: ["jour", "moment"],
    },
  },
  {
    name: "fermeture_proposer",
    description:
      "Propose de fermer la crèche (vacances, fermeture, maladie) sur une période de 60 jours au plus. L'autre parent doit valider.",
    input_schema: {
      type: "object",
      properties: {
        debut: { type: "string", description: "AAAA-MM-JJ" },
        fin: { type: "string", description: "AAAA-MM-JJ inclus" },
        motif: { type: "string", description: "Ex. « Vacances de Noël »" },
      },
      required: ["debut", "fin", "motif"],
    },
  },
];
type Input = Record<string, unknown>;
export async function runTool(ctx: Ctx, name: string, input: Input) {
  const { user } = ctx;
  switch (name) {
    case "courses_lister": {
      const r = await user
        .from("groceries")
        .select("name,qty,aisle")
        .is("done_at", null)
        .order("aisle");
      fail(r);
      return r.data?.length
        ? r.data
            .map(
              (g) => `${g.aisle}: ${g.name}${g.qty ? " (" + g.qty + ")" : ""}`,
            )
            .join("\n")
        : "La liste de courses est vide.";
    }
    case "courses_ajouter": {
      const items = (Array.isArray(input.articles) ? input.articles : [])
        .slice(0, 15)
        .map((a: { nom?: unknown; quantite?: unknown }) => {
          const split = splitQty(String(a.nom ?? ""));
          const qty = String(a.quantite ?? "").trim() || split.qty;
          return {
            name: split.name.slice(0, 80),
            qty: qty ? qty.slice(0, 30) : null,
            aisle: guessAisle(split.name),
          };
        })
        .filter((a) => a.name.trim());
      if (!items.length) throw new Error("Aucun article à ajouter.");
      const r = await user.from("groceries").insert(items).select("id,name");
      fail(r);
      for (const g of r.data ?? []) {
        ctx.undo.push({ table: "groceries", id: g.id, op: "delete" });
        ctx.done.push("Ajouté : " + g.name);
      }
      return "Ajouté : " + items.map((i) => i.name).join(", ") + ".";
    }
    case "courses_cocher": {
      const wanted = (Array.isArray(input.noms) ? input.noms : []).map((n) =>
        fold(String(n)),
      );
      const r = await user
        .from("groceries")
        .select("id,name")
        .is("done_at", null);
      fail(r);
      const hits = (r.data ?? []).filter((g) =>
        wanted.some(
          (w) => w && (fold(g.name).includes(w) || w.includes(fold(g.name))),
        ),
      );
      if (!hits.length) return "Aucun de ces articles n’est sur la liste.";
      const u = await user
        .from("groceries")
        .update({ done_at: new Date().toISOString() })
        .in(
          "id",
          hits.map((h) => h.id),
        );
      fail(u);
      for (const h of hits) {
        ctx.undo.push({ table: "groceries", id: h.id, op: "uncheck" });
        ctx.done.push("Coché : " + h.name);
      }
      return "Coché : " + hits.map((h) => h.name).join(", ") + ".";
    }
    case "taches_lister": {
      let q = user
        .from("todos")
        .select("title,due,assignee,tags,repeat")
        .is("done_at", null)
        .order("due", { nullsFirst: false })
        .limit(40);
      if (typeof input.tag === "string" && input.tag)
        q = q.contains("tags", [
          fold(input.tag).replace(/^#/, "") === "menage"
            ? "ménage"
            : input.tag.toLowerCase().replace(/^#/, ""),
        ]);
      if (input.personne === "nous") q = q.is("assignee", null);
      else if (input.personne) q = q.eq("assignee", who(ctx, input.personne)!);
      const r = await q;
      fail(r);
      if (!r.data?.length) return "Aucune tâche ouverte correspondante.";
      return r.data
        .map(
          (t) =>
            `${t.title} · pour ${person(ctx, t.assignee)}` +
            (t.due ? " · échéance " + t.due : "") +
            (t.repeat ? " · chaque " + t.repeat : "") +
            (t.tags.length ? " · #" + t.tags.join(" #") : ""),
        )
        .join("\n");
    }
    case "tache_ajouter": {
      const title = String(input.titre ?? "")
        .trim()
        .slice(0, 200);
      if (!title) throw new Error("Titre manquant.");
      const tags = (Array.isArray(input.tags) ? input.tags : [])
        .map((t) =>
          String(t)
            .toLowerCase()
            .replace(/^#/, "")
            .replace(/,/g, "")
            .trim()
            .slice(0, 30),
        )
        .filter((t, i, all) => t && all.indexOf(t) === i)
        .slice(0, 8);
      const r = await user
        .from("todos")
        .insert({
          title,
          due: input.echeance ? day(input.echeance) : null,
          assignee: who(ctx, input.pour),
          tags,
        })
        .select("id")
        .single();
      fail(r);
      ctx.undo.push({ table: "todos", id: r.data!.id, op: "delete" });
      ctx.done.push("Tâche : " + title);
      return "Tâche ajoutée.";
    }
    case "planning_lire": {
      const first = day(input.debut),
        last = day(input.fin);
      if (last < first || last > plus(first, 30))
        throw new Error("Période de 31 jours au plus.");
      const cfg = checked(await db.from("settings").select("*").single());
      const saved =
        checked(
          await db.from("slots").select("*").gte("day", first).lte("day", last),
        ) ?? [];
      const days =
        Math.round((Date.parse(last) - Date.parse(first)) / 86400000) + 1;
      const slots = windowSlots(first, cfg, saved, days);
      if (!slots.length) return "Pas de crèche sur cette période.";
      return slots
        .map(
          (s) =>
            `${s.day} (${label(s.day, { weekday: "long" })}) ${s.kind === "matin" ? "dépôt " + cfg.matin.slice(0, 5) : "récupération " + cfg.soir.slice(0, 5)} : ${person(ctx, s.owner)}`,
        )
        .join("\n");
    }
    case "demande_express": {
      const r = await user.rpc("ask_cover", {
        d: day(input.jour),
        k: input.moment === "soir" ? "soir" : "matin",
        note:
          typeof input.message === "string"
            ? input.message.slice(0, 140)
            : null,
      });
      fail(r);
      ctx.done.push("Demande express envoyée");
      return "Demande envoyée. L’autre parent doit l’accepter.";
    }
    case "fermeture_proposer": {
      const r = await user.rpc("close_period", {
        first: day(input.debut),
        last: day(input.fin),
        motif: String(input.motif ?? "Fermeture").slice(0, 60),
        direct: false,
      });
      fail(r);
      ctx.done.push("Fermeture proposée");
      return "Fermeture proposée. L’autre parent doit la valider.";
    }
  }
  throw new Error("Outil inconnu.");
}
function system(ctx: Ctx) {
  const now = today(),
    name = ctx.names.get(ctx.seat) ?? "un parent";
  return [
    `Tu es l’assistant vocal de Hiro & Nous, l’app privée d’un couple qui s’occupe de leur enfant Hiro. Les deux parents sont ${[...ctx.names.values()].join(" et ")}. Tu parles avec ${name}.`,
    `Aujourd’hui : ${label(now)} (${now}), fuseau Europe/Paris. Cette semaine va du ${monday(now)} au ${plus(monday(now), 6)}. Demain : ${plus(now, 1)}. Jour ISO : ${weekday(now)}.`,
    "Ta réponse est lue à voix haute : une à trois phrases courtes, en français, sans liste, sans markdown, sans emoji.",
    "Utilise les outils pour toute information sur les courses, les tâches ou le planning ; n’invente rien. Le ménage, ce sont les tâches avec le tag « ménage ».",
    "Les courses et les tâches sont modifiées tout de suite (l’app propose Annuler). Un changement de planning n’est jamais appliqué par toi : c’est une demande que l’autre parent doit accepter, dis-le.",
    "Tu n’as pas accès aux codes, aux documents ni aux informations de santé : si on te les demande, invite à ouvrir l’onglet Infos.",
    "Si la demande est ambiguë (date, créneau), pose une seule question courte.",
  ].join("\n");
}
async function monthTokens() {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const rows: { input_tokens: number; output_tokens: number }[] =
    checked(
      await db
        .from("assistant_usage")
        .select("input_tokens,output_tokens")
        .gte("created_at", start.toISOString()),
    ) ?? [];
  return rows.reduce((n, r) => n + r.input_tokens + r.output_tokens, 0);
}
export async function voice(seat: number, token: string, text: unknown) {
  if (typeof text !== "string" || !text.trim() || text.length > 500)
    throw new Fault(400, "Demande invalide");
  const cap = Number(Deno.env.get("ASSISTANT_MONTHLY_TOKENS") || 3_000_000);
  if ((await monthTokens()) >= cap)
    throw new Fault(
      429,
      "Plafond mensuel de l’assistant atteint. Il revient le 1er du mois.",
    );
  const members: { seat: number; name: string }[] =
    checked(await db.from("members").select("seat,name").order("seat")) ?? [];
  const ctx: Ctx = {
    user: asUser(token),
    seat,
    names: new Map(members.map((m) => [m.seat, m.name])),
    undo: [],
    done: [],
  };
  const client = new Anthropic({
    apiKey: env("ANTHROPIC_API_KEY"),
    maxRetries: 1,
    timeout: 30000,
  });
  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: text.trim() },
  ];
  let input = 0,
    output = 0,
    reply = "";
  try {
    for (let turn = 0; turn < 6; turn++) {
      const res = await client.messages.create({
        model: Deno.env.get("ASSISTANT_MODEL") || "claude-haiku-5-5",
        max_tokens: 2048,
        output_config: { effort: "low" },
        system: system(ctx),
        tools,
        messages,
      });
      input += res.usage.input_tokens;
      output += res.usage.output_tokens;
      if (res.stop_reason === "refusal") {
        reply = "Je ne peux pas répondre à cette demande.";
        break;
      }
      const calls = res.content.filter((b) => b.type === "tool_use");
      reply = res.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join(" ")
        .trim();
      if (res.stop_reason !== "tool_use" || !calls.length) break;
      messages.push({ role: "assistant", content: res.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const call of calls) {
        try {
          results.push({
            type: "tool_result",
            tool_use_id: call.id,
            content: await runTool(ctx, call.name, (call.input ?? {}) as Input),
          });
        } catch (e) {
          results.push({
            type: "tool_result",
            tool_use_id: call.id,
            content: (e as Error).message || "Échec de l’opération.",
            is_error: true,
          });
        }
      }
      messages.push({ role: "user", content: results });
    }
  } catch (e) {
    if (e instanceof Anthropic.APIError)
      throw new Fault(
        e.status === 429 ? 429 : 502,
        e.status === 429
          ? "L’assistant est très sollicité. Réessayez dans un instant."
          : "Assistant momentanément indisponible.",
      );
    throw e;
  } finally {
    if (input || output)
      await db
        .from("assistant_usage")
        .insert({ seat, input_tokens: input, output_tokens: output });
  }
  return {
    reply: (
      reply ||
      (ctx.done.length
        ? "C’est fait."
        : "Je n’ai pas compris, pouvez-vous reformuler ?")
    ).slice(0, 1000),
    done: ctx.done,
    undo: ctx.undo,
  };
}
