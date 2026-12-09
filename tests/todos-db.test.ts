import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
test("todo commune : accès du foyer, auteur, cochage et notification", async () => {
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
      "insert into members values(1,$1,'Camille'),(2,$2,'Sacha')",
      ids.slice(0, 2),
    );
    await db.exec("set role authenticated");
    const login = (i: number) =>
      db.query("select set_config('app.uid',$1,false)", [ids[i]]);
    const rows = async () =>
      (await db.query<Record<string, unknown>>("select * from todos")).rows;
    // Un compte hors foyer ne lit ni n'écrit rien.
    await login(2);
    await assert.rejects(db.exec("insert into todos(title) values('Intrus')"));
    // Création : l'auteur est imposé par la base.
    await login(0);
    await assert.rejects(
      db.exec("insert into todos(title,created_by) values('Usurpé',2)"),
    );
    const { rows: created } = await db.query<{
      id: string;
      created_by: number;
    }>(
      "insert into todos(title,assignee,tags,due) values('  Laver le doudou ',2,'{crèche}','2026-12-09') returning id,created_by,title",
    );
    assert.equal(created[0].created_by, 1);
    const id = created[0].id;
    assert.equal((await rows())[0].title, "Laver le doudou");
    // Tags invalides refusés.
    await assert.rejects(
      db.exec("insert into todos(title,tags) values('x','{Crèche}')"),
    );
    await assert.rejects(
      db.exec("insert into todos(title,tags) values('x','{a,a}')"),
    );
    await assert.rejects(db.exec("insert into todos(title) values('   ')"));
    // Notification quand on confie une tâche à l'autre parent : seul Sacha la voit.
    assert.equal((await db.query("select from notifications")).rows.length, 0);
    await login(1);
    const notes = (
      await db.query<{ body: string }>("select body from notifications")
    ).rows.map((n) => n.body);
    assert.deepEqual(notes, ["Camille a confié « Laver le doudou » à Sacha."]);
    // L'autre parent coche : done_by suit l'identité, pas la requête.
    await login(1);
    await db.query("update todos set done_at='2000-01-01' where id=$1", [id]);
    let t = (await rows())[0];
    assert.equal(t.done_by, 2);
    assert((t.done_at as Date).getFullYear() > 2000);
    await assert.rejects(
      db.query("update todos set done_by=1 where id=$1", [id]),
    );
    await assert.rejects(
      db.query("update todos set created_by=2 where id=$1", [id]),
    );
    // Rouvrir efface la personne qui avait coché.
    await db.query("update todos set done_at=null where id=$1", [id]);
    t = (await rows())[0];
    assert.equal(t.done_by, null);
    // Hors foyer : rien de visible, rien de supprimable.
    await login(2);
    assert.equal((await rows()).length, 0);
    await db.query("delete from todos");
    await login(0);
    assert.equal((await rows()).length, 1);
    await db.query("delete from todos where id=$1", [id]);
    assert.equal((await rows()).length, 0);
  } finally {
    await db.close();
  }
});
