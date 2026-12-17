import { useEffect, useState } from "react";
import {
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Phone,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import {
  api,
  edge,
  value,
  type Code,
  type Data,
  type Doc,
  type Info,
  type InfoHistory,
} from "./data";
import { label, plus, today } from "./planning";
import { Sheet, type Act } from "./ui";
const sections = {
  sante: "Santé",
  tailles: "Tailles",
  contacts: "Contacts utiles",
  maison: "Notes de la maison",
} as const;
type Section = keyof typeof sections;
const short = (d: string) =>
  label(d, { day: "numeric", month: "short", year: "numeric" });
// Santé et tailles évoluent avec Hiro : chaque valeur porte sa date.
const dated = (s: Section) => s === "sante" || s === "tailles";
const when = (i: Info) =>
  i.measured_on
    ? "Le " + short(i.measured_on)
    : "Noté le " + short(today(new Date(i.updated_at)));
export function Infos({ data, act }: { data: Data; act: Act }) {
  const [tab, setTab] = useState<"hiro" | "maison">(
      location.hash.includes("maison") ? "maison" : "hiro",
    ),
    [info, setInfo] = useState<Info | Section | null>(null),
    [code, setCode] = useState<Code | "new" | null>(null),
    [doc, setDoc] = useState(false),
    [shown, setShown] = useState<Record<string, string>>({});
  const hide = (id: string) =>
    setShown((s) =>
      Object.fromEntries(Object.entries(s).filter(([k]) => k !== id)),
    );
  async function reveal(c: Code) {
    if (shown[c.id]) return hide(c.id);
    const { value: v } = await edge<{ value: string }>({
      action: "code",
      op: "reveal",
      id: c.id,
    });
    setShown((s) => ({ ...s, [c.id]: v }));
    setTimeout(() => hide(c.id), 30000);
  }
  async function open(d: Doc) {
    const { data: link, error } = await api()
      .storage.from("documents")
      .createSignedUrl(d.path, 60);
    if (error || !link) throw new Error("Document indisponible.");
    window.open(link.signedUrl, "_blank", "noopener");
  }
  const block = (s: Section) => {
    const list = data.infos.filter((i) => i.section === s);
    return (
      <section key={s}>
        <h2>
          {sections[s]}{" "}
          <button
            className="icon"
            aria-label={"Ajouter : " + sections[s]}
            onClick={() => setInfo(s)}
          >
            <Plus size={18} />
          </button>
        </h2>
        {!list.length && (
          <p className="todo-meta">Rien de noté pour l’instant.</p>
        )}
        {list.map((i) => (
          <div className="slot info" key={i.id}>
            <button className="todo-body" onClick={() => setInfo(i)}>
              <strong>{i.label}</strong>
              {i.value && <span className="todo-meta">{i.value}</span>}
              {dated(s) && i.value && (
                <span className="todo-meta info-date">{when(i)}</span>
              )}
            </button>
            {i.phone && (
              <a
                className="icon"
                href={"tel:" + i.phone.replace(/[^+0-9]/g, "")}
                aria-label={"Appeler " + i.label}
              >
                <Phone size={18} />
              </a>
            )}
          </div>
        ))}
      </section>
    );
  };
  return (
    <>
      <div className="chips" role="group" aria-label="Rubrique">
        <button
          className="chip"
          aria-pressed={tab === "hiro"}
          onClick={() => setTab("hiro")}
        >
          Hiro
        </button>
        <button
          className="chip"
          aria-pressed={tab === "maison"}
          onClick={() => setTab("maison")}
        >
          Maison et papiers
        </button>
      </div>
      {tab === "hiro" && (["sante", "tailles", "contacts"] as const).map(block)}
      {tab === "maison" && (
        <>
          <section>
            <h2>
              Codes{" "}
              <button
                className="icon"
                aria-label="Ajouter un code"
                onClick={() => setCode("new")}
              >
                <Plus size={18} />
              </button>
            </h2>
            {!data.codes.length && (
              <p className="todo-meta">
                Porte de l’immeuble, boîte aux lettres, alarme…
              </p>
            )}
            {data.codes.map((c) => (
              <div className="slot info" key={c.id}>
                <span className="slot-icon">
                  <KeyRound size={18} />
                </span>
                <button className="todo-body" onClick={() => setCode(c)}>
                  <strong>{c.label}</strong>
                  <span className="todo-meta code">
                    {shown[c.id] ?? "••••••"}
                  </span>
                </button>
                <button
                  className="icon"
                  aria-label={
                    (shown[c.id] ? "Masquer " : "Afficher ") + c.label
                  }
                  onClick={() => act(() => reveal(c))}
                >
                  {shown[c.id] ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            ))}
          </section>
          <section>
            <h2>
              Papiers{" "}
              <button
                className="icon"
                aria-label="Ajouter un document"
                onClick={() => setDoc(true)}
              >
                <Upload size={18} />
              </button>
            </h2>
            {!data.documents.length && (
              <p className="todo-meta">
                Carnet de santé, passeport, CAF, assurance… Rangés dans l’app,
                lisibles par vous deux seulement.
              </p>
            )}
            {data.documents.map((d) => {
              const soon = d.expires && d.expires <= plus(today(), 30);
              return (
                <div className="slot info" key={d.id}>
                  <span className="slot-icon">
                    <FileText size={18} />
                  </span>
                  <button
                    className="todo-body"
                    onClick={() => act(() => open(d))}
                  >
                    <strong>{d.title}</strong>
                    {d.expires && (
                      <span className={"todo-meta" + (soon ? " late" : "")}>
                        {d.expires < today() ? "Expiré le " : "Expire le "}
                        {short(d.expires)}
                      </span>
                    )}
                  </button>
                  <button
                    className="icon"
                    aria-label={"Supprimer " + d.title}
                    onClick={() =>
                      window.confirm(
                        "Supprimer « " + d.title + " » pour vous deux ?",
                      ) &&
                      act(async () => {
                        await api().storage.from("documents").remove([d.path]);
                        value(
                          await api().from("documents").delete().eq("id", d.id),
                        );
                      })
                    }
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
              );
            })}
          </section>
          {block("maison")}
        </>
      )}
      {info && <InfoSheet info={info} act={act} close={() => setInfo(null)} />}
      {code && <CodeSheet code={code} act={act} close={() => setCode(null)} />}
      {doc && <DocSheet act={act} close={() => setDoc(false)} />}
    </>
  );
}
function InfoSheet({
  info,
  act,
  close,
}: {
  info: Info | Section;
  act: Act;
  close: () => void;
}) {
  const row = typeof info === "string" ? null : info,
    section = row?.section ?? (info as Section);
  const [l, setL] = useState(row?.label ?? ""),
    [v, setV] = useState(row?.value ?? ""),
    [phone, setPhone] = useState(row?.phone ?? ""),
    [day, setDay] = useState(row ? (row.measured_on ?? "") : today()),
    [history, setHistory] = useState<InfoHistory[]>([]);
  const id = row?.id;
  useEffect(() => {
    if (!id || !dated(section)) return;
    let live = true;
    void api()
      .from("info_history")
      .select("*")
      .eq("info_id", id)
      .order("measured_on", { ascending: false })
      .limit(50)
      .then((r) => live && setHistory(r.data ?? []));
    return () => {
      live = false;
    };
  }, [id, section]);
  return (
    <Sheet close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const body = {
            label: l.trim(),
            value: v.trim(),
            phone: phone.trim() || null,
            ...(dated(section) && { measured_on: day || null }),
          };
          void act(async () => {
            value(
              row
                ? await api().from("infos").update(body).eq("id", row.id)
                : await api()
                    .from("infos")
                    .insert({ ...body, section }),
            );
            close();
          });
        }}
      >
        <h2>{sections[section]}</h2>
        <label>
          Intitulé
          <input
            required
            maxLength={80}
            value={l}
            placeholder={
              section === "tailles"
                ? "Pointure"
                : section === "sante"
                  ? "Allergies"
                  : section === "contacts"
                    ? "Pédiatre"
                    : "Wi-Fi"
            }
            onChange={(e) => setL(e.target.value)}
          />
        </label>
        <label>
          Détail
          <textarea
            maxLength={500}
            value={v}
            onChange={(e) => {
              setV(e.target.value);
              // Nouvelle valeur : la date passe à aujourd'hui sauf si elle a déjà été changée.
              if (row && day === (row.measured_on ?? "")) setDay(today());
            }}
          />
        </label>
        {dated(section) && (
          <label>
            Date de la mesure
            <input
              type="date"
              max={today()}
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </label>
        )}
        {(section === "contacts" || phone) && (
          <label>
            Téléphone
            <input
              type="tel"
              maxLength={25}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
        )}
        {history.length > 0 && (
          <section className="info-history" aria-label="Historique">
            <h3>Historique</h3>
            <ul>
              {history.map((h) => (
                <li key={h.id}>
                  <span>{h.value}</span>
                  <span className="todo-meta">{short(h.measured_on)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="actions">
          <button className="primary" type="submit">
            Enregistrer
          </button>
          {row && (
            <button
              type="button"
              onClick={() =>
                void act(async () => {
                  value(await api().from("infos").delete().eq("id", row.id));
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
function CodeSheet({
  code,
  act,
  close,
}: {
  code: Code | "new";
  act: Act;
  close: () => void;
}) {
  const row = code === "new" ? null : code;
  const [l, setL] = useState(row?.label ?? ""),
    [v, setV] = useState("");
  return (
    <Sheet close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await edge({
              action: "code",
              op: "save",
              id: row?.id,
              label: l.trim(),
              value: v.trim(),
            });
            close();
          });
        }}
      >
        <h2>{row ? "Modifier le code" : "Nouveau code"}</h2>
        <p className="todo-meta">
          Chiffré sur le serveur, affiché seulement à la demande. L’assistant
          n’y a pas accès.
        </p>
        <label>
          Intitulé
          <input
            required
            maxLength={60}
            value={l}
            placeholder="Porte de l’immeuble"
            onChange={(e) => setL(e.target.value)}
          />
        </label>
        <label>
          {row ? "Nouveau code" : "Code"}
          <input
            required
            maxLength={200}
            autoComplete="off"
            value={v}
            onChange={(e) => setV(e.target.value)}
          />
        </label>
        <div className="actions">
          <button className="primary" type="submit">
            Enregistrer
          </button>
          {row && (
            <button
              type="button"
              onClick={() =>
                void act(async () => {
                  value(await api().from("codes").delete().eq("id", row.id));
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
function DocSheet({ act, close }: { act: Act; close: () => void }) {
  const [file, setFile] = useState<File | null>(null),
    [t, setT] = useState(""),
    [expires, setExpires] = useState("");
  return (
    <Sheet close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!file) return;
          void act(async () => {
            if (file.size > 20 * 1024 * 1024)
              throw new Error("20 Mo au maximum par document.");
            const safe =
              file.name
                .normalize("NFD")
                .replace(/[^A-Za-z0-9._-]/g, "_")
                .slice(-100) || "document";
            const path = crypto.randomUUID() + "/" + safe;
            const up = await api()
              .storage.from("documents")
              .upload(path, file, {
                contentType: file.type || "application/octet-stream",
              });
            if (up.error) throw new Error("Envoi du document impossible.");
            const r = await api()
              .from("documents")
              .insert({
                title: t.trim(),
                path,
                mime: file.type || "application/octet-stream",
                size: file.size,
                expires: expires || null,
              });
            if (r.error) {
              await api().storage.from("documents").remove([path]);
              throw new Error(r.error.message);
            }
            close();
          });
        }}
      >
        <h2>Ajouter un document</h2>
        <label>
          Fichier (PDF ou photo, 20 Mo max)
          <input
            required
            type="file"
            accept="application/pdf,image/*"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !t) setT(f.name.replace(/\.[^.]+$/, "").slice(0, 120));
            }}
          />
        </label>
        <label>
          Titre
          <input
            required
            maxLength={120}
            value={t}
            onChange={(e) => setT(e.target.value)}
          />
        </label>
        <label>
          Date d’expiration (facultative, rappel 30 jours avant)
          <input
            type="date"
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
          />
        </label>
        <button className="primary" type="submit" disabled={!file}>
          Enregistrer
        </button>
      </form>
    </Sheet>
  );
}
