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
  notes: { id: string; body: string }[];
  jobs: { status: string; day: string; kind: string }[];
  busy: { starts: string; ends: string; seat: number; expires: string }[];
  todos: Todo[];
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
      .limit(10),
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
  };
}
