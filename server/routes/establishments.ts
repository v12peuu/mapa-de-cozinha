import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Ctx } from "../http.js";
import { HttpError, body, conflict, forbidden, notFound, randomToken, sha256, zId, zName } from "../http.js";
import { requireUser } from "../auth.js";
import { assertCanCreateEstablishment, establishmentBilling } from "../services/billing.js";
import { appUrl, mailerConfigured, sendMail } from "../mailer.js";
import { AREA_COLORS, ESTABLISHMENT_KINDS, ROLES, ROLE_LABEL, can, type Permission } from "../../shared/domain.js";

export function requirePermission(c: Ctx, permission: Permission, message?: string) {
  if (!can(c.var.tenant.role, permission)) throw forbidden(message);
}

// --------------------------------------------------------------- criação (fora do tenant)

export const establishmentRoutes = new Hono<AppEnv>();
establishmentRoutes.use("*", requireUser);

establishmentRoutes.post("/", async (c) => {
  const input = await body(
    c,
    z.object({
      name: zName(80).refine((v) => v.length >= 2, "Use pelo menos 2 caracteres."),
      kind: z.string().trim().max(40).default("Restaurante"),
      city: z.string().trim().max(80).optional().nullable(),
    }),
  );
  const est = await c.var.db.tx(async (q) => {
    await assertCanCreateEstablishment(q, c.var.user.id);
    const { rows } = await q.query<{ id: string }>(
      "insert into establishments (name, kind, city, created_by) values ($1, $2, $3, $4) returning id",
      [input.name, input.kind || ESTABLISHMENT_KINDS[0], input.city || null, c.var.user.id],
    );
    await q.query("insert into memberships (establishment_id, user_id, role) values ($1, $2, 'admin')", [
      rows[0]!.id,
      c.var.user.id,
    ]);
    return rows[0]!;
  });
  return c.json({ id: est.id }, 201);
});

// --------------------------------------------------------------- convites (link público + aceite)

export const invitationRoutes = new Hono<AppEnv>();

async function findInvitation(c: Ctx, token: string) {
  const { rows } = await c.var.db.query<{
    id: string;
    email: string;
    role: string;
    establishment_id: string;
    establishment_name: string;
    invited_by_name: string;
    expired: boolean;
    accepted_at: string | null;
    revoked_at: string | null;
  }>(
    `select i.id, i.email, i.role, i.establishment_id, e.name as establishment_name, u.name as invited_by_name,
            i.expires_at < now() as expired, i.accepted_at, i.revoked_at
       from invitations i join establishments e on e.id = i.establishment_id join users u on u.id = i.invited_by
      where i.token_hash = $1`,
    [sha256(token)],
  );
  return rows[0];
}

invitationRoutes.get("/:token", async (c) => {
  const inv = await findInvitation(c, c.req.param("token"));
  if (!inv || inv.revoked_at) throw notFound("Convite não encontrado ou cancelado.");
  return c.json({
    email: inv.email,
    role: inv.role,
    establishmentName: inv.establishment_name,
    invitedBy: inv.invited_by_name,
    expired: inv.expired,
    accepted: Boolean(inv.accepted_at),
  });
});

invitationRoutes.post("/:token/accept", requireUser, async (c) => {
  const inv = await findInvitation(c, c.req.param("token"));
  if (!inv || inv.revoked_at) throw notFound("Convite não encontrado ou cancelado.");
  if (inv.accepted_at) throw conflict("already_accepted", "Este convite já foi usado.");
  if (inv.expired) throw new HttpError(400, "expired", "Este convite expirou. Peça um novo ao administrador.");
  if (inv.email.toLowerCase() !== c.var.user.email.toLowerCase()) {
    throw forbidden(`Este convite foi enviado para ${inv.email}. Entre com esse e-mail para aceitá-lo.`);
  }
  await c.var.db.tx(async (q) => {
    // Marca o convite primeiro: dois aceites simultâneos não usam o mesmo link.
    const claimed = await q.query(
      "update invitations set accepted_at = now(), accepted_by = $2 where id = $1 and accepted_at is null and revoked_at is null returning id",
      [inv.id, c.var.user.id],
    );
    if (!claimed.rows.length) throw conflict("already_accepted", "Este convite já foi usado.");
    await q.query(
      `insert into memberships (establishment_id, user_id, role) values ($1, $2, $3)
       on conflict (establishment_id, user_id) do update set role = excluded.role, active = true`,
      [inv.establishment_id, c.var.user.id, inv.role],
    );
  });
  return c.json({ establishmentId: inv.establishment_id });
});

// --------------------------------------------------------------- dentro do estabelecimento

export const tenantRoutes = new Hono<AppEnv>();
// Sessão e vínculo são checados uma vez em app.ts (rotas montadas sob /api/e/:eid).

tenantRoutes.get("/", async (c) => {
  const { rows } = await c.var.db.query<Record<string, unknown>>(
    `select id, name, kind, city, timezone, expiry_warning_days, map_cols, map_rows, onboarding_step,
            (now() at time zone timezone)::date::text as today
       from establishments where id = $1`,
    [c.var.tenant.establishmentId],
  );
  const e = rows[0]!;
  return c.json({
    id: e.id,
    name: e.name,
    kind: e.kind,
    city: e.city,
    timezone: e.timezone,
    expiryWarningDays: e.expiry_warning_days,
    mapCols: e.map_cols,
    mapRows: e.map_rows,
    onboardingStep: e.onboarding_step,
    today: e.today,
    role: c.var.tenant.role,
    billing: await establishmentBilling(c.var.db, c.var.tenant.establishmentId, c.var.user.id),
  });
});

tenantRoutes.patch("/", async (c) => {
  const input = await body(
    c,
    z.object({
      name: zName(80).optional(),
      kind: z.string().trim().max(40).optional(),
      city: z.string().trim().max(80).nullable().optional(),
      expiryWarningDays: z.number().int().min(0).max(60).optional(),
      mapCols: z.number().int().min(6).max(40).optional(),
      mapRows: z.number().int().min(4).max(40).optional(),
      onboardingStep: z.number().int().min(1).max(7).optional(),
    }),
  );
  requirePermission(c, "settings.manage", "Só administradores alteram as configurações do estabelecimento.");
  const est = c.var.tenant.establishmentId;
  if (input.mapCols || input.mapRows) {
    // Não deixa o mapa encolher por cima de equipamentos já posicionados.
    const { rows } = await c.var.db.query<{ max_x: number | null; max_z: number | null }>(
      `select max(pos_x + case when rot % 2 = 0 then size_w else size_d end) as max_x,
              max(pos_z + case when rot % 2 = 0 then size_d else size_w end) as max_z
         from locations where establishment_id = $1 and parent_id is null and archived_at is null`,
      [est],
    );
    const { max_x, max_z } = rows[0] ?? {};
    if ((input.mapCols && max_x && input.mapCols < max_x) || (input.mapRows && max_z && input.mapRows < max_z)) {
      throw conflict("map_too_small", "Há equipamentos fora desse tamanho. Mova-os antes de diminuir o mapa.");
    }
  }
  const map: Record<string, string> = {
    name: "name",
    kind: "kind",
    city: "city",
    expiryWarningDays: "expiry_warning_days",
    mapCols: "map_cols",
    mapRows: "map_rows",
    onboardingStep: "onboarding_step",
  };
  const sets: string[] = [];
  const params: unknown[] = [est];
  for (const [k, col] of Object.entries(map)) {
    const v = (input as Record<string, unknown>)[k];
    if (v !== undefined) {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    }
  }
  if (sets.length) await c.var.db.query(`update establishments set ${sets.join(", ")} where id = $1`, params);
  return c.json({ ok: true });
});

// ----- áreas

tenantRoutes.get("/areas", async (c) => {
  const { rows } = await c.var.db.query(
    `select a.id, a.name, a.color, a.sort,
            (select count(*) from locations l where l.area_id = a.id and l.parent_id is null and l.archived_at is null) as equipment_count
       from areas a where a.establishment_id = $1 and a.archived_at is null order by a.sort, a.name`,
    [c.var.tenant.establishmentId],
  );
  return c.json(rows.map((r) => ({ ...r, equipmentCount: Number((r as { equipment_count: number }).equipment_count) })));
});

const areaInput = z.object({ name: zName(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() });

tenantRoutes.post("/areas", async (c) => {
  requirePermission(c, "map.manage", "Só administradores configuram as áreas.");
  const input = await body(c, areaInput);
  const est = c.var.tenant.establishmentId;
  const { rows: countRows } = await c.var.db.query<{ n: number }>(
    "select count(*) as n from areas where establishment_id = $1",
    [est],
  );
  const n = Number(countRows[0]?.n ?? 0);
  const { rows } = await c.var.db.query<{ id: string }>(
    "insert into areas (establishment_id, name, color, sort) values ($1, $2, $3, $4) returning id",
    [est, input.name, input.color ?? AREA_COLORS[n % AREA_COLORS.length], n],
  );
  return c.json({ id: rows[0]!.id }, 201);
});

tenantRoutes.patch("/areas/:id", async (c) => {
  requirePermission(c, "map.manage", "Só administradores configuram as áreas.");
  const input = await body(c, areaInput.partial());
  const id = c.req.param("id");
  const { rows } = await c.var.db.query(
    `update areas set name = coalesce($3, name), color = coalesce($4, color)
      where establishment_id = $1 and id = $2::uuid and archived_at is null returning id`,
    [c.var.tenant.establishmentId, zId.parse(id), input.name ?? null, input.color ?? null],
  );
  if (!rows.length) throw notFound("Área não encontrada.");
  return c.json({ ok: true });
});

tenantRoutes.delete("/areas/:id", async (c) => {
  requirePermission(c, "map.manage", "Só administradores configuram as áreas.");
  const id = zId.parse(c.req.param("id"));
  await c.var.db.tx(async (q) => {
    await q.query("update locations set area_id = null where establishment_id = $1 and area_id = $2", [
      c.var.tenant.establishmentId,
      id,
    ]);
    await q.query("update areas set archived_at = now() where establishment_id = $1 and id = $2", [
      c.var.tenant.establishmentId,
      id,
    ]);
  });
  return c.json({ ok: true });
});

// ----- equipe

tenantRoutes.get("/members", async (c) => {
  const est = c.var.tenant.establishmentId;
  const members = await c.var.db.query<Record<string, unknown>>(
    `select u.id, u.name, u.email, m.role, m.active, m.created_at,
            (select max(created_at) from movements mv where mv.user_id = u.id and mv.establishment_id = $1) as last_movement_at
       from memberships m join users u on u.id = m.user_id
      where m.establishment_id = $1 order by m.active desc, u.name`,
    [est],
  );
  const canManage = can(c.var.tenant.role, "members.manage");
  const invites = canManage
    ? await c.var.db.query<Record<string, unknown>>(
        `select i.id, i.email, i.role, i.created_at, i.expires_at, i.expires_at < now() as expired, u.name as invited_by
           from invitations i join users u on u.id = i.invited_by
          where i.establishment_id = $1 and i.accepted_at is null and i.revoked_at is null
          order by i.created_at desc`,
        [est],
      )
    : { rows: [] };
  return c.json({
    members: members.rows.map((m) => ({
      id: m.id,
      name: m.name,
      email: canManage || m.id === c.var.user.id ? m.email : null,
      role: m.role,
      active: m.active,
      createdAt: m.created_at,
      lastMovementAt: m.last_movement_at,
    })),
    invitations: invites.rows.map((i) => ({
      id: i.id,
      email: i.email,
      role: i.role,
      createdAt: i.created_at,
      expiresAt: i.expires_at,
      expired: i.expired,
      invitedBy: i.invited_by,
    })),
  });
});

tenantRoutes.patch("/members/:userId", async (c) => {
  requirePermission(c, "members.manage", "Só administradores alteram acessos.");
  const input = await body(c, z.object({ role: z.enum(ROLES).optional(), active: z.boolean().optional() }));
  const userId = zId.parse(c.req.param("userId"));
  const est = c.var.tenant.establishmentId;
  await c.var.db.tx(async (q) => {
    const { rows } = await q.query<{ role: string; active: boolean }>(
      "select role, active from memberships where establishment_id = $1 and user_id = $2 for update",
      [est, userId],
    );
    if (!rows[0]) throw notFound("Pessoa não encontrada nesta equipe.");
    const nextRole = input.role ?? rows[0].role;
    const nextActive = input.active ?? rows[0].active;
    if (rows[0].role === "admin" && (nextRole !== "admin" || !nextActive)) {
      const admins = await q.query<{ n: number }>(
        "select count(*) as n from memberships where establishment_id = $1 and role = 'admin' and active",
        [est],
      );
      if (Number(admins.rows[0]?.n) <= 1) {
        throw conflict("last_admin", "O estabelecimento precisa de pelo menos um administrador ativo.");
      }
    }
    await q.query("update memberships set role = $3, active = $4 where establishment_id = $1 and user_id = $2", [
      est,
      userId,
      nextRole,
      nextActive,
    ]);
  });
  return c.json({ ok: true });
});

tenantRoutes.post("/invitations", async (c) => {
  requirePermission(c, "members.manage", "Só administradores convidam pessoas.");
  const input = await body(
    c,
    z.object({ email: z.string().trim().toLowerCase().email("Informe um e-mail válido."), role: z.enum(ROLES) }),
  );
  const est = c.var.tenant.establishmentId;
  const already = await c.var.db.query(
    `select 1 from memberships m join users u on u.id = m.user_id
      where m.establishment_id = $1 and lower(u.email) = $2 and m.active`,
    [est, input.email],
  );
  if (already.rows.length) throw conflict("already_member", "Esta pessoa já faz parte da equipe.");
  const token = randomToken(24);
  await c.var.db.tx(async (q) => {
    await q.query(
      "update invitations set revoked_at = now() where establishment_id = $1 and lower(email) = $2 and accepted_at is null and revoked_at is null",
      [est, input.email],
    );
    await q.query(
      `insert into invitations (establishment_id, email, role, token_hash, invited_by, expires_at)
       values ($1, $2, $3, $4, $5, now() + interval '7 days')`,
      [est, input.email, input.role, sha256(token), c.var.user.id],
    );
  });
  const { rows } = await c.var.db.query<{ name: string }>("select name from establishments where id = $1", [est]);
  const link = `${appUrl(new URL(c.req.url).origin)}/convite/${token}`;
  const sent = await sendMail({
    to: input.email,
    subject: `${c.var.user.name} convidou você para ${rows[0]!.name} no Estocaí`,
    text: `Você foi convidado como ${ROLE_LABEL[input.role]} em ${rows[0]!.name}.\n\nAceite o convite (válido por 7 dias):\n${link}`,
  });
  // O link volta para o administrador poder compartilhar por WhatsApp quando não houver e-mail configurado.
  return c.json({ link, emailSent: sent, mailer: mailerConfigured() }, 201);
});

tenantRoutes.delete("/invitations/:id", async (c) => {
  requirePermission(c, "members.manage", "Só administradores cancelam convites.");
  await c.var.db.query("update invitations set revoked_at = now() where establishment_id = $1 and id = $2", [
    c.var.tenant.establishmentId,
    zId.parse(c.req.param("id")),
  ]);
  return c.json({ ok: true });
});
