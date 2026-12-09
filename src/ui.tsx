import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import type { Slot } from "./planning";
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
export type Act = (task: () => Promise<unknown>) => Promise<void>;
