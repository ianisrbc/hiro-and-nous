import {
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import {
  CalendarDays,
  House,
  MessagesSquare,
  Settings2,
  CalendarHeart,
  Sun,
  Sunset,
  ChevronRight,
  ChevronLeft,
  X,
  Menu,
} from "lucide-react";
import { Brand } from "./main";
import { api, load, value, edge, type Data, type Proposal } from "./data";
import {
  today,
  monday,
  plus,
  label,
  windowSlots,
  key,
  balance,
  blocked,
  type Slot,
  type Rule,
  type Owner,
} from "./planning";
import { instant } from "../supabase/functions/_shared/event";
import { Agenda, Discussion, Preferences } from "./Tools";
const pages = [
  ["accueil", "Accueil", House],
  ["planning", "Planning", CalendarDays],
  ["agendas", "Agendas", CalendarHeart],
  ["discussion", "Discussion", MessagesSquare],
  ["parametres", "Paramètres", Settings2],
] as const;
export const title = (s: Pick<Slot, "kind">) =>
  s.kind === "matin" ? "Dépôt" : "Récupération";
export function Sheet({
  children,
  close,
}: {
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} onCancel={close}>
      <button className="icon close" aria-label="Fermer" onClick={close}>
        <X />
      </button>
      {children}
    </dialog>
  );
}
type Draft = { changes: Slot[]; revision: number; warnings: string[] };
const route = () =>
  pages.find((p) => p[0] === location.hash.slice(1).split("?")[0])?.[0] ??
  "accueil";
export function Family({ uid }: { uid: string }) {
  const [page, setPage] = useState(route),
    [anchor, setAnchor] = useState(monday(today())),
    [data, setData] = useState<Data | null>(null),
    [err, error] = useState(""),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState<Draft | null>(null),
    [edit, setEdit] = useState<Slot | null>(null),
    [swap, setSwap] = useState(""),
    [online, setOnline] = useState(navigator.onLine),
    [more, showMore] = useState(false);
  const start = page === "accueil" ? monday(today()) : anchor,
    seq = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    try {
      const result = await load(start);
      if (n === seq.current) setData(result);
    } catch (e) {
      if (n === seq.current) {
        setData(null);
        error((e as Error).message);
      }
    }
  }, [start]);
  useEffect(() => {
    const nav = () => {
      setPage(route());
      showMore(false);
      setDraft(null);
      setEdit(null);
      error("");
    };
    window.addEventListener("hashchange", nav);
    return () => window.removeEventListener("hashchange", nav);
  }, []);
  useEffect(() => {
    setData(null);
    void refresh();
    const update = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) void refresh();
    };
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") update();
    }, 45000);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    const channel = api()
      .channel("family")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications" },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "messages" },
        refresh,
      )
      .subscribe();
    return () => {
      seq.current++;
      clearInterval(timer);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      void api().removeChannel(channel);
    };
  }, [refresh]);
  async function act(task: () => Promise<unknown>) {
    setBusy(true);
    error("");
    try {
      await task();
      await refresh();
    } catch (e) {
      error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return (
      <main className="welcome">
        <Brand />
        <p role="status">{err || "Ouverture du carnet…"}</p>
        <button onClick={refresh}>Réessayer</button>
        <button onClick={() => api().auth.signOut()}>Changer de compte</button>
      </main>
    );
  const seat = data.members.find((m) => m.uid === uid)?.seat ?? 0;
  const name = (n: number) =>
    data.members.find((p) => p.seat === n)?.name ??
    (n === -1 ? "Crèche fermée" : "À attribuer");
  const slots = windowSlots(start, data.settings, data.slots),
    rules: Rule[] = [...data.rules];
  for (const s of slots) {
    const at = instant(s.day, data.settings[s.kind]);
    for (const b of data.busy) {
      if (
        Date.parse(b.starts) < at + data.settings.minutes * 60000 &&
        Date.parse(b.ends) > at
      )
        rules.push({ seat: b.seat, day: s.day, weekday: null, kind: s.kind });
    }
  }
  const pending = data.proposals.filter((p) => p.status === "en attente");
  async function verify(day: string) {
    try {
      return (
        await edge<{ warnings: string[] }>({ action: "busy", start: day })
      ).warnings;
    } catch {
      return ["Disponibilités Google inconnues. Vérifiez ensemble ce créneau."];
    }
  }
  function prepare(changes: Slot[], revision = data!.settings.revision) {
    setEdit(null);
    if (!changes.length) {
      error("Aucun changement à proposer pour cette période.");
      return;
    }
    void act(async () =>
      setDraft({ changes, revision, warnings: await verify(changes[0].day) }),
    );
  }
  async function decide(p: Proposal, accept: boolean) {
    if (accept) await verify(p.changes[0].day);
    const status = value(await api().rpc("decide", { pid: p.id, accept }));
    if (status === "à recalculer")
      error(
        "Les disponibilités ou le planning ont changé. Préparez une nouvelle proposition.",
      );
  }
  function row(s: Slot) {
    const Icon = s.kind === "matin" ? Sun : Sunset;
    return (
      <button
        className="slot"
        key={key(s)}
        onClick={() => {
          setEdit(s);
          setSwap("");
        }}
      >
        <span className={"slot-icon " + s.kind}>
          <Icon />
        </span>
        <span>
          <strong>{title(s)}</strong>
          <small>{data!.settings[s.kind].slice(0, 5)}</small>
        </span>
        <span className={"pill seat" + s.owner}>{name(s.owner)}</span>
        {s.owner > 0 && blocked(s, s.owner, rules) && <small>Conflit</small>}
        <ChevronRight size={16} />
      </button>
    );
  }
  function requests(list: Proposal[]) {
    return list.map((p) => (
      <article className="request" key={p.id}>
        <strong>
          {name(p.author)} · {p.status}
        </strong>
        <ul>
          {p.changes.map((c) => (
            <li key={key(c)}>
              {label(c.day, { day: "numeric", month: "short" })} · {title(c)} ·{" "}
              {name(c.owner)}
            </li>
          ))}
        </ul>
        {p.status === "en attente" && (
          <div className="actions">
            {seat !== p.author && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => act(() => decide(p, true))}
              >
                Valider
              </button>
            )}
            <button disabled={busy} onClick={() => act(() => decide(p, false))}>
              {seat === p.author ? "Annuler" : "Refuser"}
            </button>
          </div>
        )}
      </article>
    ));
  }
  const upcoming = slots.find(
    (s) =>
      s.day >= today() &&
      s.owner === seat &&
      instant(s.day, data.settings[s.kind]) > Date.now(),
  );
  const sync = data.jobs.filter((j) => j.status !== "synchronisé");
  return (
    <div className="shell">
      <header>
        <Brand />
        <button
          className="profile"
          aria-label="Ouvrir les paramètres"
          onClick={() => (location.hash = "parametres")}
        >
          {name(seat).slice(0, 1)}
        </button>
      </header>
      <nav aria-label="Navigation principale">
        {pages.map(([id, text, Icon]) => (
          <a
            key={id}
            href={"#" + id}
            aria-current={page === id ? "page" : undefined}
          >
            <Icon size={20} />
            {text}
          </a>
        ))}
      </nav>
      <main className="content">
        {!online && (
          <p className="notice">
            Hors ligne · Connexion nécessaire pour enregistrer.
          </p>
        )}
        {err && (
          <p role="alert" className="notice">
            {err}{" "}
            <button onClick={() => error("")} aria-label="Masquer le message">
              ×
            </button>
          </p>
        )}
        <div className="heading">
          <div className="eyebrow">
            {page === "accueil" ? label(today()) : "Le carnet de Hiro"}
          </div>
          <h1>
            {page === "accueil"
              ? "Bonjour, " + name(seat) + "."
              : pages.find((p) => p[0] === page)?.[1]}
          </h1>
        </div>
        {page === "accueil" && (
          <>
            <section className="hero">
              <div>
                <span className="eyebrow">Votre prochain créneau</span>
                <h2>
                  {upcoming
                    ? title(upcoming) + " à la crèche"
                    : "Aucun créneau attribué"}
                </h2>
                <p>
                  {upcoming
                    ? label(upcoming.day) +
                      " · " +
                      data.settings[upcoming.kind].slice(0, 5)
                    : "Consultez la répartition des deux prochaines semaines."}
                </p>
                <a href="#planning">Ouvrir le planning</a>
              </div>
              <CalendarHeart size={68} strokeWidth={1} />
            </section>
            <h2>Aujourd’hui</h2>
            {slots.filter((s) => s.day === today()).map(row)}
            {!slots.some((s) => s.day === today()) && (
              <p>Pas de crèche prévue aujourd’hui.</p>
            )}
            <h2>
              Demandes en attente <b className="count">{pending.length}</b>
            </h2>
            {pending.length ? (
              requests(pending)
            ) : (
              <p>Aucune proposition à valider.</p>
            )}
            <h2>Synchronisation</h2>
            <a href="#agendas">
              {sync.length
                ? sync.length + " créneau(x) à synchroniser"
                : "Consulter les agendas connectés"}
            </a>
            <details>
              <summary>Historique des changements</summary>
              {data.notes.map((n) => (
                <p key={n.id}>{n.body}</p>
              ))}
              {requests(
                data.proposals
                  .filter((p) => p.status !== "en attente")
                  .slice(0, 10),
              )}
            </details>
          </>
        )}
        {page === "planning" && (
          <>
            <div className="range">
              <button
                className="icon"
                aria-label="Semaine précédente"
                onClick={() => setAnchor(plus(anchor, -7))}
              >
                <ChevronLeft />
              </button>
              <strong>
                {label(start, { day: "numeric", month: "short" })} –{" "}
                {label(plus(start, 13), { day: "numeric", month: "short" })}
              </strong>
              <button
                className="icon"
                aria-label="Semaine suivante"
                onClick={() => setAnchor(plus(anchor, 7))}
              >
                <ChevronRight />
              </button>
            </div>
            <div className="stats">
              {data.members.map((m) => (
                <div key={m.seat}>
                  <span className={"pill seat" + m.seat}>{m.name}</span>
                  <strong>
                    {slots.filter((s) => s.owner === m.seat).length} créneaux
                  </strong>
                  <small>
                    {
                      slots.filter(
                        (s) => s.owner === m.seat && s.kind === "matin",
                      ).length
                    }{" "}
                    matins ·{" "}
                    {
                      slots.filter(
                        (s) => s.owner === m.seat && s.kind === "soir",
                      ).length
                    }{" "}
                    soirs
                  </small>
                </div>
              ))}
            </div>
            <div className="actions">
              <button
                disabled={busy}
                onClick={() => prepare(balance(slots, rules))}
              >
                Équilibrer
              </button>
              <button aria-expanded={more} onClick={() => showMore(!more)}>
                <Menu size={16} /> Options
              </button>
            </div>
            {more && (
              <div className="actions">
                <button onClick={() => setAnchor(monday(today()))}>
                  Semaine actuelle
                </button>
                <button
                  onClick={() =>
                    prepare(
                      slots.flatMap((s) => {
                        const prev = data.previous.find(
                          (p) =>
                            p.day === plus(s.day, -14) && p.kind === s.kind,
                        );
                        return prev &&
                          s.owner !== -1 &&
                          prev.owner > 0 &&
                          s.owner !== prev.owner
                          ? [{ ...s, owner: prev.owner }]
                          : [];
                      }),
                    )
                  }
                >
                  Reconduire la quinzaine précédente
                </button>
              </div>
            )}
            {Array.from(new Set(slots.map((s) => s.day))).map((day) => (
              <section key={day}>
                <h3>{label(day)}</h3>
                {slots.filter((s) => s.day === day).map(row)}
              </section>
            ))}
          </>
        )}
        {page === "agendas" && <Agenda data={data} start={start} act={act} />}
        {page === "discussion" && (
          <Discussion
            data={data}
            seat={seat}
            start={start}
            act={act}
            name={name}
            prepare={prepare}
          />
        )}
        {page === "parametres" && (
          <Preferences data={data} seat={seat} act={act} />
        )}
        {edit && (
          <Sheet close={() => setEdit(null)}>
            <h2>{title(edit)}</h2>
            <p>
              {label(edit.day)} · {name(edit.owner)}
            </p>
            {([-1, 0, 1, 2] as Owner[])
              .filter(
                (n) =>
                  n !== edit.owner &&
                  (n < 1 || data.members.some((m) => m.seat === n)),
              )
              .map((o) => (
                <button
                  className="choice"
                  disabled={o > 0 && blocked(edit, o, rules)}
                  onClick={() => prepare([{ ...edit, owner: o }])}
                  key={o}
                >
                  {name(o)}
                  {blocked(edit, o, rules) ? " · Indisponible" : ""}
                </button>
              ))}
            {edit.owner > 0 && (
              <>
                <label>
                  Échanger avec
                  <select
                    value={swap}
                    onChange={(e) => setSwap(e.target.value)}
                  >
                    <option value="">Choisir un créneau</option>
                    {slots
                      .filter((s) => s.owner > 0 && s.owner !== edit.owner)
                      .map((s) => (
                        <option key={key(s)} value={key(s)}>
                          {label(s.day)} · {title(s)}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  disabled={!swap}
                  onClick={() => {
                    const other = slots.find((s) => key(s) === swap)!;
                    prepare([
                      { ...edit, owner: other.owner },
                      { ...other, owner: edit.owner },
                    ]);
                  }}
                >
                  Préparer l’échange
                </button>
              </>
            )}
          </Sheet>
        )}
        {draft && (
          <Sheet close={() => setDraft(null)}>
            <h2>Valider la proposition</h2>
            <p>
              Votre accord sera enregistré. Le second parent recevra la demande.
            </p>
            <ul>
              {draft.changes.map((c) => (
                <li key={key(c)}>
                  {label(c.day)} · {title(c)} · {name(c.owner)}
                </li>
              ))}
            </ul>
            {draft.warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
            {err && <p role="alert">{err}</p>}
            <button
              className="primary"
              disabled={busy || !online}
              onClick={() =>
                act(async () => {
                  value(
                    await api().rpc("propose", {
                      diff: draft.changes,
                      rev: draft.revision,
                    }),
                  );
                  setDraft(null);
                  location.hash = "accueil";
                })
              }
            >
              Donner mon accord
            </button>
          </Sheet>
        )}
      </main>
    </div>
  );
}
