export type Kind = "matin" | "soir";
export type Owner = 0 | 1 | 2 | -1; // libre, les deux parents, fermé
export type Slot = { day: string; kind: Kind; owner: Owner; version: number };
export type Change = Slot;
export type Rule = {
  id?: string;
  seat: number;
  day: string | null;
  weekday: number | null;
  kind: Kind;
};
export type Settings = {
  days: number[];
  matin: string;
  soir: string;
  minutes: number;
  revision: number;
};
export const defaults: Settings = {
  days: [1, 2, 3, 4, 5],
  matin: "08:00",
  soir: "17:00",
  minutes: 15,
  revision: 0,
};
export const today = (d = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(d);
export const date = (day: string) => new Date(day + "T12:00:00Z");
export function plus(day: string, n: number) {
  const d = date(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const weekday = (day: string) => date(day).getUTCDay() || 7;
export const monday = (day: string) => plus(day, 1 - weekday(day));
export const key = (s: Pick<Slot, "day" | "kind">) => s.day + s.kind;
export const label = (
  day: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "long",
    day: "numeric",
    month: "long",
  },
) =>
  date(day).toLocaleDateString("fr-FR", {
    ...options,
    timeZone: "Europe/Paris",
  });
export function windowSlots(
  start: string,
  settings: Settings,
  saved: Slot[],
  days = 14,
) {
  const slots: Slot[] = [];
  for (let i = 0; i < days; i++) {
    const day = plus(start, i);
    for (const kind of ["matin", "soir"] as const) {
      const found = saved.find((s) => s.day === day && s.kind === kind);
      if (found) slots.push(found);
      else if (settings.days.includes(weekday(day)))
        slots.push({ day, kind, owner: 0, version: 0 });
    }
  }
  return slots;
}
export const blocked = (s: Slot, seat: number, rules: Rule[]) =>
  rules.some(
    (r) =>
      r.seat === seat &&
      r.kind === s.kind &&
      (r.day === s.day || r.weekday === weekday(s.day)),
  );
// Allocate forced slots first, then minimize total imbalance and retain existing assignments on ties.
export function balance(slots: Slot[], rules: Rule[]): Change[] {
  const counts = [0, 0, 0],
    assigned = new Map<string, Owner>();
  const options = (s: Slot) =>
    ([1, 2] as const).filter((i) => !blocked(s, i, rules));
  const open = slots
    .filter((s) => s.owner !== -1)
    .sort(
      (a, b) =>
        options(a).length - options(b).length ||
        Number(b.owner > 0) - Number(a.owner > 0),
    );
  const flexible: Slot[] = [];
  for (const s of open) {
    const opts = options(s);
    if (opts.length === 2) {
      flexible.push(s);
      continue;
    }
    const owner = opts[0] ?? 0;
    assigned.set(key(s), owner);
    counts[owner]++;
  }
  const targets = [
    Math.floor(open.filter((s) => options(s).length).length / 2),
    Math.ceil(open.filter((s) => options(s).length).length / 2),
  ];
  const present = flexible.filter((s) => s.owner === 1).length;
  const target = targets
    .map((t) => Math.max(0, Math.min(flexible.length, t - counts[1])))
    .sort((a, b) => Math.abs(a - present) - Math.abs(b - present))[0];
  flexible.sort((a, b) => rank(a.owner) - rank(b.owner));
  flexible.forEach((s, i) => assigned.set(key(s), i < target ? 1 : 2));
  return slots.flatMap((s) =>
    assigned.has(key(s)) && assigned.get(key(s)) !== s.owner
      ? [{ ...s, owner: assigned.get(key(s))! }]
      : [],
  );
}
function rank(o: Owner) {
  return o === 1 ? 0 : o === 0 ? 1 : 2;
}

// Keep one final assignment per slot. Returning to its committed owner removes it from the lot.
export function mergeBatch(
  existing: Slot[],
  incoming: Slot[],
  committed: Slot[],
): Slot[] {
  const changes = new Map(existing.map((s) => [key(s), s]));
  for (const next of incoming) {
    const saved = committed.find((s) => key(s) === key(next));
    const previous = changes.get(key(next));
    if (
      (saved?.version ?? 0) !== next.version ||
      (previous && previous.version !== next.version)
    )
      throw new Error(
        "Ce créneau a changé. Retirez-le du brouillon et relisez son affectation.",
      );
    if ((saved?.owner ?? 0) === next.owner) changes.delete(key(next));
    else changes.set(key(next), next);
  }
  if (changes.size > 28)
    throw new Error("Un lot peut contenir jusqu’à 28 créneaux.");
  return [...changes.values()].sort((a, b) => key(a).localeCompare(key(b)));
}

export function periodDays(start: string, end: string) {
  const valid = (s: string) =>
    typeof s === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
  if (!valid(start) || !valid(end)) return 0;
  const n = 1 + (Date.parse(end) - Date.parse(start)) / 86400000;
  return n >= 1 && n <= 183 ? n : 0;
}
