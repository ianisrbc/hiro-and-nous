import test from "node:test";
import assert from "node:assert/strict";
import {
  today,
  monday,
  windowSlots,
  plus,
  defaults,
  balance,
} from "../src/planning";
test("minuit français, DST et passage d’année", () => {
  assert.equal(today(new Date("2026-03-29T22:30Z")), "2026-03-30");
  assert.equal(today(new Date("2026-10-25T23:05Z")), "2026-10-26");
  assert.equal(monday("2027-01-01"), "2026-12-28");
  assert.equal(plus("2026-03-28", 2), "2026-03-30");
});
test("équité et changements minimaux", () => {
  const s = windowSlots("2026-11-30", defaults, []);
  const plan = balance(s, []);
  assert.equal(plan.length, 20);
  assert.equal(plan.filter((x) => x.owner === 1).length, 10);
  assert.deepEqual(balance(plan, []), []);
  assert.equal(
    windowSlots("2026-12-07", defaults, plan).filter(
      (x) => x.version === 0 && x.owner !== 0,
    ).length,
    10,
  );
});
test("contraintes fermes et fermeture", () => {
  const s = windowSlots("2026-11-30", defaults, []);
  s[0].owner = -1;
  const changes = balance(s, [
    { seat: 1, weekday: 1, day: null, kind: "soir" },
  ]);
  assert(!changes.some((x) => x.day === s[0].day && x.kind === "matin"));
  assert.equal(changes.find((x) => x.day === s[0].day)?.owner, 2);
});
test("le lot garde la dernière affectation et annule un retour à l’origine", async () => {
  const { mergeBatch } = await import("../src/planning");
  const base = windowSlots("2026-11-30", defaults, []);
  const batch = mergeBatch(
    [],
    base.slice(0, 2).map((s) => ({ ...s, owner: 1 })),
    base,
  );
  assert.equal(batch.length, 2);
  assert.equal(mergeBatch(batch, [{ ...base[0], owner: 2 }], base)[0].owner, 2);
  assert.equal(mergeBatch(batch, [base[0]], base).length, 1);
  assert.throws(() =>
    mergeBatch(batch, [{ ...base[0], version: 1, owner: 2 }], base),
  );
});
