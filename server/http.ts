import type { Context } from "hono";
import { z } from "zod";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Db } from "./db/client.js";
import type { Role } from "../shared/domain.js";

export class HttpError extends Error {
  constructor(
    public status: 400 | 401 | 402 | 403 | 404 | 409 | 422 | 429,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, "bad_request", message, details);
export const notFound = (message = "Não encontrado") => new HttpError(404, "not_found", message);
export const forbidden = (message = "Você não tem permissão para esta ação.") =>
  new HttpError(403, "forbidden", message);
export const conflict = (code: string, message: string, details?: unknown) =>
  new HttpError(409, code, message, details);

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  sessionId: string;
}

export interface Tenant {
  establishmentId: string;
  role: Role;
}

export type AppEnv = {
  Variables: {
    db: Db;
    user: SessionUser;
    tenant: Tenant;
  };
};

export type Ctx = Context<AppEnv>;

export async function body<S extends z.ZodType>(c: Ctx, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw badRequest("Corpo da requisição inválido.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new HttpError(422, "validation", first?.message ?? "Dados inválidos.", parsed.error.issues);
  }
  return parsed.data;
}

export function query<S extends z.ZodType>(c: Ctx, schema: S): z.infer<S> {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) throw new HttpError(422, "validation", parsed.error.issues[0]?.message ?? "Filtro inválido.");
  return parsed.data;
}

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
export const randomToken = (bytes = 24) => randomBytes(bytes).toString("base64url");
export const uuid = () => randomUUID();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function assertUuid(value: string, what = "Registro"): string {
  if (!UUID_RE.test(value)) throw notFound(`${what} não encontrado.`);
  return value;
}

// Esquemas reutilizáveis
export const zId = z.string().uuid("Identificador inválido.");
export const zName = (max = 60) =>
  z
    .string()
    .trim()
    .min(1, "Informe um nome.")
    .max(max, `Use no máximo ${max} caracteres.`);
export const zOptText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
export const zDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.")
  .refine((v) => {
    const d = new Date(`${v}T12:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= "2000-01-01" && v <= "2100-12-31";
  }, "Data inválida.");
export const zQty = z.coerce
  .number({ message: "Quantidade inválida." })
  .finite("Quantidade inválida.")
  .positive("A quantidade precisa ser maior que zero.")
  .max(1_000_000, "Quantidade alta demais.");
