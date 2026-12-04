import { Hono } from "hono";
import type { AppEnv } from "../http.js";
import { HttpError } from "../http.js";
import { caktoConfigured, handleCaktoEvent, verifyCakto } from "../services/cakto.js";

export const webhookRoutes = new Hono<AppEnv>();

/** Avisos de pagamento da Cakto. Responde rápido (a Cakto espera no máximo 8 segundos). */
webhookRoutes.post("/cakto", async (c) => {
  if (!caktoConfigured()) throw new HttpError(404, "not_found", "Rota não encontrada.");
  const raw = await c.req.text();
  let body: { secret?: unknown; event?: unknown; data?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "bad_request", "Corpo inválido.");
  }
  const ok = verifyCakto(
    raw,
    { signature: c.req.header("x-cakto-signature"), timestamp: c.req.header("x-cakto-timestamp") },
    body?.secret,
  );
  if (!ok) throw new HttpError(401, "unauthenticated", "Assinatura do aviso inválida.");
  const event = typeof body.event === "string" ? body.event : "";
  // Na versão 2 do webhook, data vem como lista.
  const items = (Array.isArray(body.data) ? body.data : [body.data]).filter((d) => d && typeof d === "object");
  const { secret: _omit, ...payload } = body;
  const outcomes: string[] = [];
  for (const d of items) {
    outcomes.push(await c.var.db.tx((q) => handleCaktoEvent(q, event, d as never, { ...payload, data: d })));
  }
  return c.json({ ok: true, outcomes });
});
