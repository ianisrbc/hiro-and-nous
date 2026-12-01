import { useEffect, useRef, useState } from "react";
import { Mic, Trash2, Volume2, Square } from "lucide-react";
import { api, edge, value, type Data } from "./data";
import { label, today, type Slot } from "./planning";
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
export function Discussion({
  data,
  seat,
  start,
  act,
  name,
  prepare,
}: Common & {
  seat: number;
  start: string;
  name: (n: number) => string;
  prepare: (s: Slot[], rev: number) => void;
}) {
  const [text, setText] = useState(""),
    [rec, setRec] = useState(false),
    [consent, setConsent] = useState(false),
    [working, work] = useState(false),
    [suggest, setSuggest] = useState<{
      changes: Slot[];
      revision: number;
    } | null>(null);
  const [preference, setPreference] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const voice = useRef<SpeechSynthesisUtterance | null>(null);
  function stopReading() {
    if (!voice.current) return;
    voice.current = null;
    speechSynthesis.cancel();
  }
  function toggleReading(id: string, body: string) {
    stopReading();
    if (reading === id) {
      setReading(null);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(body);
    utterance.lang = "fr-FR";
    const finish = () => {
      if (voice.current === utterance) {
        voice.current = null;
        setReading(null);
      }
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    voice.current = utterance;
    setReading(id);
    speechSynthesis.speak(utterance);
  }
  useEffect(() => {
    if (reading && !data.messages.some((m) => m.id === reading)) {
      stopReading();
      setReading(null);
    }
  }, [reading, data.messages]);
  const recorder = useRef<MediaRecorder | null>(null),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopReading();
      clearTimeout(timer.current);
      const r = recorder.current;
      if (r && r.state !== "inactive") r.stop();
      r?.stream.getTracks().forEach((t) => t.stop());
    };
  }, []);
  async function record() {
    if (rec) {
      recorder.current?.stop();
      return;
    }
    if (!consent || !navigator.mediaDevices || !window.MediaRecorder)
      throw new Error("Microphone indisponible.");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!mounted.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    try {
      const r = new MediaRecorder(stream);
      recorder.current = r;
      const chunks: BlobPart[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = () => {
        clearTimeout(timer.current);
        stream.getTracks().forEach((t) => t.stop());
        if (!mounted.current) return;
        setRec(false);
        work(true);
        void act(async () => {
          const res = await edge<{ text: string }>(
            new Blob(chunks, { type: r.mimeType }),
          );
          setText(res.text);
        }).finally(() => work(false));
      };
      r.start();
      setRec(true);
      timer.current = setTimeout(() => {
        if (r.state === "recording") r.stop();
      }, 60000);
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      throw e;
    }
  }
  async function send(useAI: boolean) {
    const body = text.trim();
    if (!body) return;
    work(true);
    setSuggest(null);
    setPreference(null);
    await act(async () => {
      value(await api().from("messages").insert({ body, seat }));
      setText("");
      if (useAI) {
        await edge({ action: "busy", start }).catch(() => {});
        const result = await edge<{
          changes: Slot[];
          revision: number;
          preference?: string;
        }>({
          action: "chat",
          text: body,
          start,
        });
        setPreference(result.preference ?? null);
        if (result.changes.length) setSuggest(result);
      }
    });
    work(false);
  }
  return (
    <>
      <div className="thread">
        {!data.messages.length && (
          <p>
            Écrivez au foyer ou demandez un échange de créneaux à l’assistant.
          </p>
        )}
        {data.messages.map((m) => (
          <article
            className={"bubble " + (m.seat === seat ? "mine" : "")}
            key={m.id}
          >
            <strong>{m.assistant ? "Assistant" : name(m.seat)}</strong>
            <p>{m.body}</p>
            <div className="actions">
              {m.assistant && "speechSynthesis" in window && (
                <button
                  className="icon"
                  aria-label={
                    reading === m.id ? "Arrêter la lecture" : "Lire la réponse"
                  }
                  onClick={() => toggleReading(m.id, m.body)}
                >
                  {reading === m.id ? (
                    <>
                      <Square size={16} />
                      Arrêter
                    </>
                  ) : (
                    <>
                      <Volume2 size={16} />
                      Lire
                    </>
                  )}
                </button>
              )}
              {m.seat === seat && (
                <button
                  className="icon"
                  aria-label="Supprimer le message"
                  onClick={() =>
                    act(async () =>
                      value(
                        await api().from("messages").delete().eq("id", m.id),
                      ),
                    )
                  }
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
      {preference && (
        <button
          onClick={() =>
            act(async () => {
              value(
                await api()
                  .from("preferences")
                  .insert({ seat, body: preference }),
              );
              setPreference(null);
            })
          }
        >
          Mémoriser cette préférence
        </button>
      )}
      {suggest && (
        <button onClick={() => prepare(suggest.changes, suggest.revision)}>
          Examiner le lot proposé
        </button>
      )}
      <label>
        Votre message
        <textarea
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Mardi matin, je ne peux pas déposer Hiro…"
        />
      </label>
      <div className="actions">
        <button
          className="primary"
          disabled={!text.trim() || working}
          onClick={() => send(false)}
        >
          Envoyer au foyer
        </button>
        <button disabled={!text.trim() || working} onClick={() => send(true)}>
          Demander à l’assistant
        </button>
      </div>
      <details>
        <summary>Dicter un message</summary>
        <label className="check">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          J’accepte l’envoi de cet audio à Groq pour transcription.
        </label>
        <button
          disabled={working || (!rec && !consent)}
          onClick={() => act(record)}
        >
          <Mic size={17} />
          {rec ? "Terminer la dictée" : "Enregistrer · 1 min max."}
        </button>
        <p>Relisez la transcription avant l’envoi.</p>
      </details>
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
