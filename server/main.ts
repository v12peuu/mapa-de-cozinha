import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createDb } from "./db/client.js";
import { migrate } from "./db/migrate.js";
import { createApp } from "./app.js";
import { seedDemo } from "./db/seed.js";
import { ensureOwnerCourtesy } from "./services/owner.js";

loadEnv();

const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3001);
const dataDir = process.env.PGLITE_DIR ?? resolve(".data/pglite");
const db = createDb({ url: process.env.DATABASE_URL || undefined, dataDir });

const applied = await migrate(db);
if (applied.length) console.log(`Migrations aplicadas: ${applied.join(", ")}`);
// A conta do dono do sistema (OWNER_EMAILS) fica sempre como cortesia.
await ensureOwnerCourtesy(db);

if (process.env.NODE_ENV !== "production" && process.env.SEED_DEMO !== "0") {
  const seeded = await seedDemo(db);
  if (seeded) console.log("Dados de demonstração criados: demo@estocai.app / cozinha123");
}

const app = createApp(db);

const dist = resolve("dist");
if (existsSync(dist)) {
  app.use("/assets/*", serveStatic({ root: "./dist" }));
  app.use("/*", serveStatic({ root: "./dist" }));
  const index = readFileSync(join(dist, "index.html"), "utf8");
  app.get("*", (c) => c.html(index));
}

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
  console.log(`API do Estocaí em http://localhost:${info.port} (banco: ${db.kind})`);
});

function loadEnv() {
  if (!existsSync(".env")) return;
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, key, raw] = m;
    if (process.env[key!] !== undefined) continue;
    process.env[key!] = raw!.replace(/^"(.*)"$/, "$1");
  }
}
