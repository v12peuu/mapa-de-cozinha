import { resolve } from "node:path";
import { createDb } from "./client.js";
import { migrate } from "./migrate.js";
import { DEMO_EMAIL, DEMO_PASSWORD, seedDemo } from "./seed.js";

const db = createDb({ url: process.env.DATABASE_URL || undefined, dataDir: process.env.PGLITE_DIR ?? resolve(".data/pglite") });
await migrate(db);
const done = await seedDemo(db);
console.log(done ? `Demonstração criada. Entre com ${DEMO_EMAIL} / ${DEMO_PASSWORD}` : "O banco já tem usuários; nada foi criado.");
await db.close();
