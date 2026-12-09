import { useEffect, useState } from "react";
import { api, edge, value, type Data } from "./data";
import { label, today } from "./planning";
type Common = {
  data: Data;
  act: (task: () => Promise<unknown>) => Promise<void>;
};
type List = {
  items: { id: string; summary: string; accessRole: string }[];
  personal: string[];
  shared: { seat: number; calendar: string } | null;
};
export function Agenda({ data, start, act }: Common & { start: string }) {
  const [list, setList] = useState<List | null>(null),
    [personal, choose] = useState<string[]>([]),
    [shared, family] = useState(""),
    [note, setNote] = useState(
      location.hash.includes("erreur")
        ? "La connexion Google a échoué. Vérifiez le compte choisi."
        : "",
    );
  async function get() {
    const l = await edge<List>({ action: "list" });
    setList(l);
    choose(l.personal);
    family(l.shared?.calendar ?? "");
  }
  return (
    <>
      <section className="card">
        <h2>Google Calendar</h2>
        <p>
          Connectez votre compte pour partager vos plages occupées avec le
          foyer.
        </p>
        <div className="actions">
          <button
            className="primary"
            onClick={() =>
              act(async () => {
                const { url } = await edge<{ url: string }>({
                  action: "connect",
                });
                location.assign(url);
              })
            }
          >
            Connecter ou reconnecter Google
          </button>
          <button onClick={() => act(get)}>Choisir les agendas</button>
        </div>
        {list && (
          <>
            <fieldset>
              <legend>Mes agendas personnels</legend>
              {list.items.map((c) => (
                <label className="check" key={c.id}>
                  <input
                    type="checkbox"
                    checked={personal.includes(c.id)}
                    onChange={(e) =>
                      choose(
                        e.target.checked
                          ? [...personal, c.id]
                          : personal.filter((x) => x !== c.id),
                      )
                    }
                  />
                  {c.summary}
                </label>
              ))}
            </fieldset>
            <label>
              Agenda commun du foyer
              <select
                disabled={!!list.shared}
                value={shared}
                onChange={(e) => family(e.target.value)}
              >
                <option value="">Sélectionner après accord du foyer</option>
                {list.shared && !list.items.some((c) => c.id === shared) && (
                  <option value={shared}>Agenda familial sélectionné</option>
                )}
                {list.items
                  .filter((c) => ["owner", "writer"].includes(c.accessRole))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.summary}
                    </option>
                  ))}
              </select>
            </label>
            <p>Les créneaux approuvés seront synchronisés dans cet agenda.</p>
            <button
              onClick={() =>
                act(async () => {
                  await edge({ action: "save", personal, shared });
                  await get();
                  setNote("Sélection enregistrée.");
                })
              }
            >
              Enregistrer la sélection
            </button>
          </>
        )}
      </section>
      <h2>Disponibilités</h2>
      <button
        onClick={() =>
          act(async () => {
            const r = await edge<{ warnings: string[] }>({
              action: "busy",
              start,
            });
            setNote(r.warnings.join(" ") || "Disponibilités actualisées.");
          })
        }
      >
        Actualiser les plages occupées
      </button>
      <p role="status">{note}</p>
      {data.busy.map((b, i) => (
        <p key={i}>
          {data.members.find((m) => m.seat === b.seat)?.name} ·{" "}
          {new Date(b.starts).toLocaleString("fr-FR", {
            timeZone: "Europe/Paris",
          })}{" "}
          –{" "}
          {new Date(b.ends).toLocaleTimeString("fr-FR", {
            timeZone: "Europe/Paris",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </p>
      ))}
      <h2>Synchronisation du planning</h2>
      {!data.jobs.length && (
        <p>Aucun événement à synchroniser sur la période.</p>
      )}
      {data.jobs.map((j) => (
        <p key={j.day + j.kind}>
          {label(j.day)} · {j.kind} · <strong>{j.status}</strong>
        </p>
      ))}
      <button
        onClick={() =>
          act(async () => {
            const r = await edge<{ pending?: boolean; processed?: number }>({
              action: "retry",
            });
            setNote(
              r.pending
                ? "Choisissez d’abord un agenda commun."
                : r.processed + " créneau(x) vérifié(s).",
            );
          })
        }
      >
        Vérifier et réessayer
      </button>
    </>
  );
}
export function Preferences({ data, seat, act }: Common & { seat: number }) {
  const [cfg, setCfg] = useState(data.settings),
    [day, setDay] = useState(today()),
    [repeat, setRepeat] = useState(""),
    [kind, setKind] = useState("matin"),
    [pref, setPref] = useState(""),
    [edit, setEdit] = useState(""),
    [note, setNote] = useState("");
  const weekdays = [
    "Lundi",
    "Mardi",
    "Mercredi",
    "Jeudi",
    "Vendredi",
    "Samedi",
    "Dimanche",
  ];
  return (
    <>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            const r = value(
              await api()
                .from("settings")
                .update({
                  days: cfg.days,
                  matin: cfg.matin,
                  soir: cfg.soir,
                  minutes: cfg.minutes,
                })
                .eq("id", 1)
                .eq("revision", cfg.revision)
                .select()
                .single(),
            );
            setCfg(r);
            setNote("Horaires enregistrés.");
          });
        }}
      >
        <h2>Horaires de crèche</h2>
        <p>Fuseau Europe/Paris</p>
        <div className="stats">
          {(["matin", "soir"] as const).map((k) => (
            <label key={k}>
              {k === "matin" ? "Dépôt" : "Récupération"}
              <input
                type="time"
                required
                value={cfg[k].slice(0, 5)}
                onChange={(e) => setCfg({ ...cfg, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <label>
          Durée d’un événement (minutes)
          <input
            type="number"
            min={1}
            max={180}
            required
            value={cfg.minutes}
            onChange={(e) => setCfg({ ...cfg, minutes: +e.target.value })}
          />
        </label>
        <fieldset>
          <legend>Jours de crèche</legend>
          {weekdays.map((d, i) => (
            <label className="check" key={d}>
              <input
                type="checkbox"
                checked={cfg.days.includes(i + 1)}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    days: e.target.checked
                      ? [...cfg.days, i + 1]
                      : cfg.days.filter((n) => n !== i + 1),
                  })
                }
              />
              {d}
            </label>
          ))}
        </fieldset>
        <button className="primary" disabled={!cfg.days.length}>
          Enregistrer les horaires
        </button>
        <p role="status">{note}</p>
      </form>
      <h2>Mes indisponibilités</h2>
      <label>
        Récurrence
        <select value={repeat} onChange={(e) => setRepeat(e.target.value)}>
          <option value="">À une date précise</option>
          {weekdays.map((d, i) => (
            <option key={d} value={i + 1}>
              Chaque {d.toLowerCase()}
            </option>
          ))}
        </select>
      </label>
      {!repeat && (
        <label>
          Date
          <input
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
      )}
      <label>
        Créneau
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option>matin</option>
          <option>soir</option>
        </select>
      </label>
      <button
        onClick={() =>
          act(async () =>
            value(
              await api()
                .from("rules")
                .insert({
                  seat,
                  day: repeat ? null : day,
                  weekday: repeat ? +repeat : null,
                  kind,
                }),
            ),
          )
        }
      >
        Ajouter l’indisponibilité
      </button>
      {data.rules.map((r) => (
        <p key={r.id}>
          {data.members.find((m) => m.seat === r.seat)?.name} ·{" "}
          {r.day ? label(r.day) : weekdays[r.weekday! - 1]} · {r.kind}{" "}
          {r.seat === seat && (
            <button
              onClick={() =>
                act(async () =>
                  value(await api().from("rules").delete().eq("id", r.id!)),
                )
              }
            >
              Retirer
            </button>
          )}
        </p>
      ))}
      <h2>Préférences du foyer</h2>
      {data.prefs.map((p) => (
        <p key={p.id}>
          {p.body}{" "}
          {p.seat === seat && (
            <>
              <button
                onClick={() => {
                  setPref(p.body);
                  setEdit(p.id);
                }}
              >
                Modifier
              </button>
              <button
                onClick={() =>
                  act(async () =>
                    value(
                      await api().from("preferences").delete().eq("id", p.id),
                    ),
                  )
                }
              >
                Supprimer
              </button>
            </>
          )}
        </p>
      ))}
      <label>
        Préférence pour l’assistant
        <input
          value={pref}
          maxLength={500}
          onChange={(e) => setPref(e.target.value)}
        />
      </label>
      <button
        disabled={!pref.trim()}
        onClick={() =>
          act(async () => {
            const table = api().from("preferences");
            value(
              await (edit
                ? table.update({ body: pref }).eq("id", edit)
                : table.insert({ seat, body: pref })),
            );
            setEdit("");
            setPref("");
          })
        }
      >
        Enregistrer la préférence
      </button>
      <h2>Comptes invités</h2>
      <p>{data.members.map((p) => p.name).join(" et ")}</p>
      <p>
        Les demandes et leur historique sont disponibles dans l’accueil. Le
        premier planning se confirme seul. Chaque lot suivant peut être envoyé
        pour validation ou appliqué directement.
      </p>
      <button onClick={() => api().auth.signOut()}>Se déconnecter</button>
    </>
  );
}
const kinds = [
  ["urgent", "Demandes express « Je ne peux pas »"],
  ["planning", "Planning, lots et fermetures"],
  ["todo", "Tâches qui me sont confiées"],
  ["document", "Papiers qui expirent"],
  ["info", "Autres nouvelles du foyer"],
] as const;
const keyBytes = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
    c.charCodeAt(0),
  );
async function currentSubscription() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window))
    return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}
export function Notifications({ data, act }: Common) {
  const supported =
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  const [on, setOn] = useState<boolean | null>(null),
    [muted, setMuted] = useState(data.muted);
  useEffect(() => {
    void currentSubscription().then((s) => setOn(!!s));
  }, []);
  async function enable() {
    if ((await Notification.requestPermission()) !== "granted")
      throw new Error(
        "Notifications refusées. Autorisez-les dans les réglages du téléphone.",
      );
    const { key } = await edge<{ key: string | null }>({ action: "push" });
    if (!key)
      throw new Error(
        "Les notifications push restent à configurer sur le serveur.",
      );
    const reg = await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(key),
      }));
    const json = sub.toJSON();
    value(
      await api().from("push_subscriptions").upsert(
        {
          endpoint: sub.endpoint,
          p256dh: json.keys!.p256dh,
          auth: json.keys!.auth,
        },
        { onConflict: "endpoint" },
      ),
    );
    setOn(true);
  }
  async function disable() {
    const sub = await currentSubscription();
    if (sub) {
      value(
        await api()
          .from("push_subscriptions")
          .delete()
          .eq("endpoint", sub.endpoint),
      );
      await sub.unsubscribe();
    }
    setOn(false);
  }
  return (
    <section className="card">
      <h2>Notifications</h2>
      {!supported ? (
        <p>
          Sur iPhone, ajoutez d’abord l’app à l’écran d’accueil (Partager → Sur
          l’écran d’accueil), puis ouvrez-la depuis l’icône.
        </p>
      ) : (
        <div className="actions">
          {on ? (
            <button onClick={() => act(disable)}>
              Couper sur cet appareil
            </button>
          ) : (
            <button className="primary" onClick={() => act(enable)}>
              Activer sur cet appareil
            </button>
          )}
        </div>
      )}
      <fieldset>
        <legend>Me prévenir pour</legend>
        {kinds.map(([k, text]) => (
          <label className="check" key={k}>
            <input
              type="checkbox"
              checked={!muted.includes(k)}
              onChange={(e) => {
                const next = e.target.checked
                  ? muted.filter((m) => m !== k)
                  : [...muted, k];
                setMuted(next);
                void act(async () =>
                  value(
                    await api()
                      .from("push_prefs")
                      .upsert({ muted: next }, { onConflict: "seat" }),
                  ),
                );
              }}
            />
            {text}
          </label>
        ))}
      </fieldset>
      <p className="todo-meta">
        Vous n’êtes jamais prévenu de vos propres actions. L’historique garde 90
        jours.
      </p>
    </section>
  );
}
