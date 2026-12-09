import assert from "node:assert/strict";
import test from "node:test";
import {
  allTags,
  grouped,
  matches,
  parseTags,
  quickParse,
  urgent,
  type Todo,
} from "../src/todoModel";
const todo = (over: Partial<Todo>): Todo => ({
  id: Math.random().toString(),
  title: "Tâche",
  notes: null,
  due: null,
  assignee: null,
  tags: [],
  created_by: 1,
  created_at: "2026-12-01T10:00:00Z",
  done_at: null,
  done_by: null,
  ...over,
});
test("tags normalisés, uniques et limités", () => {
  assert.deepEqual(parseTags(" Crèche, courses ,crèche,#Maison,, "), [
    "crèche",
    "courses",
    "maison",
  ]);
  assert.equal(parseTags("a,b,c,d,e,f,g,h,i,j").length, 8);
  assert.equal(parseTags("x".repeat(40))[0].length, 30);
});
test("saisie rapide avec #tags", () => {
  assert.deepEqual(quickParse("Acheter des couches #Courses #crèche"), {
    title: "Acheter des couches",
    tags: ["courses", "crèche"],
  });
  assert.deepEqual(quickParse("Prendre RDV #pédiatre demain"), {
    title: "Prendre RDV demain",
    tags: ["pédiatre"],
  });
  assert.deepEqual(quickParse("Tâche n°#1"), { title: "Tâche n°#1", tags: [] });
});
test("filtres par personne, tag et état", () => {
  const a = todo({ assignee: 1, tags: ["crèche"] }),
    b = todo({ assignee: 2 }),
    c = todo({ tags: ["crèche"] }),
    d = todo({ done_at: "2026-12-02T08:00:00Z", done_by: 2 });
  const pick = (f: Parameters<typeof matches>[1]) =>
    [a, b, c, d].filter((t) => matches(t, f));
  assert.deepEqual(pick({ who: "toutes", tag: null, done: false }), [a, b, c]);
  assert.deepEqual(pick({ who: 1, tag: null, done: false }), [a]);
  assert.deepEqual(pick({ who: "communes", tag: null, done: false }), [c]);
  assert.deepEqual(pick({ who: "toutes", tag: "crèche", done: false }), [a, c]);
  assert.deepEqual(pick({ who: "toutes", tag: null, done: true }), [d]);
  assert.deepEqual(allTags([a, c, todo({ tags: ["maison"] })]), [
    "crèche",
    "maison",
  ]);
});
test("regroupement par échéance et urgences de l'accueil", () => {
  const day = "2026-12-08";
  const late = todo({ title: "retard", due: "2026-12-07" }),
    now = todo({ title: "jour", due: day, assignee: 1 }),
    later = todo({ title: "plus tard", due: "2026-12-20" }),
    none = todo({ title: "sans" }),
    other = todo({ title: "autre", due: day, assignee: 2 });
  assert.deepEqual(
    grouped([none, later, now, late, other], day).map((g) => [
      g.group,
      g.items.map((t) => t.title),
    ]),
    [
      ["retard", ["retard"]],
      ["aujourdhui", ["jour", "autre"]],
      ["avenir", ["plus tard"]],
      ["sans", ["sans"]],
    ],
  );
  assert.deepEqual(
    urgent([none, later, now, late, other], 1, day).map((t) => t.title),
    ["retard", "jour"],
  );
});
