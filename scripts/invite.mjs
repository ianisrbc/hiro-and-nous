// Run locally with Node --env-file=.env.local. The SQL file is removed in finally.
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
const quote = (s) => "'" + s.replaceAll("'", "''") + "'";
const rows = [1, 2].map((n) => {
  const email = process.env["PARENT_" + n + "_EMAIL"]?.trim().toLowerCase(),
    name = process.env["PARENT_" + n + "_NAME"]?.trim();
  if (!email || !/^\S+@\S+\.\S+$/.test(email) || !name || name.length > 60)
    throw new Error("Champs d’invitation invalides.");
  return "(" + [n, quote(email), quote(name)].join(",") + ")";
});
const dir = await mkdtemp(join(tmpdir(), "hiro-invite-")),
  file = join(dir, "invite.sql");
try {
  await writeFile(
    file,
    "insert into public.invitations(seat,email,name) values " +
      rows.join(",") +
      " on conflict(seat) do nothing",
    { mode: 0o600 },
  );
  execFileSync(
    "node_modules/.bin/supabase",
    ["db", "query", "--remote=jogrjkvydfbdirdryvks", "--file", file, "--yes"],
    { stdio: "ignore" },
  );
  console.log("Provisionnement exécuté.");
} catch {
  throw new Error(
    "Échec du provisionnement. Vérifiez les champs et la session CLI.",
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
