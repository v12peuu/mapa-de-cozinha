import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { ZodError } from "zod";
import type { AppEnv } from "./http.js";
import { HttpError } from "./http.js";
import type { Db } from "./db/client.js";
import { authRoutes } from "./routes/auth.js";
import { establishmentRoutes, invitationRoutes, tenantRoutes } from "./routes/establishments.js";
import { mapRoutes } from "./routes/map.js";
import { itemRoutes } from "./routes/items.js";
import { qrRoutes, stockRoutes } from "./routes/stock.js";
import { requireTenant, requireUser } from "./auth.js";
import { accountSummary, requireWritableTenant } from "./services/billing.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { ownerRoutes } from "./routes/owner.js";

const isProd = () => process.env.NODE_ENV === "production";

export function createApp(db: Db) {
  const app = new Hono<AppEnv>();

  // Cabeçalhos de segurança em tudo (API e páginas). A CSP só vale em produção: o Vite injeta scripts inline em dev.
  app.use(
    "*",
    secureHeaders({
      xFrameOptions: "DENY",
      referrerPolicy: "strict-origin-when-cross-origin",
      strictTransportSecurity: isProd() ? "max-age=31536000; includeSubDomains" : false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: "same-origin",
      permissionsPolicy: { camera: ["self"], microphone: [], geolocation: [] },
      contentSecurityPolicy: isProd()
        ? {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "blob:"],
            fontSrc: ["'self'", "data:"], // o Vite embute fontes pequenas como data:
            connectSrc: ["'self'"],
            workerSrc: ["'self'", "blob:"],
            mediaSrc: ["'self'", "blob:"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'none'"],
          }
        : undefined,
    }),
  );

  app.use(
    "/api/*",
    bodyLimit({
      maxSize: 512 * 1024,
      onError: () => {
        throw new HttpError(422, "too_large", "Dados grandes demais para um único envio.");
      },
    }),
  );

  app.use("/api/*", async (c, next) => {
    c.set("db", db);
    c.header("Cache-Control", "no-store");
    // Proteção contra CSRF: escritas só com JSON e, se houver Origin, do mesmo host.
    // Webhooks vêm de servidores de pagamento (sem navegador) e têm verificação própria.
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && !c.req.path.startsWith("/api/webhooks/")) {
      const type = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (type !== "application/json") {
        throw new HttpError(400, "bad_request", "Envie os dados em JSON.");
      }
      const origin = c.req.header("origin");
      if (origin) {
        const host = c.req.header("x-forwarded-host") ?? c.req.header("host");
        let originHost: string | null = null;
        try {
          originHost = new URL(origin).host;
        } catch {
          originHost = null;
        }
        if (!host || originHost !== host) throw new HttpError(403, "forbidden", "Origem não permitida.");
      }
    }
    await next();
  });

  app.get("/api/health", (c) => c.json({ ok: true, db: db.kind }));
  app.route("/api/auth", authRoutes);
  app.route("/api/webhooks", webhookRoutes);
  app.route("/api/invitations", invitationRoutes);
  app.route("/api/qr", qrRoutes);
  app.route("/api/establishments", establishmentRoutes);
  // Painel do dono do sistema (OWNER_EMAILS). Clientes comuns recebem 404.
  app.route("/api/owner", ownerRoutes);
  // Plano da conta logada (como dona dos estabelecimentos que criou).
  app.get("/api/billing", requireUser, async (c) => c.json(await accountSummary(c.var.db, c.var.user.id)));
  // Uma única checagem de sessão e de vínculo para todas as rotas do estabelecimento.
  const tenant = new Hono<AppEnv>();
  tenant.use("*", requireUser, requireTenant, requireWritableTenant);
  tenant.route("/", tenantRoutes);
  tenant.route("/", mapRoutes);
  tenant.route("/", itemRoutes);
  tenant.route("/", stockRoutes);
  app.route("/api/e/:eid", tenant);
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
