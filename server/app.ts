import { Hono } from "hono";
import { ZodError } from "zod";
import type { AppEnv } from "./http.js";
import { HttpError } from "./http.js";
import type { Db } from "./db/client.js";
import { authRoutes } from "./routes/auth.js";
import { establishmentRoutes, invitationRoutes, tenantRoutes } from "./routes/establishments.js";
import { mapRoutes } from "./routes/map.js";
import { itemRoutes } from "./routes/items.js";
import { qrRoutes, stockRoutes } from "./routes/stock.js";

export function createApp(db: Db) {
  const app = new Hono<AppEnv>();

  app.use("/api/*", async (c, next) => {
    c.set("db", db);
    c.header("Cache-Control", "no-store");
    // Proteção contra CSRF: escritas só com JSON e, se houver Origin, do mesmo host.
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
      const type = c.req.header("content-type") ?? "";
      if (!type.includes("application/json")) {
        throw new HttpError(400, "bad_request", "Envie os dados em JSON.");
      }
      const origin = c.req.header("origin");
      if (origin) {
        const host = c.req.header("x-forwarded-host") ?? c.req.header("host");
        if (host && new URL(origin).host !== host) throw new HttpError(403, "forbidden", "Origem não permitida.");
      }
    }
    await next();
  });

  app.get("/api/health", (c) => c.json({ ok: true, db: db.kind }));
  app.route("/api/auth", authRoutes);
  app.route("/api/invitations", invitationRoutes);
  app.route("/api/qr", qrRoutes);
  app.route("/api/establishments", establishmentRoutes);
  app.route("/api/e/:eid", tenantRoutes);
  app.route("/api/e/:eid", mapRoutes);
  app.route("/api/e/:eid", itemRoutes);
  app.route("/api/e/:eid", stockRoutes);
  app.all("/api/*", (c) => c.json({ error: { code: "not_found", message: "Rota não encontrada." } }, 404));

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
    }
    if (err instanceof ZodError) {
      return c.json({ error: { code: "not_found", message: "Registro não encontrado." } }, 404);
    }
    const pgCode = (err as { code?: string }).code;
    if (pgCode === "23514" && /quantity/.test(String((err as Error).message))) {
      return c.json({ error: { code: "insufficient_stock", message: "O saldo não pode ficar negativo." } }, 409);
    }
    if (pgCode === "23503") {
      return c.json({ error: { code: "invalid_reference", message: "Referência inválida para este estabelecimento." } }, 422);
    }
    console.error(err);
    return c.json({ error: { code: "internal", message: "Algo deu errado do nosso lado. Tente de novo." } }, 500);
  });

  return app;
}
