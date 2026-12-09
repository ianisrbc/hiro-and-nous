import { useState, useEffect, useCallback, useRef } from "react";
import {
  CalendarDays,
  House,
  CalendarHeart,
  Sun,
  Sunset,
  ChevronRight,
  ChevronLeft,
  Menu,
  ListTodo,
  ShoppingBasket,
  BookHeart,
  CalendarOff,
  BellRing,
} from "lucide-react";
import { PlanningGrid } from "./PlanningGrid";
import { Brand } from "./main";
import { api, load, value, edge, type Data, type Proposal } from "./data";
import {
  today,
  monday,
  plus,
  label,
  windowSlots,
  periodDays,
  mergeBatch,
  key,
  balance,
  blocked,
  type Slot,
  type Rule,
  type Owner,
} from "./planning";
import { instant } from "../supabase/functions/_shared/event";
import { Agenda, Notifications, Preferences } from "./Tools";
import { Todos } from "./Todos";
import { urgent } from "./todoModel";
import { Courses } from "./Courses";
import { Infos } from "./Infos";
import { Assistant } from "./Assistant";
import { ClosureSheet, ExpressSheet } from "./Requests";
import { Sheet, title } from "./ui";
const pages = [
  ["accueil", "Accueil", House],
  ["planning", "Planning", CalendarDays],
  ["todo", "À faire", ListTodo],
  ["courses", "Courses", ShoppingBasket],
  ["infos", "Infos", BookHeart],
] as const;
type Page = (typeof pages)[number][0] | "parametres";
type Draft = {
  changes: Slot[];
  revision: number;
  warnings: string[];
  initial: boolean;
};
const route = (): Page => {
  const hash = location.hash.slice(1).split(/[?/]/)[0];
  if (hash === "parametres" || hash === "agendas") return "parametres";
  return pages.find((p) => p[0] === hash)?.[0] ?? "accueil";
};
export function Family({ uid }: { uid: string }) {
  const [page, setPage] = useState(route),
    [anchor, setAnchor] = useState(monday(today())),
    [data, setData] = useState<Data | null>(null),
    [err, error] = useState(""),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState<Draft | null>(null),
    [review, setReview] = useState(false),
    [edit, setEdit] = useState<Slot | null>(null),
    [swap, setSwap] = useState(""),
    [online, setOnline] = useState(navigator.onLine),
    [more, showMore] = useState(false),
    [closing, setClosing] = useState(false),
    [express, setExpress] = useState<Slot | null>(null),
    [seen, setSeen] = useState<string[]>([]);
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
      setSeen([]);
      showMore(false);
      setReview(false);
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
        { event: "*", schema: "public", table: "todos" },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "groceries" },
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
  const myUnread =
    data?.notes
      .filter((n) => !n.read_at && n.recipient != null)
      .map((n) => n.id)
      .join() ?? "";
  useEffect(() => {
    if (page !== "accueil" || !myUnread) return;
    const ids = myUnread.split(",");
    const t = setTimeout(() => {
      setSeen((s) => [...new Set([...s, ...ids])]);
      void api()
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .in("id", ids)
        .then(() => {});
    }, 2500);
    return () => clearTimeout(t);
  }, [page, myUnread]);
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
  const committed = windowSlots(start, data.settings, data.slots);
  const slots =
      page === "planning"
        ? committed.map(
            (s) => draft?.changes.find((c) => key(c) === key(s)) ?? s,
          )
        : committed,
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
  const live = (p: Proposal) =>
    p.status === "en attente" &&
    (!p.expires_at || Date.parse(p.expires_at) > Date.now());
  const pending = data.proposals.filter(live),
    urgentAsks = pending.filter(
      (p) => p.kind === "express" && p.author !== seat,
    );
  async function verify(changes: Slot[]) {
    const days = changes.map((c) => c.day).sort();
    try {
      return (
        await edge<{ warnings: string[] }>({
          action: "busy",
          start: days[0],
          end: days.at(-1),
        })
      ).warnings;
    } catch {
      return ["Disponibilités Google inconnues. Vérifiez ensemble ce créneau."];
    }
  }
  function prepare(
    changes: Slot[],
    revision = data!.settings.revision,
    baseline = committed,
  ) {
    setEdit(null);
    if (!changes.length) {
      error("Aucun changement à proposer pour cette période.");
      return;
    }
    try {
      if (draft && draft.revision !== revision)
        throw new Error(
          "Les paramètres ont changé. Videz le brouillon avant de recommencer.",
        );
      const merged = mergeBatch(draft?.changes ?? [], changes, baseline);
      if (merged.length && merged.at(-1)!.day > plus(merged[0].day, 182))
        throw new Error(
          "Regroupez les changements sur une période de six mois maximum.",
        );
      setDraft(
        merged.length
          ? {
              changes: merged,
              revision,
              initial: !data!.initialized,
              warnings: [],
            }
          : null,
      );
      error("");
      if (page !== "planning") {
        setAnchor(monday(changes[0].day));
        location.hash = "planning";
      }
    } catch (e) {
      error((e as Error).message);
    }
  }
  function removeItem(c: Slot) {
    const changes = draft!.changes.filter((s) => key(s) !== key(c));
    if (!changes.length) setReview(false);
    setDraft(changes.length ? { ...draft!, changes } : null);
  }
  async function decide(p: Proposal, accept: boolean) {
    if (accept) {
      const warnings = await verify(p.changes);
      if (
        warnings.length &&
        !window.confirm(
          warnings.join(" ") +
            " Donner votre accord malgré cette incertitude ?",
        )
      )
        return;
    }
    const status = value(await api().rpc("decide", { pid: p.id, accept }));
    if (status === "à recalculer")
      error(
        "Le planning ou les disponibilités ont changé. Dans l’historique, touchez « Recalculer le lot » pour reprendre la proposition.",
      );
  }
  async function submitDraft(direct: boolean) {
    if (!draft) return;
    const args = { diff: draft.changes, rev: draft.revision };
    value(
      direct
        ? await api().rpc("submit_direct_batch", args)
        : await api().rpc("submit_batch", { ...args, initial: draft.initial }),
    );
    setReview(false);
    setDraft(null);
    location.hash = "accueil";
  }
  async function rebuild(p: Proposal) {
    if (draft)
      throw new Error("Terminez d’abord votre brouillon dans Planning.");
    const first = p.changes.map((c) => c.day).sort()[0];
    const current = await load(first);
    const last = p.changes
      .map((c) => c.day)
      .sort()
      .at(-1)!;
    const saved = windowSlots(
      first,
      current.settings,
      value(
        await api()
          .from("slots")
          .select("*")
          .gte("day", first)
          .lte("day", last),
      ) ?? [],
      periodDays(first, last),
    );
    const changes: Slot[] = [];
    for (const c of p.changes) {
      const live = saved.find((s) => key(s) === key(c));
      if (!live)
        throw new Error(
          "Les jours de crèche ont changé. Revoyez les créneaux dans Planning.",
        );
      if (live.owner === c.owner) continue;
      if (live.version !== c.version)
        throw new Error(
          label(c.day) +
            " · " +
            title(c) +
            " a été modifié. Revoyez cette affectation dans Planning.",
        );
      changes.push({ ...live, owner: c.owner });
    }
    if (!changes.length)
      throw new Error(
        "Tous les créneaux de ce lot sont déjà attribués comme prévu.",
      );
    setAnchor(monday(first));
    setDraft({
      changes,
      revision: current.settings.revision,
      initial: false,
      warnings: [],
    });
    location.hash = "planning";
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
          {name(p.author)} ·{" "}
          {p.kind === "fermeture"
            ? "Fermeture « " + p.label + " »"
            : p.kind === "express"
              ? "Demande express"
              : "Lot"}{" "}
          · {p.status === "en attente" && !live(p) ? "expirée" : p.status}
        </strong>
        {p.kind === "fermeture" ? (
          <p>
            Crèche fermée du{" "}
            {label(p.changes[0].day, { day: "numeric", month: "long" })} au{" "}
            {label(p.changes.at(-1)!.day, { day: "numeric", month: "long" })} (
            {p.changes.length} créneaux)
          </p>
        ) : (
          <ul>
            {p.changes.map((c) => (
              <li key={key(c)}>
                {label(c.day, { day: "numeric", month: "short" })} · {title(c)}{" "}
                · {name(c.owner)}
              </li>
            ))}
          </ul>
        )}
        {p.note && <p>« {p.note} »</p>}
        {p.status === "à recalculer" && (
          <button disabled={busy} onClick={() => act(() => rebuild(p))}>
            Recalculer le lot
          </button>
        )}
        {live(p) && (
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
  const mine = slots.filter(
      (s) =>
        (s.day === today() || s.day === plus(today(), 1)) &&
        s.owner === seat &&
        instant(s.day, data.settings[s.kind]) > Date.now() &&
        !pending.some(
          (p) =>
            p.kind === "express" && p.changes.some((c) => key(c) === key(s)),
        ),
    ),
    unread = data.notes.filter(
      (n) => n.recipient != null && (!n.read_at || seen.includes(n.id)),
    ),
    shopping = data.groceries.filter((g) => !g.done_at).length;
  const todoNow = urgent(data.todos, seat, today()),
    todoOpen = data.todos.filter(
      (t) => !t.done_at && (t.assignee === null || t.assignee === seat),
    ).length;
  return (
    <div className="shell">
      <header>
        <Brand />
        <div className="header-actions">
          <Assistant refresh={refresh} />
          <button
            className="profile"
            aria-label="Ouvrir les paramètres"
            onClick={() => (location.hash = "parametres")}
          >
            {name(seat).slice(0, 1)}
          </button>
        </div>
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
              : page === "parametres"
                ? "Paramètres"
                : pages.find((p) => p[0] === page)?.[1]}
          </h1>
        </div>
        {page === "accueil" && (
          <>
            {urgentAsks.map((p) => (
              <section className="card urgent" key={p.id} role="alert">
                <h2>
                  <BellRing size={20} aria-hidden /> {name(p.author)} ne peut
                  pas assurer
                </h2>
                {p.changes.map((c) => (
                  <p key={key(c)}>
                    {title(c)} {c.day === today() ? "aujourd’hui" : "demain"} à{" "}
                    {data.settings[c.kind].slice(0, 5)}. Peux-tu le prendre ?
                  </p>
                ))}
                {p.note && <p>« {p.note} »</p>}
                <div className="actions">
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => act(() => decide(p, true))}
                  >
                    Je m’en occupe
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => act(() => decide(p, false))}
                  >
                    Je ne peux pas non plus
                  </button>
                </div>
              </section>
            ))}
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
            {mine.length > 0 && (
              <div className="actions">
                {mine.map((s) => (
                  <button key={key(s)} onClick={() => setExpress(s)}>
                    Je ne peux pas · {title(s)}{" "}
                    {s.day === today() ? "aujourd’hui" : "demain"}
                  </button>
                ))}
              </div>
            )}
            {unread.length > 0 && (
              <>
                <h2>
                  Nouveautés <b className="count">{unread.length}</b>
                </h2>
                {unread.map((n) => (
                  <p key={n.id} className={"note " + (n.kind ?? "")}>
                    {n.url ? <a href={n.url}>{n.body}</a> : n.body}
                  </p>
                ))}
              </>
            )}
            <h2>
              À faire <b className="count">{todoOpen}</b>
            </h2>
            {todoNow.slice(0, 5).map((t) => (
              <p key={t.id} className="todo-home">
                <span className={t.due! < today() ? "late" : undefined}>
                  {t.due! < today() ? "En retard" : "Aujourd’hui"}
                </span>{" "}
                {t.title}
              </p>
            ))}
            <a href="#todo">
              {todoNow.length
                ? "Voir toutes les tâches"
                : todoOpen
                  ? "Rien d’urgent · voir la liste"
                  : "Ajouter une tâche commune"}
            </a>
            <h2>
              Courses <b className="count">{shopping}</b>
            </h2>
            <a href="#courses">
              {shopping
                ? shopping +
                  " article" +
                  (shopping > 1 ? "s" : "") +
                  " à acheter"
                : "Liste vide · ajouter un article"}
            </a>
            <h2>
              Demandes en attente{" "}
              <b className="count">{pending.length - urgentAsks.length}</b>
            </h2>
            {pending.length > urgentAsks.length ? (
              requests(pending.filter((p) => !urgentAsks.includes(p)))
            ) : (
              <p>Aucune proposition à valider.</p>
            )}
            <h2>Synchronisation</h2>
            <a href="#parametres">
              {sync.length
                ? sync.length + " créneau(x) à synchroniser"
                : "Consulter les agendas connectés"}
            </a>
            <details>
              <summary>Historique des changements</summary>
              {data.notes.map((n) => (
                <p key={n.id}>
                  {n.body}
                  {n.created_at && (
                    <small>
                      {" "}
                      ·{" "}
                      {new Date(n.created_at).toLocaleDateString("fr-FR", {
                        day: "numeric",
                        month: "short",
                        timeZone: "Europe/Paris",
                      })}
                    </small>
                  )}
                </p>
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
              <button onClick={() => setClosing(true)}>
                <CalendarOff size={16} /> Fermer la crèche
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
            {draft && (
              <div className="batch-bar" role="status">
                <strong>
                  {draft.changes.length} modification
                  {draft.changes.length > 1 ? "s" : ""} en brouillon
                </strong>
                <button
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      const warnings = await verify(draft.changes);
                      setDraft({ ...draft, warnings });
                      setReview(true);
                    })
                  }
                >
                  Relire le lot
                </button>
              </div>
            )}
            {!data.initialized && (
              <p>
                Composez le premier planning, puis confirmez-le en une fois.
              </p>
            )}
            <PlanningGrid
              slots={slots}
              start={start}
              times={data.settings}
              name={name}
              draft={draft?.changes ?? []}
              rules={rules}
              edit={(s) => {
                setEdit(s);
                setSwap("");
              }}
            />
          </>
        )}
        {page === "todo" && (
          <Todos data={data} seat={seat} act={act} name={name} />
        )}
        {page === "courses" && (
          <Courses
            data={data}
            seat={seat}
            act={act}
            name={name}
            refresh={refresh}
          />
        )}
        {page === "infos" && <Infos data={data} act={act} />}
        {page === "parametres" && (
          <>
            <Notifications data={data} act={act} />
            <h2>Agendas Google</h2>
            <Agenda data={data} start={start} act={act} />
            <Preferences data={data} seat={seat} act={act} />
          </>
        )}
        {closing && <ClosureSheet act={act} close={() => setClosing(false)} />}
        {express && (
          <ExpressSheet
            slot={express}
            time={data.settings[express.kind]}
            other={name(3 - seat)}
            act={act}
            close={() => setExpress(null)}
          />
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
        {draft && review && (
          <Sheet close={() => setReview(false)}>
            <h2>
              {draft.initial
                ? "Confirmer le premier planning"
                : "Relire le lot"}
            </h2>
            <p>
              {draft.initial
                ? "Ces affectations seront enregistrées ensemble dès votre confirmation."
                : "Envoyez le lot pour validation ou appliquez-le immédiatement. Votre choix apparaîtra dans l’historique."}
            </p>
            <ul>
              {draft.changes.map((c) => (
                <li className="draft-item" key={key(c)}>
                  {label(c.day)} · {title(c)} · {name(c.owner)}{" "}
                  <button onClick={() => removeItem(c)}>Retirer</button>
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
              onClick={() => act(() => submitDraft(false))}
            >
              {draft.initial
                ? "Créer le premier planning"
                : "Envoyer le lot à l’autre parent"}
            </button>
            {!draft.initial && (
              <button
                disabled={busy || !online}
                onClick={() => act(() => submitDraft(true))}
              >
                Appliquer sans demander à l’autre parent
              </button>
            )}
            <button onClick={() => setReview(false)}>
              Continuer les modifications
            </button>
            <button
              onClick={() => {
                setReview(false);
                setDraft(null);
              }}
            >
              Abandonner le lot
            </button>
          </Sheet>
        )}
      </main>
    </div>
  );
}
