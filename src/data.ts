import { createClient } from "@supabase/supabase-js";
import { plus, type Rule, type Slot, type Settings } from "./planning";
import type { Todo } from "./todoModel";
export const client =
  import.meta.env.VITE_SUPABASE_URL &&
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
    ? createClient(
        import.meta.env.VITE_SUPABASE_URL,
        import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      )
    : null;
export function api() {
  if (!client) throw new Error("Connexion Supabase à configurer.");
  return client;
}
export function value<T>(r: { data: T; error: { message: string } | null }) {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}
export async function edge<T>(
  body: Record<string, unknown> | Blob,
): Promise<T> {
  const res = await api().functions.invoke("family", {
    body,
    headers: body instanceof Blob ? { "Content-Type": body.type } : undefined,
  });
  if (res.error) {
    let hint;
    try {
      hint = (await res.error.context.json()).error;
    } catch {
      /* Network failure */
    }
    throw new Error(hint || "Connexion au service impossible.");
  }
  return res.data;
}
export type Proposal = {
  id: string;
  author: number;
  changes: Slot[];
  revision: number;
  status: string;
  created_at: string;
  kind?: "lot" | "fermeture" | "express";
  label?: string | null;
  note?: string | null;
  expires_at?: string | null;
};
export type Note = {
  id: string;
  body: string;
  kind?: string;
  url?: string | null;
  recipient?: number | null;
  read_at?: string | null;
  created_at?: string;
};
export type Grocery = {
  id: string;
  name: string;
  qty: string | null;
  aisle: string;
  created_by: number;
  created_at: string;
  done_at: string | null;
  done_by: number | null;
};
export type Info = {
  id: string;
  section: "sante" | "tailles" | "contacts" | "maison";
  label: string;
  value: string;
  phone: string | null;
  position: number;
  measured_on: string | null;
  updated_by: number | null;
  updated_at: string;
};
export type InfoHistory = {
  id: string;
  info_id: string;
  value: string;
  measured_on: string;
};
export type Code = { id: string; label: string; updated_at: string };
export type Doc = {
  id: string;
  title: string;
  path: string;
  mime: string;
  size: number;
  expires: string | null;
  created_by: number;
  created_at: string;
};
export type Data = {
  initialized: boolean;
  members: { seat: number; uid: string; name: string }[];
  settings: Settings;
  slots: Slot[];
  previous: Slot[];
  rules: Rule[];
  proposals: Proposal[];
  messages: { id: string; seat: number; assistant: boolean; body: string }[];
  prefs: { id: string; seat: number; body: string }[];
  notes: Note[];
  jobs: { status: string; day: string; kind: string }[];
  busy: { starts: string; ends: string; seat: number; expires: string }[];
  todos: Todo[];
  groceries: Grocery[];
  infos: Info[];
  codes: Code[];
  documents: Doc[];
  muted: string[];
};
export async function load(start: string): Promise<Data> {
  const db = api(),
    end = plus(start, 13);
  value(await db.rpc("join_family"));
  const [
    members,
    context,
    settings,
    slots,
    rules,
    proposals,
    messages,
    prefs,
    notes,
    jobs,
    busy,
    todos,
    groceries,
    infos,
    codes,
    documents,
    prefsPush,
  ] = await Promise.all([
    db.from("members").select("*").order("seat"),
    db.rpc("planning_context"),
    db.from("settings").select("*").single(),
    db
      .from("slots")
      .select("*")
      .gte("day", plus(start, -14))
      .lte("day", end)
      .order("day"),
    db.from("rules").select("*"),
    db
      .from("proposals")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100),
    db
      .from("messages")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(60),
    db.from("preferences").select("*"),
    db
      .from("notifications")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(30),
    db
      .from("sync_jobs")
      .select("day,kind,status")
      .gte("day", start)
      .lte("day", end),
    db.from("busy").select("*").gt("expires", new Date().toISOString()),
    db
      .from("todos")
      .select("*")
      .or(
        "done_at.is.null,done_at.gte." +
          new Date(Date.now() - 30 * 86400000).toISOString(),
      )
      .order("created_at")
      .limit(500),
    db
      .from("groceries")
      .select("*")
      .or(
        "done_at.is.null,done_at.gte." +
          new Date(Date.now() - 90 * 86400000).toISOString(),
      )
      .order("created_at")
      .limit(1000),
    db.from("infos").select("*").order("position").order("label"),
    db.from("codes").select("id,label,updated_at").order("label"),
    db.from("documents").select("*").order("title"),
    db.from("push_prefs").select("muted"),
  ]);
  const people = value(members) ?? [];
  if (!people.length)
    throw new Error("Ce compte ne dispose pas d’une invitation au foyer.");
  const all = value(slots) ?? [];
  return {
    initialized: value(context).initialized,
    members: (value(context).people ?? people).map(
      (p: { seat: number; name: string }) => ({
        ...p,
        uid: people.find((m) => m.seat === p.seat)?.uid ?? "",
      }),
    ),
    settings: value(settings)!,
    slots: all.filter((s) => s.day >= start),
    previous: all.filter((s) => s.day < start),
    rules: value(rules) ?? [],
    proposals: value(proposals) ?? [],
    messages: (value(messages) ?? []).reverse(),
    prefs: value(prefs) ?? [],
    notes: value(notes) ?? [],
    jobs: value(jobs) ?? [],
    busy: value(busy) ?? [],
    todos: value(todos) ?? [],
    groceries: value(groceries) ?? [],
    infos: value(infos) ?? [],
    codes: value(codes) ?? [],
    documents: value(documents) ?? [],
    muted: (value(prefsPush) ?? [])[0]?.muted ?? [],
  };
}
