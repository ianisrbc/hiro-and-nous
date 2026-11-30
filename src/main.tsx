import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Sprout, CalendarDays, Sun, Sunset, LockKeyhole } from "lucide-react";
import { client, api } from "./data";
import { today, label } from "./planning";
import { Family } from "./Family";
import "./style.css";
export function Brand() {
  return (
    <div className="brand">
      <span className="mark">
        <Sprout aria-hidden />
      </span>{" "}
      Hiro <i>&</i> Nous
    </div>
  );
}
function App() {
  const [uid, setUid] = useState<string | null>(null),
    [err, error] = useState(""),
    [ready, setReady] = useState(!client);
  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((_e, s) => {
      setUid(s?.user.id ?? null);
      setReady(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (uid) return <Family key={uid} uid={uid} />;
  return (
    <main className="welcome">
      <Brand />
      <div className="welcome-grid">
        <section>
          <span className="eyebrow">
            <LockKeyhole size={15} /> Espace familial privé
          </span>
          <h1>
            Notre planning
            <br />
            <em>à deux.</em>
          </h1>
          <p>
            Les dépôts, les récupérations et les petits changements de la
            semaine de Hiro.
          </p>
          <button
            className="primary login"
            disabled={!ready}
            onClick={async () => {
              try {
                const result = await api().auth.signInWithOAuth({
                  provider: "google",
                  options: {
                    redirectTo: location.origin + import.meta.env.BASE_URL,
                  },
                });
                if (result.error) throw result.error;
              } catch (e) {
                error((e as Error).message);
              }
            }}
          >
            <b className="google">G</b>
            {ready ? "Continuer avec Google" : "Connexion en cours…"}
          </button>
          <small>Réservé aux deux parents invités.</small>
          {err && <p role="alert">{err}</p>}
        </section>
        <div className="paper">
          <div className="binding">
            <i />
            <i />
          </div>
          <div className="paper-head">
            <CalendarDays />
            <span>Le carnet de Hiro</span>
          </div>
          <h2>{label(today(), { weekday: "long" })}</h2>
          <p>
            {label(today(), { day: "numeric", month: "long", year: "numeric" })}
          </p>
          <div className="ticket">
            <Sun /> Dépôt à la crèche
          </div>
          <div className="ticket dusk">
            <Sunset /> Récupération
          </div>
        </div>
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
if (import.meta.env.PROD && "serviceWorker" in navigator)
  window.addEventListener("load", () => {
    void navigator.serviceWorker
      .register(import.meta.env.BASE_URL + "sw.js")
      .catch(() => {});
  });
