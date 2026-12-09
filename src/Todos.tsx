import { useEffect, useState } from "react";
import {
  CalendarClock,
  Plus,
  Repeat,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { api, value, type Data } from "./data";
import { label, today } from "./planning";
import { Sheet } from "./ui";
import {
  allTags,
  grouped,
  groupTitles,
  matches,
  parseTags,
  quickParse,
  type Filter,
  type Who,
  type Todo,
} from "./todoModel";
type Props = {
  data: Data;
  seat: number;
  act: (task: () => Promise<unknown>) => Promise<void>;
  name: (seat: number) => string;
};
const assigneeName = (t: Pick<Todo, "assignee">, name: Props["name"]) =>
  t.assignee === null ? "Nous deux" : name(t.assignee);
const due = (day: string) =>
  day === today()
    ? "Aujourd’hui"
    : label(day, { weekday: "short", day: "numeric", month: "short" });
function Meta({ todo, name }: { todo: Todo; name: Props["name"] }) {
  const late = !todo.done_at && todo.due && todo.due < today();
  return (
    <span className="todo-meta">
      {todo.due && (
        <span className={late ? "late" : undefined}>
          <CalendarClock size={14} aria-hidden /> {due(todo.due)}
        </span>
      )}
      <span className={"pill seat" + (todo.assignee ?? 0)}>
        {assigneeName(todo, name)}
      </span>
      {todo.repeat && (
        <span>
          <Repeat size={14} aria-hidden /> chaque {todo.repeat}
          {todo.rotate ? ", en alternance" : ""}
        </span>
      )}
      {todo.tags.map((tag) => (
        <span className="tag" key={tag}>
          #{tag}
        </span>
      ))}
    </span>
  );
}
export function Todos({ data, seat, act, name }: Props) {
  const [filter, setFilter] = useState<Filter>({
      who: "toutes",
      tag: null,
      done: false,
    }),
    [text, setText] = useState(""),
    [edit, setEdit] = useState<Todo | "new" | null>(null),
    [overlay, setOverlay] = useState<Record<string, string | null>>({});
  useEffect(() => setOverlay({}), [data.todos]);
  const todos = data.todos.map((t) =>
    t.id in overlay ? { ...t, done_at: overlay[t.id] } : t,
  );
  const tags = allTags(todos);
  const visible = todos.filter((t) => matches(t, filter));
  const open = todos.filter((t) => !t.done_at);
  const doneCount = todos.length - open.length;
  const whos: [Who, string][] = [
    ["toutes", "Toutes"],
    ...data.members.map((m): [Who, string] => [
      m.seat,
      m.seat === seat ? "À moi" : m.name,
    ]),
    ["communes", "Nous deux"],
  ];
  function toggle(t: Todo) {
    const next = t.done_at ? null : new Date().toISOString();
    setOverlay((o) => ({ ...o, [t.id]: next }));
    void act(async () => {
      try {
        value(
          await api().from("todos").update({ done_at: next }).eq("id", t.id),
        );
      } catch (e) {
        setOverlay((o) => {
          const rest = { ...o };
          delete rest[t.id];
          return rest;
        });
        throw e;
      }
    });
  }
  return (
    <>
      <form
        className="todo-add"
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = quickParse(text);
          if (!parsed.title) return;
          void act(async () => {
            value(
              await api()
                .from("todos")
                .insert({
                  title: parsed.title,
                  tags: parseTags([
                    ...parsed.tags,
                    ...(filter.tag ? [filter.tag] : []),
                  ]),
                  assignee: typeof filter.who === "number" ? filter.who : null,
                }),
            );
            setText("");
          });
        }}
      >
        <label className="sr-only" htmlFor="todo-title">
          Nouvelle tâche
        </label>
        <input
          id="todo-title"
          placeholder="Nouvelle tâche… #tag"
          maxLength={200}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="primary icon" aria-label="Ajouter" type="submit">
          <Plus />
        </button>
        <button
          className="icon"
          type="button"
          aria-label="Ajouter avec détails"
          onClick={() => setEdit("new")}
        >
          <SlidersHorizontal />
        </button>
      </form>
      <div className="chips" role="group" aria-label="Filtrer par personne">
        {whos.map(([who, text]) => (
          <button
            key={who}
            className="chip"
            aria-pressed={filter.who === who}
            onClick={() => setFilter({ ...filter, who })}
          >
            {text}
          </button>
        ))}
      </div>
      {tags.length > 0 && (
        <div className="chips" role="group" aria-label="Filtrer par tag">
          {tags.map((tag) => (
            <button
              key={tag}
              className="chip"
              aria-pressed={filter.tag === tag}
              onClick={() =>
                setFilter({ ...filter, tag: filter.tag === tag ? null : tag })
              }
            >
              #{tag}
            </button>
          ))}
        </div>
      )}
      {!data.todos.some((t) => !t.done_at && t.tags.includes("ménage")) && (
        <button
          onClick={() =>
            void act(async () =>
              value(
                await api()
                  .from("todos")
                  .insert({
                    title: "Ménage de la semaine",
                    tags: ["ménage"],
                    assignee: seat,
                    due: today(),
                    repeat: "semaine",
                    rotate: true,
                  }),
              ),
            )
          }
        >
          <Repeat size={16} /> Mettre en place le ménage en alternance
        </button>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={filter.done}
          onChange={(e) => setFilter({ ...filter, done: e.target.checked })}
        />
        Afficher les tâches faites ({doneCount})
      </label>
      {grouped(visible, today()).map(({ group, items }) => (
        <section key={group}>
          <h2>
            {groupTitles[group]} <b className="count">{items.length}</b>
          </h2>
          {items.map((t) => (
            <div className={"todo" + (t.done_at ? " done" : "")} key={t.id}>
              <input
                type="checkbox"
                checked={!!t.done_at}
                aria-label={
                  (t.done_at ? "Rouvrir « " : "Marquer comme faite « ") +
                  t.title +
                  " »"
                }
                onChange={() => toggle(t)}
              />
              <button className="todo-body" onClick={() => setEdit(t)}>
                <strong>{t.title}</strong>
                <Meta todo={t} name={name} />
              </button>
            </div>
          ))}
        </section>
      ))}
      {!visible.length && (
        <p>
          {filter.done
            ? "Aucune tâche faite ces 30 derniers jours."
            : open.length
              ? "Aucune tâche pour ce filtre."
              : "Rien à faire pour l’instant. Ajoutez la première tâche ci-dessus."}
        </p>
      )}
      {edit && (
        <TodoSheet
          todo={edit === "new" ? null : edit}
          defaults={filter}
          tags={tags}
          data={data}
          seat={seat}
          name={name}
          act={act}
          close={() => setEdit(null)}
        />
      )}
    </>
  );
}
function TodoSheet({
  todo,
  defaults,
  tags,
  data,
  seat,
  name,
  act,
  close,
}: Omit<Props, "data"> & {
  data: Data;
  todo: Todo | null;
  defaults: Filter;
  tags: string[];
  close: () => void;
}) {
  const [title, setTitle] = useState(todo?.title ?? ""),
    [notes, setNotes] = useState(todo?.notes ?? ""),
    [day, setDay] = useState(todo?.due ?? ""),
    [assignee, setAssignee] = useState(
      String(
        todo
          ? (todo.assignee ?? "")
          : typeof defaults.who === "number"
            ? defaults.who
            : "",
      ),
    ),
    [tagText, setTagText] = useState(
      (todo?.tags ?? (defaults.tag ? [defaults.tag] : [])).join(", "),
    ),
    [repeat, setRepeat] = useState(todo?.repeat ?? ""),
    [rotate, setRotate] = useState(todo?.rotate ?? false);
  const chosen = parseTags(tagText);
  return (
    <Sheet close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const row = {
            title: title.trim(),
            notes: notes.trim() || null,
            due: day || null,
            assignee: assignee ? +assignee : null,
            tags: chosen,
            repeat: repeat || null,
            rotate: !!repeat && !!assignee && rotate,
            ...(repeat && !day ? { due: today() } : {}),
          };
          void act(async () => {
            value(
              todo
                ? await api().from("todos").update(row).eq("id", todo.id)
                : await api().from("todos").insert(row),
            );
            close();
          });
        }}
      >
        <h2>{todo ? "Modifier la tâche" : "Nouvelle tâche"}</h2>
        <label>
          Tâche
          <input
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          Pour
          <select
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
          >
            <option value="">Nous deux</option>
            {data.members.map((m) => (
              <option key={m.seat} value={m.seat}>
                {m.seat === seat ? m.name + " (moi)" : m.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Échéance (facultative)
          <input
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
        <label>
          Répéter
          <select value={repeat} onChange={(e) => setRepeat(e.target.value)}>
            <option value="">Jamais</option>
            <option value="semaine">Chaque semaine</option>
            <option value="mois">Chaque mois</option>
          </select>
        </label>
        {repeat && assignee && (
          <label className="check">
            <input
              type="checkbox"
              checked={rotate}
              onChange={(e) => setRotate(e.target.checked)}
            />
            Alterner entre nous à chaque fois
          </label>
        )}
        <label>
          Tags, séparés par des virgules
          <input
            value={tagText}
            placeholder="crèche, courses"
            onChange={(e) => setTagText(e.target.value)}
          />
        </label>
        {tags.length > 0 && (
          <div className="chips" role="group" aria-label="Tags existants">
            {tags.map((tag) => (
              <button
                type="button"
                key={tag}
                className="chip"
                aria-pressed={chosen.includes(tag)}
                onClick={() =>
                  setTagText(
                    (chosen.includes(tag)
                      ? chosen.filter((t) => t !== tag)
                      : [...chosen, tag]
                    ).join(", "),
                  )
                }
              >
                #{tag}
              </button>
            ))}
          </div>
        )}
        <label>
          Note
          <textarea
            maxLength={2000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        {todo && (
          <p className="todo-meta">
            Ajoutée par {name(todo.created_by)}
            {todo.done_at &&
              todo.done_by &&
              " · faite par " +
                name(todo.done_by) +
                " le " +
                new Date(todo.done_at).toLocaleDateString("fr-FR", {
                  day: "numeric",
                  month: "long",
                  timeZone: "Europe/Paris",
                })}
          </p>
        )}
        <div className="actions">
          <button className="primary" type="submit">
            Enregistrer
          </button>
          {todo && (
            <button
              type="button"
              onClick={() =>
                void act(async () => {
                  value(await api().from("todos").delete().eq("id", todo.id));
                  close();
                })
              }
            >
              <Trash2 size={16} /> Supprimer
            </button>
          )}
        </div>
      </form>
    </Sheet>
  );
}
