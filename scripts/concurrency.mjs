import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const port = 24000 + Math.floor(Math.random() * 14000);
const password = randomUUID();
const pg = new EmbeddedPostgres({
  initdbFlags: ["--locale=C", "-E", "UTF8"],
  port,
  password,
  databaseDir: await mkdtemp(join(tmpdir(), "hiro-pg-")),
  persistent: false,
  onLog: () => {},
  postgresFlags: [
    "-c",
    "listen_addresses=127.0.0.1",
    "-c",
    "unix_socket_directories=/tmp",
  ],
});
const connect = () =>
  postgres({
    host: "127.0.0.1",
    port,
    database: "postgres",
    username: "postgres",
    password,
    max: 1,
    onnotice: () => {},
  });
await pg.initialise();
await pg.start();
const db = connect(),
  one = connect(),
  two = connect();
try {
  await db.unsafe(
    "create role authenticated;create role anon;create role service_role bypassrls;create role supabase_auth_admin;create schema auth;create table auth.users(id uuid primary key);create table auth.identities(user_id uuid,provider text,identity_data jsonb);create function auth.uid() returns uuid language sql as $$select current_setting('app.uid')::uuid$$;",
  );
  for (const f of (await readdir("supabase/migrations")).sort())
    await db.unsafe(await readFile("supabase/migrations/" + f, "utf8"));
  const a = randomUUID(),
    b = randomUUID();
  await db`insert into auth.users values(${a}),(${b})`;
  await db`insert into members values(1,${a},'A'),(2,${b},'B')`;
  await db`set role authenticated`;
  await db`select set_config('app.uid',${a},false)`;
  const diff = JSON.stringify([
    { day: "2026-11-30", kind: "matin", owner: 2, version: 0 },
  ]);
  const [p] = await db`select propose(${diff}::text::jsonb,0) as id`;
  for (const cx of [one, two]) {
    await cx`set role authenticated`;
    await cx`select set_config('app.uid',${b},false)`;
  }
  const result = await Promise.all(
    [one, two].map((cx) => cx`select decide(${p.id},true) as status`),
  );
  assert(result.every((r) => r[0].status === "appliquée"));
  assert.equal((await db`select version from slots`)[0].version, 1);
  assert.equal((await db`select * from sync_jobs`).length, 1);
  assert.equal((await db`select * from approvals`).length, 2);
  console.log(
    "Deux connexions PostgreSQL concurrentes, une application et un job.",
  );
} finally {
  await Promise.all([db.end(), one.end(), two.end()]);
  await pg.stop();
}
