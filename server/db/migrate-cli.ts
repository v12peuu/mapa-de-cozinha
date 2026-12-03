import { resolve } from "node:path";
import { createDb } from "./client.js";
import { migrate } from "./migrate.js";

const db = createDb({ url: process.env.DATABASE_URL || undefined, dataDir: process.env.PGLITE_DIR ?? resolve(".data/pglite") });
const applied = await migrate(db, true);
console.log(applied.length ? `${applied.length} migration(s) aplicada(s).` : "Banco já está atualizado.");
await db.close();
