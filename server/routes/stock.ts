import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../http.js";
import { HttpError, body, notFound, query, zId } from "../http.js";
import { requireUser } from "../auth.js";
import { MOVEMENT_TYPES } from "../../shared/domain.js";
import { movementInput, registerMovement } from "../services/stock.js";
import { countInput, countSheet, resolveInput, resolveDivergence, submitCount } from "../services/counts.js";
import { alerts, listMovements, locationStats, stockLines } from "../services/insights.js";

export const stockRoutes = new Hono<AppEnv>();
// Sessão e vínculo são checados uma vez em app.ts (rotas montadas sob /api/e/:eid).

const ctxOf = (c: { var: AppEnv["Variables"] }) => ({
  establishmentId: c.var.tenant.establishmentId,
  userId: c.var.user.id,
  role: c.var.tenant.role,
});

stockRoutes.post("/movements", async (c) => {
  const input = await body(c, movementInput);
  const result = await registerMovement(c.var.db, ctxOf(c), input);
  return c.json(result, result.replayed ? 200 : 201);
});

stockRoutes.get("/movements", async (c) => {
  const f = query(
    c,
    z.object({
      type: z.enum(MOVEMENT_TYPES).optional(),
      itemId: zId.optional(),
      lotId: zId.optional(),
      locationId: zId.optional(),
      userId: zId.optional(),
      since: z.string().datetime({ offset: true }).optional(),
      until: z.string().datetime({ offset: true }).optional(),
      before: z.string().datetime({ offset: true }).optional(),
      limit: z.coerce.number().int().min(1).max(1000).optional(),
    }),
  );
  return c.json(await listMovements(c.var.db, c.var.tenant.establishmentId, f));
});

stockRoutes.get("/stock", async (c) => {
  return c.json(await stockLines(c.var.db, c.var.tenant.establishmentId));
});

stockRoutes.get("/lots/:id", async (c) => {
  const id = zId.parse(c.req.param("id"));
  const est = c.var.tenant.establishmentId;
  const { rows } = await c.var.db.query<Record<string, unknown>>(
    `with est as (select (now() at time zone timezone)::date as today, expiry_warning_days as warn from establishments where id = $1)
     select l.*, i.name as item_name, i.base_unit, i.category, p.code as parent_code, u.name as created_by_name,
            (l.expires_at - est.today) as days_left,
            case when l.expires_at is null then 'none' when l.expires_at < est.today then 'expired'
                 when l.expires_at <= est.today + est.warn then 'soon' else 'ok' end as status
       from lots l join items i on i.id = l.item_id left join lots p on p.id = l.parent_lot_id
       left join users u on u.id = l.created_by cross join est
      where l.establishment_id = $1 and l.id = $2`,
    [est, id],
  );
  const lot = rows[0];
  if (!lot) throw notFound("Lote não encontrado.");
  const [balances, movements, children] = await Promise.all([
    c.var.db.query<Record<string, unknown>>(
      `select b.location_id, b.quantity, loc.name, loc.code, par.name as parent_name, coalesce(par.id, loc.id) as equipment_id,
              coalesce(par.type, loc.type) as equipment_type
         from lot_balances b join locations loc on loc.id = b.location_id left join locations par on par.id = loc.parent_id
        where b.lot_id = $1 and b.quantity > 0 order by loc.name`,
      [id],
    ),
    listMovements(c.var.db, est, { lotId: id, limit: 100 }),
    c.var.db.query<{ id: string; code: string }>("select id, code from lots where parent_lot_id = $1 order by code", [id]),
  ]);
  return c.json({
    lot: {
      id: lot.id,
      code: lot.code,
      qrToken: lot.qr_token,
      itemId: lot.item_id,
      itemName: lot.item_name,
      category: lot.category,
      baseUnit: lot.base_unit,
      receivedQty: Number(lot.received_qty),
      receivedUnit: lot.received_unit,
      receivedQtyBase: Number(lot.received_qty_base),
      receivedAt: lot.received_at,
      expiresAt: lot.expires_at ?? null,
      openedAt: lot.opened_at ? new Date(lot.opened_at as string).toISOString() : null,
      supplier: lot.supplier ?? null,
      supplierLot: lot.supplier_lot ?? null,
      notes: lot.notes ?? null,
      parentLotId: lot.parent_lot_id ?? null,
      parentCode: lot.parent_code ?? null,
      createdBy: lot.created_by_name ?? null,
      createdAt: new Date(lot.created_at as string).toISOString(),
      status: lot.status,
      daysLeft: lot.days_left == null ? null : Number(lot.days_left),
    },
    balances: balances.rows.map((b) => ({
      locationId: b.location_id,
      quantity: Number(b.quantity),
      locationName: b.parent_name ? `${b.parent_name} › ${b.name}` : b.name,
      code: b.code,
      equipmentId: b.equipment_id,
      equipmentType: b.equipment_type,
    })),
    children: children.rows,
    movements,
  });
});

// ----- contagem

stockRoutes.get("/counts/sheet", async (c) => {
  const f = query(c, z.object({ areaId: zId.optional(), locationId: zId.optional() }));
  if (!f.areaId && !f.locationId) throw new HttpError(422, "validation", "Escolha uma área ou um equipamento.");
  return c.json(await countSheet(c.var.db, c.var.tenant.establishmentId, f));
});

stockRoutes.post("/counts", async (c) => {
  const input = await body(c, countInput);
  return c.json(await submitCount(c.var.db, ctxOf(c), input), 201);
});

stockRoutes.get("/counts", async (c) => {
  const { rows } = await c.var.db.query<Record<string, unknown>>(
    `select cs.id, cs.created_at, u.name as user_name, a.name as area_name, l.name as location_name,
            count(ce.id) as lines,
            count(ce.id) filter (where ce.status = 'match') as matches,
            count(ce.id) filter (where ce.status = 'applied') as applied,
            count(ce.id) filter (where ce.status = 'pending') as pending,
            count(ce.id) filter (where ce.status = 'dismissed') as dismissed
       from count_sessions cs join users u on u.id = cs.created_by
       left join areas a on a.id = cs.area_id left join locations l on l.id = cs.location_id
       left join count_entries ce on ce.count_session_id = cs.id
      where cs.establishment_id = $1
      group by cs.id, u.name, a.name, l.name
      order by cs.created_at desc limit 20`,
    [c.var.tenant.establishmentId],
  );
  return c.json(
    rows.map((r) => ({
      id: r.id,
      createdAt: new Date(r.created_at as string).toISOString(),
      userName: r.user_name,
      scope: (r.location_name ?? r.area_name ?? "Contagem") as string,
      lines: Number(r.lines),
      matches: Number(r.matches),
      applied: Number(r.applied),
      pending: Number(r.pending),
      dismissed: Number(r.dismissed),
    })),
  );
});

stockRoutes.post("/divergences/:id/resolve", async (c) => {
  const input = await body(c, resolveInput);
  return c.json(await resolveDivergence(c.var.db, ctxOf(c), zId.parse(c.req.param("id")), input));
});

// ----- alertas, painel e busca

stockRoutes.get("/alerts", async (c) => {
  return c.json(await alerts(c.var.db, c.var.tenant.establishmentId));
});

stockRoutes.get("/dashboard", async (c) => {
  const est = c.var.tenant.establishmentId;
  const [a, stats, recent, totals] = await Promise.all([
    alerts(c.var.db, est),
    locationStats(c.var.db, est),
    listMovements(c.var.db, est, { limit: 12 }),
    c.var.db.query<Record<string, unknown>>(
      `select (select count(*) from items where establishment_id = $1 and archived_at is null) as items,
              (select count(*) from locations where establishment_id = $1 and parent_id is null and archived_at is null) as equipment,
              (select count(distinct lot_id) from lot_balances where establishment_id = $1 and quantity > 0) as lots,
              (select count(*) from movements where establishment_id = $1 and created_at > now() - interval '24 hours') as movements_24h`,
      [est],
    ),
  ]);
  const t = totals.rows[0]!;
  return c.json({
    alerts: a,
    locationStats: stats,
    recent,
    totals: {
      items: Number(t.items),
      equipment: Number(t.equipment),
      lots: Number(t.lots),
      movements24h: Number(t.movements_24h),
    },
  });
});

stockRoutes.get("/search", async (c) => {
  const { q } = query(c, z.object({ q: z.string().trim().max(80).default("") }));
  const est = c.var.tenant.establishmentId;
  if (!q) return c.json({ locations: [], items: [], lots: [] });
  const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const [locations, items, lots] = await Promise.all([
    c.var.db.query<Record<string, unknown>>(
      `select l.id, l.name, l.code, l.type, p.name as parent_name from locations l left join locations p on p.id = l.parent_id
        where l.establishment_id = $1 and l.archived_at is null and (l.name ilike $2 or l.code ilike $2 or l.qr_token = $3)
        order by l.name limit 8`,
      [est, like, q],
    ),
    c.var.db.query<Record<string, unknown>>(
      `select id, name, category, base_unit from items
        where establishment_id = $1 and archived_at is null and (name ilike $2 or category ilike $2) order by name limit 8`,
      [est, like],
    ),
    c.var.db.query<Record<string, unknown>>(
      `select l.id, l.code, i.name as item_name, l.expires_at from lots l join items i on i.id = l.item_id
        where l.establishment_id = $1 and (l.code ilike $2 or l.supplier_lot ilike $2 or l.qr_token = $3)
        order by l.created_at desc limit 8`,
      [est, like, q],
    ),
  ]);
  return c.json({
    locations: locations.rows.map((r) => ({ id: r.id, name: r.name, code: r.code, type: r.type, parentName: r.parent_name })),
    items: items.rows.map((r) => ({ id: r.id, name: r.name, category: r.category, baseUnit: r.base_unit })),
    lots: lots.rows.map((r) => ({ id: r.id, code: r.code, itemName: r.item_name, expiresAt: r.expires_at })),
  });
});

// ----- resolução de QR Code (fora do prefixo do estabelecimento)

export const qrRoutes = new Hono<AppEnv>();
qrRoutes.use("*", requireUser);

/**
 * O QR só carrega um token aleatório. Ele só é traduzido para um local ou lote se quem escaneou
 * for membro ativo do estabelecimento dono do código; para qualquer outra pessoa, "não encontrado".
 */
qrRoutes.get("/:token", async (c) => {
  const token = c.req.param("token");
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) throw notFound("Código não reconhecido.");
  const { rows } = await c.var.db.query<{ kind: string; id: string; establishment_id: string }>(
    `select 'location' as kind, l.id, l.establishment_id from locations l
       join memberships m on m.establishment_id = l.establishment_id and m.user_id = $2 and m.active
      where l.qr_token = $1 and l.archived_at is null
     union all
     select 'lot' as kind, l.id, l.establishment_id from lots l
       join memberships m on m.establishment_id = l.establishment_id and m.user_id = $2 and m.active
      where l.qr_token = $1`,
    [token, c.var.user.id],
  );
  const hit = rows[0];
  if (!hit) throw notFound("Código não reconhecido ou de outro estabelecimento.");
  return c.json({ kind: hit.kind, id: hit.id, establishmentId: hit.establishment_id });
});
