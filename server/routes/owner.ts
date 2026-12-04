import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../http.js";
import { assertUuid, body, zOptText } from "../http.js";
import { requireUser } from "../auth.js";
import { ensureOwnerCourtesy, listClients, requireOwner, setCourtesy } from "../services/owner.js";

/** Painel do dono do sistema. Só para os e-mails de OWNER_EMAILS; para qualquer outra conta, 404. */
export const ownerRoutes = new Hono<AppEnv>();
ownerRoutes.use("*", requireUser, requireOwner);

ownerRoutes.get("/clients", async (c) => {
  await ensureOwnerCourtesy(c.var.db);
  return c.json(await listClients(c.var.db));
});

ownerRoutes.post("/clients/:id/courtesy", async (c) => {
  const id = assertUuid(c.req.param("id"), "Conta");
  const input = await body(c, z.object({ on: z.boolean(), note: zOptText(200) }));
  await c.var.db.tx((q) => setCourtesy(q, id, input.on, input.note ?? null));
  return c.json({ ok: true });
});
