import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./client.js";

const here = dirname(fileURLToPath(import.meta.url));

function migrationsDir(): string {
  // Em produção o JS compilado fica em dist-server/server/db; o SQL continua em server/db/migrations.
  const candidates = [join(here, "migrations"), join(here, "../../../server/db/migrations")];
  for (const dir of candidates) {
    try {
      readdirSync(dir);
      return dir;
    } catch {
      /* tenta o próximo */
    }
  }
  throw new Error("Pasta de migrations não encontrada");
}

export async function migrate(db: Db, log = false): Promise<string[]> {
  await db.query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set((await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name));
  const dir = migrationsDir();
  const files = readdirSync(dir)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(dir, file), "utf8");
    await db.tx(async (q) => {
      await q.exec(sql);
      await q.query("insert into schema_migrations (name) values ($1)", [file]);
    });
    applied.push(file);
    if (log) console.log(`  migration aplicada: ${file}`);
  }
  return applied;
}
