export type Todo = {
  id: string;
  title: string;
  notes: string | null;
  due: string | null;
  assignee: number | null;
  tags: string[];
  created_by: number;
  created_at: string;
  done_at: string | null;
  done_by: number | null;
  repeat?: "semaine" | "mois" | null;
  rotate?: boolean;
};
/** Qui : toutes, une place précise, ou les tâches communes (non attribuées). */
export type Who = "toutes" | "communes" | number;
export type Filter = { who: Who; tag: string | null; done: boolean };
export const MAX_TAGS = 8;
/** "Crèche, courses ,crèche" → ["crèche", "courses"] */
export function parseTags(input: string | string[]): string[] {
  const parts = Array.isArray(input) ? input : input.split(",");
  const tags: string[] = [];
  for (const raw of parts) {
    const tag = raw.replace(/^#/, "").trim().toLowerCase().slice(0, 30).trim();
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags.slice(0, MAX_TAGS);
}
/** Tags existants, les plus utilisés d'abord. */
export function allTags(todos: Todo[]): string[] {
  const count = new Map<string, number>();
  for (const t of todos)
    for (const tag of t.tags) count.set(tag, (count.get(tag) ?? 0) + 1);
  return [...count]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr"))
    .map(([tag]) => tag);
}
export function matches(t: Todo, f: Filter): boolean {
  if (!!t.done_at !== f.done) return false;
  if (f.tag && !t.tags.includes(f.tag)) return false;
  if (f.who === "communes") return t.assignee === null;
  if (typeof f.who === "number") return t.assignee === f.who;
  return true;
}
export type Group = "retard" | "aujourdhui" | "avenir" | "sans" | "faites";
export const groupTitles: Record<Group, string> = {
  retard: "En retard",
  aujourdhui: "Aujourd’hui",
  avenir: "À venir",
  sans: "Sans échéance",
  faites: "Faites",
};
export function groupOf(t: Todo, day: string): Group {
  if (t.done_at) return "faites";
  if (!t.due) return "sans";
  if (t.due < day) return "retard";
  if (t.due === day) return "aujourdhui";
  return "avenir";
}
/** Regroupe et trie : échéance la plus proche d'abord, puis création. */
export function grouped(todos: Todo[], day: string) {
  const order: Group[] = ["retard", "aujourdhui", "avenir", "sans", "faites"];
  const sorted = [...todos].sort((a, b) =>
    a.done_at || b.done_at
      ? (b.done_at ?? "").localeCompare(a.done_at ?? "")
      : (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
        a.created_at.localeCompare(b.created_at),
  );
  return order
    .map((g) => ({
      group: g,
      items: sorted.filter((t) => groupOf(t, day) === g),
    }))
    .filter((g) => g.items.length);
}
/** Tâches à mettre en avant sur l'accueil : en retard ou du jour, pour moi ou communes. */
export function urgent(todos: Todo[], seat: number, day: string): Todo[] {
  return grouped(
    todos.filter(
      (t) =>
        !t.done_at &&
        t.due &&
        t.due <= day &&
        (t.assignee === null || t.assignee === seat),
    ),
    day,
  ).flatMap((g) => g.items);
}
/** "Acheter des couches #courses" → titre "Acheter des couches", tags ["courses"] */
export function quickParse(text: string): { title: string; tags: string[] } {
  const tags: string[] = [];
  const title = text
    .replace(/(^|\s)#([^\s#,]+)/g, (_m, space: string, tag: string) => {
      tags.push(tag);
      return space;
    })
    .replace(/\s+/g, " ")
    .trim();
  return { title, tags: parseTags(tags) };
}
