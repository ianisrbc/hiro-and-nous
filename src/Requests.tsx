import { useState } from "react";
import { api, value } from "./data";
import { label, plus, today, type Slot } from "./planning";
import { Sheet, title, type Act } from "./ui";
const motifs = [
  "Vacances",
  "Fermeture de la crèche",
  "Hiro malade",
  "Jour férié",
];
/** Fermer la crèche sur une période (60 jours max), en une saisie. */
export function ClosureSheet({ act, close }: { act: Act; close: () => void }) {
  const [first, setFirst] = useState(today()),
    [last, setLast] = useState(today()),
    [motif, setMotif] = useState(motifs[0]);
  const submit = (direct: boolean) =>
    act(async () => {
      value(
        await api().rpc("close_period", {
          first,
          last,
          motif: motif.trim(),
          direct,
        }),
      );
      close();
    });
  const valid =
    first >= today() &&
    last >= first &&
    last <= plus(first, 59) &&
    motif.trim();
  return (
    <Sheet close={close}>
      <h2>Fermer la crèche</h2>
      <p>
        Tous les créneaux de la période passent en « Crèche fermée » et l’agenda
        Google suit.
      </p>
      <label>
        Du
        <input
          type="date"
          min={today()}
          value={first}
          onChange={(e) => {
            setFirst(e.target.value);
            if (last < e.target.value) setLast(e.target.value);
          }}
        />
      </label>
      <label>
        Au (inclus, 60 jours max)
        <input
          type="date"
          min={first}
          max={plus(first, 59)}
          value={last}
          onChange={(e) => setLast(e.target.value)}
        />
      </label>
      <label>
        Motif
        <input
          list="motifs"
          maxLength={60}
          value={motif}
          onChange={(e) => setMotif(e.target.value)}
        />
        <datalist id="motifs">
          {motifs.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>
      <button
        className="primary"
        disabled={!valid}
        onClick={() => submit(false)}
      >
        Proposer à l’autre parent
      </button>
      <button disabled={!valid} onClick={() => submit(true)}>
        Appliquer sans attendre
      </button>
    </Sheet>
  );
}
/** « Je ne peux pas » : demander à l'autre parent de prendre un créneau d'aujourd'hui ou de demain. */
export function ExpressSheet({
  slot,
  time,
  other,
  act,
  close,
}: {
  slot: Slot;
  time: string;
  other: string;
  act: Act;
  close: () => void;
}) {
  const [note, setNote] = useState("");
  return (
    <Sheet close={close}>
      <h2>Je ne peux pas</h2>
      <p>
        {title(slot)} {slot.day === today() ? "aujourd’hui" : "demain"} (
        {label(slot.day)}) à {time.slice(0, 5)}. {other} reçoit une demande
        urgente et peut l’accepter en un geste. Elle expire à l’heure du
        créneau.
      </p>
      <label>
        Message (facultatif)
        <input
          maxLength={140}
          value={note}
          placeholder="Réunion qui déborde"
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <button
        className="primary"
        onClick={() =>
          act(async () => {
            value(
              await api().rpc("ask_cover", {
                d: slot.day,
                k: slot.kind,
                note: note.trim() || null,
              }),
            );
            close();
          })
        }
      >
        Demander à {other}
      </button>
    </Sheet>
  );
}
