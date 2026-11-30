import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
test("isolation, deux accords distincts, décisions répétées, version périmée et outbox", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "create role supabase_auth_admin;create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create table auth.identities(user_id uuid,provider text,identity_data jsonb);create function auth.uid() returns uuid language sql as $$select current_setting('app.uid',true)::uuid$$;",
    );
    for (const f of (await readdir("supabase/migrations")).sort())
      await db.exec(await readFile("supabase/migrations/" + f, "utf8"));
    const ids = [1, 2, 3].map((n) => "00000000-0000-4000-8000-00000000000" + n);
    for (const id of ids)
      await db.query("insert into auth.users values($1)", [id]);
    await db.query(
      "insert into members values(1,$1,'A'),(2,$2,'B')",
      ids.slice(0, 2),
    );
    await db.exec("set role service_role");
    const reserve = async (seat: number, action: string) =>
      (
        await db.query<{ wait: number }>(
          "select reserve_action($1,$2) as wait",
          [seat, action],
        )
      ).rows[0].wait;
    for (let i = 0; i < 30; i++) assert.equal(await reserve(1, "chat"), 0);
    const wait = await reserve(1, "chat");
    assert(wait >= 1 && wait <= 3600);
    for (const action of ["busy", "audio", "list", "save", "connect", "retry"])
      assert.equal(await reserve(1, action), 0);
    assert.equal(await reserve(2, "chat"), 0);
    await db.exec(
      "update action_usage set hour_start=hour_start-interval '1 hour'",
    );
    assert.equal(await reserve(1, "chat"), 0);
    await db.exec("reset role;set role authenticated");
    await assert.rejects(reserve(1, "chat"));
    const login = (i: number) =>
      db.query("select set_config('app.uid',$1,false)", [ids[i]]);
    const diff = JSON.stringify([
      { day: "2026-11-30", kind: "matin", owner: 1, version: 0 },
    ]);
    const propose = async () =>
      (await db.query<{ id: string }>("select propose($1,0) id", [diff]))
        .rows[0].id;
    const decide = async (id: string) =>
      (
        await db.query<{ status: string }>("select decide($1,true) status", [
          id,
        ])
      ).rows[0].status;
    await login(2);
    assert.equal((await db.query("select * from members")).rows.length, 0);
    await assert.rejects(propose);
    await login(0);
    await assert.rejects(
      db.exec("insert into slots values('2026-11-30','matin',1,1)"),
    );
    const batchDays = ["2026-12-07", "2026-12-08"];
    const batch = (owner: number, version: number) =>
      JSON.stringify(
        batchDays.map((day) => ({ day, kind: "soir", owner, version })),
      );
    const submit = async (initial: boolean, owner: number, version: number) =>
      (
        await db.query<{ id: string }>("select submit_batch($1,0,$2) id", [
          batch(owner, version),
          initial,
        ])
      ).rows[0].id;
    await login(2);
    await assert.rejects(submit(true, 1, 0));
    await login(0);
    const initial = await submit(true, 1, 0);
    assert.equal(
      (await db.query("select * from approvals where proposal=$1", [initial]))
        .rows.length,
      1,
    );
    assert.equal(
      (await db.query("select * from slots where owner=1")).rows.length,
      2,
    );
    await assert.rejects(submit(true, 2, 1));
    const lot = await submit(false, 2, 1);
    assert.equal(await decide(lot), "en attente");
    await login(1);
    await db.query(
      "insert into rules(seat,day,kind) values(2,'2026-12-08','soir')",
    );
    assert.equal(await decide(lot), "à recalculer");
    assert.equal(
      (await db.query("select * from slots where owner=1")).rows.length,
      2,
    );
    await db.exec("delete from rules where seat=2");
    await login(0);
    const fresh = await submit(false, 2, 1);
    await login(1);
    assert.equal(await decide(fresh), "appliquée");
    assert.equal(
      (await db.query("select * from slots where owner=2 and version=2")).rows
        .length,
      2,
    );
    await login(0);
    const a = await propose(),
      b = await propose();
    assert.equal(await decide(a), "en attente");
    await login(1);
    assert.deepEqual(await Promise.all([decide(a), decide(a)]), [
      "appliquée",
      "appliquée",
    ]);
    assert.equal(await decide(b), "à recalculer");
    assert.equal((await db.query("select * from sync_jobs")).rows.length, 3);
    await login(2);
    assert.equal((await db.query("select * from slots")).rows.length, 0);
    await assert.rejects(decide(a));
    const direct = () =>
      db.query<{ id: string }>("select submit_direct_batch($1,0) id", [
        batch(1, 2),
      ]);
    await assert.rejects(direct);
    await login(0);
    const applied = (await direct()).rows[0].id;
    assert.equal(
      (await db.query("select * from approvals where proposal=$1", [applied]))
        .rows.length,
      1,
    );
    assert.equal(
      (await db.query("select * from slots where owner=1 and version=3")).rows
        .length,
      2,
    );
    assert.equal(
      (await db.query("select * from sync_jobs where version=3")).rows.length,
      2,
    );
    await assert.rejects(direct);
  } finally {
    await db.close();
  }
});
