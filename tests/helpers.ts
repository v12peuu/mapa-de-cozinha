import { randomUUID } from "node:crypto";
import { createDb, type Db } from "../server/db/client.js";
import { migrate } from "../server/db/migrate.js";
import { createApp } from "../server/app.js";
import { resetRateLimits } from "../server/auth.js";

process.env.NODE_ENV = "test";

export async function setup(url = process.env.TEST_DATABASE_URL) {
  const db: Db = createDb(url ? { url } : {});
  if (url) {
    await db.exec("drop schema public cascade; create schema public;");
  }
  await migrate(db);
  resetRateLimits();
  const app = createApp(db);
  return { db, app };
}

export type App = Awaited<ReturnType<typeof setup>>["app"];

/** Cliente HTTP com cookie de sessão, como um navegador. */
export function client(app: App) {
  let cookie = "";
  async function call<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : (null as T) };
  }
  return {
    get: <T = any>(p: string) => call<T>("GET", p),
    post: <T = any>(p: string, b?: unknown) => call<T>("POST", p, b ?? {}),
    patch: <T = any>(p: string, b?: unknown) => call<T>("PATCH", p, b ?? {}),
    put: <T = any>(p: string, b?: unknown) => call<T>("PUT", p, b ?? {}),
    del: <T = any>(p: string) => call<T>("DELETE", p, {}),
  };
}

export type Client = ReturnType<typeof client>;

export async function signup(app: App, name: string) {
  const c = client(app);
  const email = `${name.toLowerCase().replace(/\W/g, "")}-${randomUUID().slice(0, 6)}@teste.com`;
  const r = await c.post("/api/auth/signup", { name, email, password: "senha-segura-1" });
  if (r.status !== 201) throw new Error(JSON.stringify(r.data));
  return { c, email, userId: r.data.user.id as string };
}

export const rid = () => randomUUID();
