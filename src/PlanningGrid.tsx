import { Sun, Moon, Pencil, TriangleAlert } from "lucide-react";
import {
  blocked,
  key,
  label,
  plus,
  today,
  type Slot,
  type Rule,
} from "./planning";
export function PlanningGrid({
  slots,
  start,
  times,
  name,
  draft,
  rules,
  edit,
}: {
  slots: Slot[];
  start: string;
  times: { matin: string; soir: string };
  name: (seat: number) => string;
  draft: Slot[];
  rules: Rule[];
  edit: (s: Slot) => void;
}) {
  const days = Array.from(new Set(slots.map((s) => s.day)));
  return (
    <>
      {[0, 7].map((offset) => {
        const first = plus(start, offset),
          columns = days.filter((day) => day >= first && day < plus(first, 7));
        if (!columns.length) return null;
        return (
          <section key={first} className="week">
            <h3>
              Semaine du {label(first, { day: "numeric", month: "long" })}
            </h3>
            <div className="grid-scroll">
              <table className="week-grid">
                <caption className="sr-only">
                  Affectations de la semaine du {label(first)}
                </caption>
                <thead>
                  <tr>
                    <td />
                    {columns.map((day) => (
                      <th
                        scope="col"
                        key={day}
                        aria-current={day === today() ? "date" : undefined}
                      >
                        <span>
                          {label(day, { weekday: "short" }).replace(".", "")}
                        </span>
                        <strong>{label(day, { day: "numeric" })}</strong>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(["matin", "soir"] as const).map((kind) => {
                    const Icon = kind === "matin" ? Sun : Moon;
                    const activity =
                      kind === "matin" ? "Dépôt" : "Récupération";
                    return (
                      <tr key={kind}>
                        <th scope="row">
                          <Icon className={kind} size={23} aria-hidden />
                          <span className="sr-only">{activity}</span>
                          <small>{times[kind].slice(0, 5)}</small>
                        </th>
                        {columns.map((day) => {
                          const s = slots.find(
                            (x) => x.day === day && x.kind === kind,
                          );
                          if (!s) return <td key={day}>—</td>;
                          const owner = name(s.owner),
                            modified = draft.some((d) => key(d) === key(s)),
                            conflict =
                              s.owner > 0 && blocked(s, s.owner, rules);
                          return (
                            <td key={day}>
                              <button
                                className={
                                  "grid-cell seat" +
                                  s.owner +
                                  (modified ? " staged" : "")
                                }
                                onClick={() => edit(s)}
                                aria-label={
                                  activity +
                                  " · " +
                                  label(day) +
                                  " · " +
                                  owner +
                                  (modified ? " · Brouillon" : "") +
                                  (conflict ? " · Conflit" : "")
                                }
                                title={owner}
                              >
                                {s.owner > 0
                                  ? Array.from(
                                      owner.trim(),
                                    )[0]?.toLocaleUpperCase("fr")
                                  : s.owner === 0
                                    ? "＋"
                                    : "×"}
                                {modified && <Pencil size={11} aria-hidden />}
                                {conflict && (
                                  <TriangleAlert size={13} aria-hidden />
                                )}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </>
  );
}
