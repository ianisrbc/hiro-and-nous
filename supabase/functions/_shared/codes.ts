// Codes du foyer : chiffrés au repos, lus un par un à la demande d'un parent.
import { db, checked, seal, unseal, Fault } from "./base.ts";
export async function codes(
  seat: number,
  p: { op?: string; id?: string; label?: string; value?: string },
) {
  if (p.op === "reveal") {
    if (typeof p.id !== "string") throw new Fault(400, "Code inconnu");
    const row = checked(
      await db.from("codes").select("secret").eq("id", p.id).maybeSingle(),
    );
    if (!row) throw new Fault(404, "Code introuvable");
    return { value: await unseal(row.secret) };
  }
  if (p.op === "save") {
    const label = String(p.label ?? "").trim(),
      value = String(p.value ?? "").trim();
    if (!label || label.length > 60 || !value || value.length > 200)
      throw new Fault(400, "Libellé ou code invalide");
    const row = {
      label,
      secret: await seal(value),
      updated_by: seat,
      updated_at: new Date().toISOString(),
    };
    const saved = checked(
      p.id
        ? await db.from("codes").update(row).eq("id", p.id).select("id")
        : await db.from("codes").insert(row).select("id"),
    );
    if (!saved?.length) throw new Fault(404, "Code introuvable");
    return { id: saved[0].id };
  }
  throw new Fault(400, "Action inconnue");
}
