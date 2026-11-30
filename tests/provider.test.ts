import { test } from "node:test";
import assert from "node:assert/strict";
import { instant, syncFailure } from "../supabase/functions/_shared/event";
test("horaires Calendar en UTC avant et après DST", () => {
  assert.equal(
    new Date(instant("2026-03-27", "08:00")).toISOString(),
    "2026-03-27T07:00:00.000Z",
  );
  assert.equal(
    new Date(instant("2026-03-30", "08:00")).toISOString(),
    "2026-03-30T06:00:00.000Z",
  );
  assert.throws(() => instant("2026-03-29", "02:30"));
});
test("quota, révocation et conflits externes", () => {
  assert.equal(syncFailure(429, 4).attempts, 5);
  assert.equal(syncFailure(401, 0).status, "reconnexion requise");
  assert.equal(syncFailure(412, 0).status, "conflit externe");
});
