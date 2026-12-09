import { useEffect, useRef, useState } from "react";
import { Mic, Send, Square, Undo2, Volume2 } from "lucide-react";
import { api, edge, value } from "./data";
import { Sheet } from "./ui";
type Undo = {
  table: "groceries" | "todos";
  id: string;
  op: "delete" | "uncheck";
};
type Answer = { reply: string; done: string[]; undo: Undo[] };
const UNDO_MS = 10000;
function speak(text: string) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "fr-FR";
  speechSynthesis.speak(u);
}
export async function undoAll(list: Undo[]) {
  for (const u of list)
    value(
      u.op === "delete"
        ? await api().from(u.table).delete().eq("id", u.id)
        : await api().from(u.table).update({ done_at: null }).eq("id", u.id),
    );
}
/** Bouton micro de l'en-tête et fenêtre de l'assistant vocal. */
export function Assistant({ refresh }: { refresh: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="profile mic"
        aria-label="Parler à l’assistant"
        onClick={() => setOpen(true)}
      >
        <Mic size={20} />
      </button>
      {open && (
        <AssistantSheet
          refresh={refresh}
          close={() => {
            if ("speechSynthesis" in window) speechSynthesis.cancel();
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
function AssistantSheet({
  refresh,
  close,
}: {
  refresh: () => Promise<void>;
  close: () => void;
}) {
  const [text, setText] = useState(""),
    [heard, setHeard] = useState(""),
    [answer, setAnswer] = useState<Answer | null>(null),
    [state, setState] = useState<"idle" | "rec" | "busy">("idle"),
    [err, setErr] = useState(""),
    [undoUntil, setUndoUntil] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null),
    mounted = useRef(true),
    timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const canRecord = !!navigator.mediaDevices && "MediaRecorder" in window;
  useEffect(
    () => () => {
      mounted.current = false;
      clearTimeout(timer.current);
      recorder.current?.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );
  useEffect(() => {
    if (!undoUntil) return;
    const t = setTimeout(() => setUndoUntil(0), undoUntil - Date.now());
    return () => clearTimeout(t);
  }, [undoUntil]);
  async function ask(request: string) {
    const body = request.trim();
    if (!body) return;
    setState("busy");
    setErr("");
    setHeard(body);
    setAnswer(null);
    try {
      const a = await edge<Answer>({
        action: "voice",
        text: body.slice(0, 500),
      });
      if (!mounted.current) return;
      setAnswer(a);
      setText("");
      speak(a.reply);
      if (a.undo.length) setUndoUntil(Date.now() + UNDO_MS);
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      if (mounted.current) setState("idle");
    }
  }
  async function record() {
    if (state === "rec") {
      recorder.current?.stop();
      return;
    }
    setErr("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) return stream.getTracks().forEach((t) => t.stop());
      const r = new MediaRecorder(stream);
      recorder.current = r;
      const chunks: BlobPart[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = () => {
        clearTimeout(timer.current);
        stream.getTracks().forEach((t) => t.stop());
        if (!mounted.current) return;
        setState("busy");
        edge<{ text: string }>(new Blob(chunks, { type: r.mimeType }))
          .then((res) => ask(res.text))
          .catch((e) => {
            setErr((e as Error).message);
            setState("idle");
          });
      };
      r.start();
      setState("rec");
      timer.current = setTimeout(
        () => r.state === "recording" && r.stop(),
        30000,
      );
    } catch {
      setErr(
        "Micro indisponible. Autorisez-le dans les réglages ou écrivez votre demande.",
      );
      setState("idle");
    }
  }
  return (
    <Sheet close={close}>
      <h2>Assistant</h2>
      <p className="todo-meta">
        « Qu’est-ce qu’il reste à acheter ? », « Ajoute des œufs », « Qui gère
        le ménage cette semaine ? »
      </p>
      {canRecord && (
        <button
          className={"primary record" + (state === "rec" ? " on" : "")}
          disabled={state === "busy"}
          onClick={() => void record()}
        >
          {state === "rec" ? <Square size={18} /> : <Mic size={18} />}
          {state === "rec"
            ? "Terminer"
            : state === "busy"
              ? "Un instant…"
              : "Parler"}
        </button>
      )}
      <form
        className="todo-add"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(text);
        }}
      >
        <label className="sr-only" htmlFor="assistant-text">
          Demande écrite
        </label>
        <input
          id="assistant-text"
          maxLength={500}
          value={text}
          placeholder="Ou écrivez votre demande"
          onChange={(e) => setText(e.target.value)}
        />
        <button
          className="icon"
          type="submit"
          aria-label="Envoyer"
          disabled={state !== "idle"}
        >
          <Send size={18} />
        </button>
      </form>
      {heard && <p className="bubble mine">{heard}</p>}
      {answer && (
        <div className="bubble" role="status">
          <p>{answer.reply}</p>
          {answer.done.length > 0 && (
            <ul>
              {answer.done.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
          <div className="actions">
            <button
              className="icon"
              aria-label="Réécouter"
              onClick={() => speak(answer.reply)}
            >
              <Volume2 size={18} />
            </button>
            {undoUntil > 0 && (
              <button
                onClick={() => {
                  const list = answer.undo;
                  setUndoUntil(0);
                  void undoAll(list)
                    .then(() => {
                      setAnswer({ ...answer, done: ["Annulé."], undo: [] });
                      return refresh();
                    })
                    .catch((e) => setErr((e as Error).message));
                }}
              >
                <Undo2 size={16} /> Annuler
              </button>
            )}
          </div>
        </div>
      )}
      {err && <p role="alert">{err}</p>}
    </Sheet>
  );
}
