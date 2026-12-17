import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
async function setup() {
  const db = new PGlite();
  await db.exec(
    "create role supabase_auth_admin;create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create table auth.identities(user_id uuid,provider text,identity_data jsonb);create function auth.uid() returns uuid language sql as $$select current_setting('app.uid',true)::uuid$$;",
  );
  for (const f of (await readdir("supabase/migrations")).sort())
    await db.exec(await readFile("supabase/migrations/" + f, "utf8"));
  const ids = [1, 2, 3].map((n) => "00000000-0000-4000-8000-00000000000" + n);
  for (const id of ids)
    await db.query("insert into auth.users values($1)", [id]);
  await db.query(
    "insert into members values(1,$1,'Camille'),(2,$2,'Sacha')",
    ids.slice(0, 2),
  );
  // Crèche tous les jours pour des tests indépendants de la date.
  await db.exec(
    "update settings set days='{1,2,3,4,5,6,7}', matin='00:01', soir='23:58'",
  );
  await db.exec("set role authenticated");
  const login = (i: number) =>
    db.query("select set_config('app.uid',$1,false)", [ids[i]]);
  const one = async <T>(sql: string, args: unknown[] = []) =>
    (await db.query<T>(sql, args)).rows[0];
  const all = async <T>(sql: string, args: unknown[] = []) =>
    (await db.query<T>(sql, args)).rows;
  return { db, login, one, all };
}
const paris = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(
    new Date(),
  );
const shift = (d: string, n: number) =>
  new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

test("notifications : destinataire, lecture et préférences", async () => {
  const { db, login, all, one } = await setup();
  try {
    await login(0);
    await db.exec("insert into todos(title,assignee) values('Vaccin',2)");
    assert.deepEqual(await all("select body from notifications"), []);
    await login(1);
    const [n] = await all<{ id: string; kind: string; recipient: number }>(
      "select id,kind,recipient from notifications",
    );
    assert.equal(n.kind, "todo");
    assert.equal(n.recipient, 2);
    await db.query("update notifications set read_at=now() where id=$1", [
      n.id,
    ]);
    assert.ok(
      (await one<{ read_at: Date }>("select read_at from notifications"))
        .read_at,
    );
    await db.exec(
      "insert into push_subscriptions(endpoint,p256dh,auth) values('https://push.example/1','k','a')",
    );
    await db.exec("insert into push_prefs(muted) values('{courses}')");
    await assert.rejects(
      db.exec("insert into push_prefs(seat,muted) values(1,'{}')"),
    );
    await login(0);
    assert.deepEqual(await all("select * from push_subscriptions"), []);
  } finally {
    await db.close();
  }
});

test("demande express et fermeture de la crèche", async () => {
  const { db, login, one, all } = await setup();
  try {
    const tomorrow = shift(paris(), 1);
    await login(0);
    await db.query(
      "select submit_batch($1::jsonb,(select revision from settings),true)",
      [
        JSON.stringify([
          { day: tomorrow, kind: "matin", owner: 1, version: 0 },
          { day: tomorrow, kind: "soir", owner: 2, version: 0 },
        ]),
      ],
    );
    await assert.rejects(
      db.query("select ask_cover($1,'soir','x')", [tomorrow]),
      /pas attribué/,
    );
    await assert.rejects(
      db.query("select ask_cover($1,'matin','x')", [shift(paris(), 3)]),
      /aujourd’hui ou demain/,
    );
    const { ask_cover: pid } = await one<{ ask_cover: string }>(
      "select ask_cover($1,'matin','Réunion tôt')",
      [tomorrow],
    );
    await assert.rejects(
      db.query("select ask_cover($1,'matin',null)", [tomorrow]),
      /déjà en cours/,
    );
    await login(1);
    const urgent = await one<{ body: string; kind: string }>(
      "select body,kind from notifications where kind='urgent'",
    );
    assert.match(
      urgent.body,
      /Camille ne peut pas assurer le dépôt demain .* « Réunion tôt »/,
    );
    assert.equal(
      (await one<{ decide: string }>("select decide($1,true)", [pid])).decide,
      "appliquée",
    );
    assert.equal(
      (
        await one<{ owner: number }>(
          "select owner from slots where day=$1 and kind='matin'",
          [tomorrow],
        )
      ).owner,
      2,
    );
    // Fermeture de 60 jours max, au-delà de la limite de 28 changements.
    await assert.rejects(
      db.query("select close_period($1,$2,'Vacances',true)", [
        tomorrow,
        shift(tomorrow, 60),
      ]),
      /60 jours/,
    );
    const { close_period: cid } = await one<{ close_period: string }>(
      "select close_period($1,$2,'Vacances de Noël',false)",
      [tomorrow, shift(tomorrow, 20)],
    );
    const p = await one<{ changes: unknown[]; kind: string; status: string }>(
      "select changes,kind,status from proposals where id=$1",
      [cid],
    );
    assert.equal(p.kind, "fermeture");
    assert.equal(p.changes.length, 42);
    await login(0);
    assert.equal(
      (await one<{ decide: string }>("select decide($1,true)", [cid])).decide,
      "appliquée",
    );
    assert.equal((await all("select from slots where owner=-1")).length, 42);
    await assert.rejects(
      db.query("select close_period($1,$1,'Encore',true)", [tomorrow]),
      /déjà fermée/,
    );
  } finally {
    await db.close();
  }
});

test("courses, tâches récurrentes et infos du foyer", async () => {
  const { db, login, one, all } = await setup();
  try {
    await login(0);
    const g = await one<{ id: string; created_by: number }>(
      "insert into groceries(name,aisle) values(' Œufs ','frais') returning id,created_by",
    );
    assert.equal(g.created_by, 1);
    await login(1);
    await db.query("update groceries set done_at='2000-01-01' where id=$1", [
      g.id,
    ]);
    assert.equal(
      (await one<{ done_by: number }>("select done_by from groceries")).done_by,
      2,
    );
    await assert.rejects(
      db.exec("insert into groceries(name,aisle) values('x','rayon')"),
    );
    // Ménage chaque semaine en alternant.
    const t = await one<{ id: string }>(
      "insert into todos(title,assignee,tags,due,repeat,rotate) values('Ménage',2,'{ménage}',$1,'semaine',true) returning id",
      [paris()],
    );
    await db.query("update todos set done_at=now() where id=$1", [t.id]);
    await db.query("update todos set done_at=null where id=$1", [t.id]);
    await db.query("update todos set done_at=now() where id=$1", [t.id]);
    const next = await all<{ assignee: number; due: Date; previous: string }>(
      "select assignee,due,previous from todos where done_at is null",
    );
    assert.equal(next.length, 1);
    assert.equal(next[0].assignee, 1);
    assert.equal(next[0].previous, t.id);
    await assert.rejects(
      db.exec("insert into todos(title,rotate) values('x',true)"),
    );
    // Infos et codes : la valeur chiffrée d'un code n'est pas lisible par l'API cliente.
    await db.exec(
      "insert into infos(section,label,value,phone) values('contacts','Pédiatre','Dr Martin','01 23 45 67 89')",
    );
    assert.equal(
      (await one<{ updated_by: number }>("select updated_by from infos"))
        .updated_by,
      2,
    );
    // Mesures datées : l'ancienne valeur part dans l'historique avec sa date.
    await db.exec(
      "insert into infos(section,label,value,measured_on) values('tailles','Poids','9 kg','2026-11-02')",
    );
    await db.exec("update infos set label='Poids (kg)' where label='Poids'");
    assert.deepEqual(await all("select * from info_history"), []);
    await db.exec(
      "update infos set value='9,4 kg', measured_on='2026-12-15' where section='tailles'",
    );
    assert.deepEqual(
      await all(
        "select value,measured_on::text as d,recorded_by from info_history",
      ),
      [{ value: "9 kg", d: "2026-11-02", recorded_by: 2 }],
    );
    await assert.rejects(
      db.exec(
        "insert into info_history(info_id,value,measured_on) select id,'x',now() from infos",
      ),
    );
    await assert.rejects(
      db.exec("insert into codes(label,secret) values('Porte','x')"),
    );
    await db.exec("reset role");
    await db.exec("insert into codes(label,secret) values('Porte','scellé')");
    await db.exec("set role authenticated");
    await assert.rejects(db.exec("select secret from codes"));
    assert.equal(
      (await one<{ label: string }>("select label from codes")).label,
      "Porte",
    );
    await db.exec(
      `insert into documents(title,path,mime,size,expires) values('Passeport','00000000-0000-4000-8000-000000000001/passeport.pdf','application/pdf',1000,'${shift(paris(), 10)}')`,
    );
    await db.exec("reset role");
    assert.equal(
      (await one<{ document_reminders: number }>("select document_reminders()"))
        .document_reminders,
      1,
    );
    assert.equal(
      (await one<{ document_reminders: number }>("select document_reminders()"))
        .document_reminders,
      0,
    );
    assert.match(
      (
        await one<{ body: string }>(
          "select body from notifications where kind='document'",
        )
      ).body,
      /« Passeport » expire le/,
    );
  } finally {
    await db.close();
  }
});
