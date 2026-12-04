import { scrypt as scryptCb, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { MiddlewareHandler } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { AppEnv, Ctx, SessionUser } from "./http.js";
import { HttpError, randomToken, sha256 } from "./http.js";
import type { Queryable } from "./db/client.js";
import { ROLES, type Role } from "../shared/domain.js";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, keylen: number, opts: object) => Promise<Buffer>;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, saltB64, keyB64] = stored.split("$");
  if (alg !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const key = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, { ...SCRYPT, N: Number(n) });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// Hash fixo usado quando o e-mail não existe, para o login levar o mesmo tempo com ou sem conta.
let dummyHash: Promise<string> | null = null;
export async function verifyAgainstDummy(password: string) {
  dummyHash ??= hashPassword("conta-inexistente-mapa-de-cozinha");
  await verifyPassword(password, await dummyHash);
  return false;
}

/**
 * IP do cliente para limitar tentativas. Só confia em X-Forwarded-For quando TRUST_PROXY=1
 * (atrás de um proxy conhecido); caso contrário, usa o endereço da conexão, que não dá para forjar.
 */
export function clientIp(c: Ctx): string {
  if (process.env.TRUST_PROXY === "1") {
    const fwd = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    if (fwd) return fwd;
  }
  try {
    return getConnInfo(c).remote.address ?? "local";
  } catch {
    return "local";
  }
}

export const SESSION_COOKIE = "mc_session";
const SESSION_DAYS = 30;

export async function createSession(c: Ctx, q: Queryable, userId: string) {
  const token = randomToken(32);
  await q.query(
    `insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '${SESSION_DAYS} days')`,
    [userId, sha256(token)],
  );
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 3600,
  });
}

export async function destroySession(c: Ctx) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.var.db.query("delete from sessions where token_hash = $1", [sha256(token)]);
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export async function readSession(c: Ctx): Promise<SessionUser | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const { rows } = await c.var.db.query<{
    session_id: string;
    id: string;
    email: string;
    name: string;
    stale: boolean;
  }>(
    `select s.id as session_id, u.id, u.email, u.name, s.last_seen_at < now() - interval '1 hour' as stale
       from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [sha256(token)],
  );
  const row = rows[0];
  if (!row) return null;
  if (row.stale) {
    await c.var.db.query("update sessions set last_seen_at = now() where id = $1", [row.session_id]);
  }
  return { id: row.id, email: row.email, name: row.name, sessionId: row.session_id };
}

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await readSession(c);
  if (!user) throw new HttpError(401, "unauthenticated", "Entre na sua conta para continuar.");
  c.set("user", user);
  await next();
};

/** Garante que o usuário é membro ativo do estabelecimento da URL. Base do isolamento entre clientes. */
export const requireTenant: MiddlewareHandler<AppEnv> = async (c, next) => {
  const eid = c.req.param("eid") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(eid)) throw new HttpError(404, "not_found", "Estabelecimento não encontrado.");
  const { rows } = await c.var.db.query<{ role: Role }>(
    "select role from memberships where establishment_id = $1 and user_id = $2 and active",
    [eid, c.var.user.id],
  );
  const role = rows[0]?.role;
  // 404 (e não 403) para não revelar a existência de estabelecimentos de terceiros.
  if (!role || !ROLES.includes(role)) throw new HttpError(404, "not_found", "Estabelecimento não encontrado.");
  c.set("tenant", { establishmentId: eid, role });
  await next();
};

// Limitador simples em memória (por instância) para login e recuperação de senha.
const buckets = new Map<string, { count: number; reset: number }>();
let lastSweep = 0;
export function rateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  // Limpa janelas vencidas de tempos em tempos para o mapa não crescer sem limite.
  if (now - lastSweep > 60_000) {
    lastSweep = now;
    for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k);
  }
  const bucket = buckets.get(key);
  if (!bucket || bucket.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    throw new HttpError(429, "rate_limited", "Muitas tentativas. Aguarde alguns minutos e tente de novo.");
  }
}
export function resetRateLimits() {
  buckets.clear();
}
