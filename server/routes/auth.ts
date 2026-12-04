import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../http.js";
import { HttpError, body, conflict, randomToken, sha256, zName } from "../http.js";
import {
  clientIp,
  createSession,
  destroySession,
  hashPassword,
  rateLimit,
  readSession,
  requireUser,
  verifyAgainstDummy,
  verifyPassword,
} from "../auth.js";
import { appUrl, mailerConfigured, sendMail } from "../mailer.js";
import { isOwnerEmail } from "../services/owner.js";

const zEmail = z.string().trim().toLowerCase().email("Informe um e-mail válido.").max(160);
const zPassword = z.string().min(8, "A senha precisa ter pelo menos 8 caracteres.").max(200);

const isDev = () => process.env.NODE_ENV !== "production";

export const authRoutes = new Hono<AppEnv>();

async function me(c: Parameters<typeof readSession>[0], userId: string) {
  const { rows } = await c.var.db.query<{
    id: string;
    name: string;
    role: string;
    kind: string;
    city: string | null;
    onboarding_step: number;
  }>(
    `select e.id, e.name, m.role, e.kind, e.city, e.onboarding_step
       from memberships m join establishments e on e.id = m.establishment_id
      where m.user_id = $1 and m.active
      order by e.name`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    kind: r.kind,
    city: r.city,
    onboardingStep: r.onboarding_step,
  }));
}

authRoutes.get("/me", async (c) => {
  const user = await readSession(c);
  if (!user) return c.json({ user: null, establishments: [] });
  return c.json({
    user: { id: user.id, name: user.name, email: user.email, isOwner: isOwnerEmail(user.email) },
    establishments: await me(c, user.id),
  });
});

authRoutes.post("/signup", async (c) => {
  const input = await body(c, z.object({ name: zName(80), email: zEmail, password: zPassword }));
  rateLimit(`signup:${clientIp(c)}`, 20, 15 * 60_000);
  const exists = await c.var.db.query("select 1 from users where lower(email) = $1", [input.email]);
  if (exists.rows.length) throw conflict("email_taken", "Já existe uma conta com este e-mail. Entre ou recupere a senha.");
  const hash = await hashPassword(input.password);
  const user = await c.var.db.tx(async (q) => {
    const { rows } = await q.query<{ id: string }>(
      "insert into users (email, name, password_hash) values ($1, $2, $3) returning id",
      [input.email, input.name, hash],
    );
    await createSession(c, q, rows[0]!.id);
    return rows[0]!;
  });
  return c.json({ user: { id: user.id, name: input.name, email: input.email }, establishments: [] }, 201);
});

authRoutes.post("/login", async (c) => {
  const input = await body(c, z.object({ email: zEmail, password: z.string().min(1, "Informe a senha.") }));
  rateLimit(`login:${input.email}`, 10, 15 * 60_000);
  rateLimit(`login-ip:${clientIp(c)}`, 60, 15 * 60_000);
  const { rows } = await c.var.db.query<{ id: string; name: string; email: string; password_hash: string }>(
    "select id, name, email, password_hash from users where lower(email) = $1",
    [input.email],
  );
  const user = rows[0];
  const ok = user ? await verifyPassword(input.password, user.password_hash) : await verifyAgainstDummy(input.password);
  if (!user || !ok) throw new HttpError(401, "invalid_credentials", "E-mail ou senha incorretos.");
  await createSession(c, c.var.db, user.id);
  return c.json({ user: { id: user.id, name: user.name, email: user.email }, establishments: await me(c, user.id) });
});

authRoutes.post("/logout", async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

authRoutes.post("/forgot", async (c) => {
  const input = await body(c, z.object({ email: zEmail }));
  rateLimit(`forgot:${input.email}`, 5, 15 * 60_000);
  rateLimit(`forgot-ip:${clientIp(c)}`, 20, 15 * 60_000);
  const { rows } = await c.var.db.query<{ id: string; name: string }>("select id, name from users where lower(email) = $1", [
    input.email,
  ]);
  let devLink: string | undefined;
  if (rows[0]) {
    const token = randomToken(32);
    await c.var.db.query(
      "insert into password_resets (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')",
      [rows[0].id, sha256(token)],
    );
    const link = `${appUrl(new URL(c.req.url).origin)}/redefinir-senha/${token}`;
    await sendMail({
      to: input.email,
      subject: "Redefinir sua senha do Estocaí",
      text: `Olá, ${rows[0].name}.\n\nPara criar uma nova senha, abra o link abaixo (válido por 1 hora):\n${link}\n\nSe você não pediu isso, ignore este e-mail.`,
    });
    if (isDev() && !mailerConfigured()) devLink = link;
  }
  // Mesma resposta exista ou não a conta, para não revelar quem está cadastrado.
  return c.json({ ok: true, devLink, mailer: mailerConfigured() });
});

authRoutes.post("/reset", async (c) => {
  const input = await body(c, z.object({ token: z.string().min(10).max(200), password: zPassword }));
  rateLimit(`reset-ip:${clientIp(c)}`, 20, 15 * 60_000);
  const hash = await hashPassword(input.password);
  const result = await c.var.db.tx(async (q) => {
    const { rows } = await q.query<{ id: string; user_id: string }>(
      `select id, user_id from password_resets
        where token_hash = $1 and used_at is null and expires_at > now() for update`,
      [sha256(input.token)],
    );
    const reset = rows[0];
    if (!reset) throw new HttpError(400, "invalid_token", "Este link expirou ou já foi usado. Peça um novo.");
    // Usa este link e invalida qualquer outro pedido de redefinição em aberto.
    await q.query("update password_resets set used_at = now() where user_id = $1 and used_at is null", [reset.user_id]);
    await q.query("update users set password_hash = $2 where id = $1", [reset.user_id, hash]);
    await q.query("delete from sessions where user_id = $1", [reset.user_id]);
    await createSession(c, q, reset.user_id);
    return reset.user_id;
  });
  return c.json({ ok: true, userId: result });
});

authRoutes.patch("/me", requireUser, async (c) => {
  const input = await body(
    c,
    z.object({ name: zName(80).optional(), currentPassword: z.string().optional(), newPassword: zPassword.optional() }),
  );
  // Confere a senha antes de gravar qualquer coisa, para não salvar metade da alteração.
  let newHash: string | null = null;
  if (input.newPassword) {
    rateLimit(`password:${c.var.user.id}`, 10, 15 * 60_000);
    const { rows } = await c.var.db.query<{ password_hash: string }>("select password_hash from users where id = $1", [
      c.var.user.id,
    ]);
    if (!input.currentPassword || !(await verifyPassword(input.currentPassword, rows[0]!.password_hash))) {
      throw new HttpError(400, "invalid_credentials", "A senha atual não confere.");
    }
    newHash = await hashPassword(input.newPassword);
  }
  await c.var.db.tx(async (q) => {
    if (input.name) await q.query("update users set name = $2 where id = $1", [c.var.user.id, input.name]);
    if (newHash) {
      await q.query("update users set password_hash = $2 where id = $1", [c.var.user.id, newHash]);
      // Senha nova encerra as outras sessões (outros aparelhos); esta continua aberta.
      await q.query("delete from sessions where user_id = $1 and id <> $2", [c.var.user.id, c.var.user.sessionId]);
    }
  });
  return c.json({ ok: true });
});
