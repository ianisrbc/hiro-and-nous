import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2, WifiOff } from "lucide-react";
import { api, value, type Data, type Grocery } from "./data";
import { Sheet, type Act } from "./ui";
import {
  aisles,
  guessAisle,
  splitQty,
} from "../supabase/functions/_shared/aisles";
type Op =
  | { type: "add"; row: Pick<Grocery, "id" | "name" | "qty" | "aisle"> }
  | { type: "check"; id: string; done: boolean };
const KEY = "hiro:courses-attente";
const queued = (): Op[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
};
const save = (ops: Op[]) => localStorage.setItem(KEY, JSON.stringify(ops));
const fold = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
async function send(op: Op) {
  if (op.type === "add")
    value(
      await api()
        .from("groceries")
        .upsert(op.row, { onConflict: "id", ignoreDuplicates: true }),
    );
  else
    value(
      await api()
        .from("groceries")
        .update({ done_at: op.done ? new Date().toISOString() : null })
        .eq("id", op.id),
    );
}
/** Articles achetés souvent et absents de la liste, du plus fréquent au moins fréquent. */
export function frequent(items: Grocery[], limit = 8) {
  const open = new Set(
    items.filter((g) => !g.done_at).map((g) => fold(g.name)),
  );
  const count = new Map<string, { n: number; g: Grocery }>();
  for (const g of items) {
    const k = fold(g.name);
    if (open.has(k)) continue;
    const c = count.get(k);
    count.set(k, { n: (c?.n ?? 0) + 1, g: c?.g ?? g });
  }
  return [...count.values()]
    .filter((c) => c.n >= 2)
    .sort((a, b) => b.n - a.n || a.g.name.localeCompare(b.g.name, "fr"))
    .slice(0, limit)
    .map((c) => c.g);
}
export function Courses({
  data,
  seat,
  act,
  name,
  refresh,
}: {
  data: Data;
  seat: number;
  act: Act;
  name: (n: number) => string;
  refresh: () => Promise<void>;
}) {
  const [text, setText] = useState(""),
    [ops, setOps] = useState<Op[]>(queued),
    [edit, setEdit] = useState<Grocery | null>(null);
  const flush = useCallback(async () => {
    let rest = queued();
    while (rest.length && navigator.onLine) {
      try {
        await send(rest[0]);
      } catch {
        break;
      }
      rest = rest.slice(1);
      save(rest);
    }
    setOps(rest);
    await refresh();
  }, [refresh]);
  useEffect(() => {
    if (queued().length) void flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, [flush]);
  async function run(op: Op) {
    const next = [...queued(), op];
    save(next);
    setOps(next);
    if (navigator.onLine) await flush();
  }
  // La liste affichée intègre les changements pas encore envoyés.
  let items = [...data.groceries];
  for (const op of ops) {
    if (op.type === "add" && !items.some((g) => g.id === op.row.id))
      items.push({
        ...op.row,
        created_by: seat,
        created_at: new Date().toISOString(),
        done_at: null,
        done_by: null,
      });
    if (op.type === "check")
      items = items.map((g) =>
        g.id === op.id
          ? {
              ...g,
              done_at: op.done ? new Date().toISOString() : null,
              done_by: op.done ? seat : null,
            }
          : g,
      );
  }
  const open = items.filter((g) => !g.done_at),
    basket = items.filter(
      (g) => g.done_at && Date.parse(g.done_at) > Date.now() - 86400000,
    ),
    often = frequent(items);
  function add(raw: string, aisle?: string) {
    const { name: n, qty } = splitQty(raw);
    if (!n.trim()) return;
    void run({
      type: "add",
      row: {
        id: crypto.randomUUID(),
        name: n.trim().slice(0, 80),
        qty: qty?.slice(0, 30) ?? null,
        aisle: aisle ?? guessAisle(n),
      },
    });
  }
  return (
    <>
      <form
        className="todo-add"
        onSubmit={(e) => {
          e.preventDefault();
          add(text);
          setText("");
        }}
      >
        <label className="sr-only" htmlFor="course-name">
          Article à ajouter
        </label>
        <input
          id="course-name"
          value={text}
          maxLength={90}
          placeholder="Ajouter un article (ex. 6 œufs)"
          onChange={(e) => setText(e.target.value)}
        />
        <button
          className="primary icon"
          aria-label="Ajouter l’article"
          type="submit"
        >
          <Plus />
        </button>
      </form>
      {ops.length > 0 && (
        <p className="notice">
          <WifiOff size={16} aria-hidden /> {ops.length} changement
          {ops.length > 1 ? "s" : ""} en attente de connexion.
        </p>
      )}
      {often.length > 0 && (
        <div className="chips" role="group" aria-label="Articles fréquents">
          {often.map((g) => (
            <button
              key={g.id}
              className="chip"
              onClick={() => add(g.name + (g.qty ? " " + g.qty : ""), g.aisle)}
            >
              + {g.name}
            </button>
          ))}
        </div>
      )}
      {!open.length && <p>La liste est vide. Bonne nouvelle !</p>}
      {aisles.map(([id, title]) => {
        const list = open.filter((g) => g.aisle === id);
        if (!list.length) return null;
        return (
          <section key={id}>
            <h2>
              {title} <b className="count">{list.length}</b>
            </h2>
            {list.map((g) => (
              <div className="todo" key={g.id}>
                <input
                  type="checkbox"
                  aria-label={"Acheté : " + g.name}
                  checked={false}
                  onChange={() =>
                    void run({ type: "check", id: g.id, done: true })
                  }
                />
                <button className="todo-body" onClick={() => setEdit(g)}>
                  <strong>{g.name}</strong>
                  {g.qty && <span className="todo-meta">{g.qty}</span>}
                </button>
              </div>
            ))}
          </section>
        );
      })}
      {basket.length > 0 && (
        <details>
          <summary>
            Dans le panier <b className="count">{basket.length}</b>
          </summary>
          {basket.map((g) => (
            <div className="todo done" key={g.id}>
              <input
                type="checkbox"
                aria-label={"Remettre sur la liste : " + g.name}
                checked
                onChange={() =>
                  void run({ type: "check", id: g.id, done: false })
                }
              />
              <span className="todo-body">
                <strong>{g.name}</strong>
                <span className="todo-meta">
                  {g.done_by ? "par " + name(g.done_by) : ""}
                </span>
              </span>
            </div>
          ))}
        </details>
      )}
      {edit && (
        <GrocerySheet item={edit} act={act} close={() => setEdit(null)} />
      )}
    </>
  );
}
function GrocerySheet({
  item,
  act,
  close,
}: {
  item: Grocery;
  act: Act;
  close: () => void;
}) {
  const [n, setN] = useState(item.name),
    [qty, setQty] = useState(item.qty ?? ""),
    [aisle, setAisle] = useState(item.aisle);
  return (
    <Sheet close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            value(
              await api()
                .from("groceries")
                .update({ name: n.trim(), qty: qty.trim() || null, aisle })
                .eq("id", item.id),
            );
            close();
          });
        }}
      >
        <h2>Modifier l’article</h2>
        <label>
          Article
          <input
            required
            maxLength={80}
            value={n}
            onChange={(e) => setN(e.target.value)}
          />
        </label>
        <label>
          Quantité
          <input
            maxLength={30}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </label>
        <label>
          Rayon
          <select value={aisle} onChange={(e) => setAisle(e.target.value)}>
            {aisles.map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <div className="actions">
          <button className="primary" type="submit">
            Enregistrer
          </button>
          <button
            type="button"
            onClick={() =>
              void act(async () => {
                value(await api().from("groceries").delete().eq("id", item.id));
                close();
              })
            }
          >
            <Trash2 size={16} /> Retirer
          </button>
        </div>
      </form>
    </Sheet>
  );
}
