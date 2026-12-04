import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../http.js";
import { HttpError, body, conflict, notFound, randomToken, zId, zName } from "../http.js";
import type { Queryable } from "../db/client.js";
import { requirePermission } from "./establishments.js";
import { COMPARTMENT_PREFIX, EQUIPMENT, EQUIPMENT_TYPES, type EquipmentType } from "../../shared/domain.js";
import { listMovements, locationStats, stockLines } from "../services/insights.js";

export const mapRoutes = new Hono<AppEnv>();
// Sessão e vínculo são checados uma vez em app.ts (rotas montadas sob /api/e/:eid).

interface Rect {
  id?: string;
  x: number;
  z: number;
  w: number;
  d: number;
}

export function footprint(posX: number, posZ: number, sizeW: number, sizeD: number, rot: number): Rect {
  const odd = rot % 2 === 1;
  return { x: posX, z: posZ, w: odd ? sizeD : sizeW, d: odd ? sizeW : sizeD };
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.z < b.z + b.d && b.z < a.z + a.d;

async function mapBounds(q: Queryable, est: string) {
  const { rows } = await q.query<{ map_cols: number; map_rows: number }>(
    "select map_cols, map_rows from establishments where id = $1",
    [est],
  );
  return { cols: rows[0]!.map_cols, rows: rows[0]!.map_rows };
}

async function placedRects(q: Queryable, est: string, exclude: string[] = []): Promise<Rect[]> {
  const { rows } = await q.query<{ id: string; pos_x: number; pos_z: number; size_w: number; size_d: number; rot: number }>(
    `select id, pos_x, pos_z, size_w, size_d, rot from locations
      where establishment_id = $1 and parent_id is null and archived_at is null`,
    [est],
  );
  return rows
    .filter((r) => !exclude.includes(r.id))
    .map((r) => ({ id: r.id, ...footprint(r.pos_x, r.pos_z, r.size_w, r.size_d, r.rot) }));
}

function assertPlacement(rect: Rect, bounds: { cols: number; rows: number }, others: Rect[], name: string) {
  if (rect.x < 0 || rect.z < 0 || rect.x + rect.w > bounds.cols || rect.z + rect.d > bounds.rows) {
    throw conflict("out_of_bounds", `${name} ficaria fora do mapa.`);
  }
  if (others.some((o) => overlaps(o, rect))) {
    throw conflict("overlap", `${name} ficaria em cima de outro equipamento.`);
  }
}

function findFreeSpot(w: number, d: number, bounds: { cols: number; rows: number }, others: Rect[]) {
  // Primeiro tenta deixar um corredor de uma célula entre equipamentos; se não couber, encosta.
  for (const gap of [1, 0]) {
    for (let z = 0; z + d <= bounds.rows; z++) {
      for (let x = 0; x + w <= bounds.cols; x++) {
        const padded = { x: x - gap, z: z - gap, w: w + gap * 2, d: d + gap * 2 };
        if (!others.some((o) => overlaps(o, padded))) return { x, z };
      }
    }
  }
  return null;
}

async function nextCode(q: Queryable, est: string, prefix: string): Promise<string> {
  const { rows } = await q.query<{ code: string }>(
    "select code from locations where establishment_id = $1 and code like $2",
    [est, `${prefix}-%`],
  );
  const max = rows.reduce((m, r) => Math.max(m, Number(r.code.split("-")[1]) || 0), 0);
  return `${prefix}-${String(max + 1).padStart(2, "0")}`;
}

function toView(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    type: r.type as string,
    name: r.name as string,
    code: r.code as string,
    qrToken: r.qr_token as string,
    areaId: (r.area_id as string) ?? null,
    parentId: (r.parent_id as string) ?? null,
    posX: r.pos_x as number,
    posZ: r.pos_z as number,
    rot: r.rot as number,
    sizeW: r.size_w as number,
    sizeD: r.size_d as number,
    sort: r.sort as number,
  };
}

mapRoutes.get("/locations", async (c) => {
  const est = c.var.tenant.establishmentId;
  const [{ rows }, stats] = await Promise.all([
    c.var.db.query<Record<string, unknown>>(
      `select * from locations where establishment_id = $1 and archived_at is null order by sort, name`,
      [est],
    ),
    locationStats(c.var.db, est),
  ]);
  return c.json(
    rows.map((r) => ({
      ...toView(r),
      stats: stats[r.id as string] ?? null,
    })),
  );
});

const createInput = z.object({
  type: z.enum([...EQUIPMENT_TYPES, "compartment"] as [string, ...string[]]),
  name: zName(60).optional(),
  areaId: zId.nullable().optional(),
  parentId: zId.nullable().optional(),
  posX: z.number().int().min(0).max(40).optional(),
  posZ: z.number().int().min(0).max(40).optional(),
  rot: z.number().int().min(0).max(3).optional(),
  sizeW: z.number().int().min(1).max(8).optional(),
  sizeD: z.number().int().min(1).max(8).optional(),
});

export async function createLocation(q: Queryable, est: string, input: z.infer<typeof createInput>) {
  if (input.type === "compartment") {
    if (!input.parentId) throw new HttpError(422, "validation", "Escolha o equipamento do compartimento.");
    const parent = await q.query<{ id: string; area_id: string | null; n: number }>(
      `select id, area_id, (select count(*) from locations c where c.parent_id = p.id) as n
         from locations p where establishment_id = $1 and id = $2 and parent_id is null and archived_at is null`,
      [est, input.parentId],
    );
    if (!parent.rows[0]) throw notFound("Equipamento não encontrado.");
    const code = await nextCode(q, est, COMPARTMENT_PREFIX);
    const { rows } = await q.query<Record<string, unknown>>(
      `insert into locations (establishment_id, area_id, parent_id, type, name, code, qr_token, sort)
       values ($1, $2, $3, 'compartment', $4, $5, $6, $7) returning *`,
      [
        est,
        parent.rows[0].area_id,
        input.parentId,
        input.name ?? `Prateleira ${Number(parent.rows[0].n) + 1}`,
        code,
        randomToken(12),
        Number(parent.rows[0].n),
      ],
    );
    return toView(rows[0]!);
  }
  const spec = EQUIPMENT[input.type as EquipmentType];
  if (input.areaId) {
    const a = await q.query("select 1 from areas where establishment_id = $1 and id = $2 and archived_at is null", [
      est,
      input.areaId,
    ]);
    if (!a.rows.length) throw notFound("Área não encontrada.");
  }
  const sizeW = input.sizeW ?? spec.size[0];
  const sizeD = input.sizeD ?? spec.size[1];
  const rot = input.rot ?? 0;
  const bounds = await mapBounds(q, est);
  const others = await placedRects(q, est);
  let posX = input.posX;
  let posZ = input.posZ;
  const fp = footprint(0, 0, sizeW, sizeD, rot);
  if (posX === undefined || posZ === undefined) {
    const spot = findFreeSpot(fp.w, fp.d, bounds, others);
    if (!spot) throw conflict("map_full", "Não há espaço livre no mapa. Aumente o tamanho da cozinha em Ajustes.");
    posX = spot.x;
    posZ = spot.z;
  }
  const name = input.name ?? spec.label;
  assertPlacement(footprint(posX, posZ, sizeW, sizeD, rot), bounds, others, name);
  const code = await nextCode(q, est, spec.prefix);
  const sortRow = await q.query<{ n: number }>(
    "select count(*) as n from locations where establishment_id = $1 and parent_id is null",
    [est],
  );
  const { rows } = await q.query<Record<string, unknown>>(
    `insert into locations (establishment_id, area_id, type, name, code, qr_token, pos_x, pos_z, rot, size_w, size_d, sort)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
    [est, input.areaId ?? null, input.type, name, code, randomToken(12), posX, posZ, rot, sizeW, sizeD, Number(sortRow.rows[0]!.n)],
  );
  return toView(rows[0]!);
}

mapRoutes.post("/locations", async (c) => {
  requirePermission(c, "map.manage", "Só administradores montam o mapa.");
  const input = await body(c, createInput);
  const loc = await c.var.db.tx((q) => createLocation(q, c.var.tenant.establishmentId, input));
  return c.json(loc, 201);
});

mapRoutes.patch("/locations/:id", async (c) => {
  requirePermission(c, "map.manage", "Só administradores montam o mapa.");
  const id = zId.parse(c.req.param("id"));
  const input = await body(
    c,
    z.object({
      name: zName(60).optional(),
      type: z.enum(EQUIPMENT_TYPES).optional(),
      areaId: zId.nullable().optional(),
      posX: z.number().int().min(0).max(40).optional(),
      posZ: z.number().int().min(0).max(40).optional(),
      rot: z.number().int().min(0).max(3).optional(),
      sizeW: z.number().int().min(1).max(8).optional(),
      sizeD: z.number().int().min(1).max(8).optional(),
    }),
  );
  const est = c.var.tenant.establishmentId;
  const updated = await c.var.db.tx(async (q) => {
    const { rows } = await q.query<Record<string, unknown>>(
      "select * from locations where establishment_id = $1 and id = $2 and archived_at is null for update",
      [est, id],
    );
    const cur = rows[0];
    if (!cur) throw notFound("Local não encontrado.");
    const isCompartment = cur.type === "compartment";
    if (isCompartment && (input.type || input.posX !== undefined || input.areaId !== undefined)) {
      throw new HttpError(422, "validation", "Compartimentos seguem a posição e a área do equipamento.");
    }
    if (input.areaId) {
      const a = await q.query("select 1 from areas where establishment_id = $1 and id = $2 and archived_at is null", [
        est,
        input.areaId,
      ]);
      if (!a.rows.length) throw notFound("Área não encontrada.");
    }
    const next = {
      name: input.name ?? (cur.name as string),
      type: input.type ?? (cur.type as string),
      area_id: input.areaId === undefined ? cur.area_id : input.areaId,
      pos_x: input.posX ?? (cur.pos_x as number),
      pos_z: input.posZ ?? (cur.pos_z as number),
      rot: input.rot ?? (cur.rot as number),
      size_w: input.sizeW ?? (cur.size_w as number),
      size_d: input.sizeD ?? (cur.size_d as number),
    };
    if (!isCompartment) {
      assertPlacement(
        footprint(next.pos_x, next.pos_z, next.size_w, next.size_d, next.rot),
        await mapBounds(q, est),
        await placedRects(q, est, [id]),
        next.name,
      );
    }
    const res = await q.query<Record<string, unknown>>(
      `update locations set name = $3, type = $4, area_id = $5, pos_x = $6, pos_z = $7, rot = $8, size_w = $9, size_d = $10
        where establishment_id = $1 and id = $2 returning *`,
      [est, id, next.name, next.type, next.area_id, next.pos_x, next.pos_z, next.rot, next.size_w, next.size_d],
    );
    if (!isCompartment && input.areaId !== undefined) {
      await q.query("update locations set area_id = $3 where establishment_id = $1 and parent_id = $2", [
        est,
        id,
        next.area_id,
      ]);
    }
    return toView(res.rows[0]!);
  });
  return c.json(updated);
});

/** Salva várias posições de uma vez (arrastar no editor), validando o conjunto final. */
mapRoutes.put("/layout", async (c) => {
  requirePermission(c, "map.manage", "Só administradores montam o mapa.");
  const input = await body(
    c,
    z.object({
      items: z
        .array(
          z.object({
            id: zId,
            posX: z.number().int().min(0).max(40),
            posZ: z.number().int().min(0).max(40),
            rot: z.number().int().min(0).max(3),
            sizeW: z.number().int().min(1).max(8),
            sizeD: z.number().int().min(1).max(8),
          }),
        )
        .max(300),
    }),
  );
  const est = c.var.tenant.establishmentId;
  await c.var.db.tx(async (q) => {
    const bounds = await mapBounds(q, est);
    const ids = input.items.map((i) => i.id);
    const others = await placedRects(q, est, ids);
    const placed: Rect[] = [...others];
    const names = await q.query<{ id: string; name: string }>(
      "select id, name from locations where establishment_id = $1 and parent_id is null and archived_at is null",
      [est],
    );
    const nameOf = new Map(names.rows.map((r) => [r.id, r.name]));
    for (const it of input.items) {
      if (!nameOf.has(it.id)) throw notFound("Equipamento não encontrado.");
      const rect = { id: it.id, ...footprint(it.posX, it.posZ, it.sizeW, it.sizeD, it.rot) };
      assertPlacement(rect, bounds, placed, nameOf.get(it.id)!);
      placed.push(rect);
    }
    for (const it of input.items) {
      await q.query(
        "update locations set pos_x = $3, pos_z = $4, rot = $5, size_w = $6, size_d = $7 where establishment_id = $1 and id = $2",
        [est, it.id, it.posX, it.posZ, it.rot, it.sizeW, it.sizeD],
      );
    }
  });
  return c.json({ ok: true });
});

mapRoutes.delete("/locations/:id", async (c) => {
  requirePermission(c, "map.manage", "Só administradores montam o mapa.");
  const id = zId.parse(c.req.param("id"));
  const est = c.var.tenant.establishmentId;
  await c.var.db.tx(async (q) => {
    const { rows } = await q.query<{ n: number; total: number }>(
      `select count(*) as n, coalesce(sum(b.quantity), 0) as total
         from lot_balances b join locations l on l.id = b.location_id
        where b.establishment_id = $1 and (l.id = $2 or l.parent_id = $2) and b.quantity > 0`,
      [est, id],
    );
    if (Number(rows[0]?.n) > 0) {
      throw conflict(
        "has_stock",
        "Este local ainda tem estoque. Transfira ou dê baixa nos itens antes de removê-lo. O histórico é preservado.",
      );
    }
    const res = await q.query(
      "update locations set archived_at = now() where establishment_id = $1 and (id = $2 or parent_id = $2) and archived_at is null returning id",
      [est, id],
    );
    if (!res.rows.length) throw notFound("Local não encontrado.");
    const archivedIds = res.rows.map((r) => (r as { id: string }).id);
    await q.query("delete from item_locations where establishment_id = $1 and location_id = any($2::uuid[])", [
      est,
      archivedIds,
    ]);
    // Divergências pendentes de um local removido não têm mais o que corrigir.
    await q.query(
      `update count_entries set status = 'dismissed', resolved_by = $3, resolved_at = now(),
              resolution_note = 'Local removido do mapa'
        where establishment_id = $1 and location_id = any($2::uuid[]) and status = 'pending'`,
      [est, archivedIds, c.var.user.id],
    );
  });
  return c.json({ ok: true });
});

mapRoutes.post("/locations/:id/qr", async (c) => {
  requirePermission(c, "map.manage", "Só administradores trocam QR Codes.");
  const id = zId.parse(c.req.param("id"));
  const { rows } = await c.var.db.query<{ qr_token: string }>(
    "update locations set qr_token = $3 where establishment_id = $1 and id = $2 and archived_at is null returning qr_token",
    [c.var.tenant.establishmentId, id, randomToken(12)],
  );
  if (!rows[0]) throw notFound("Local não encontrado.");
  return c.json({ qrToken: rows[0].qr_token });
});

mapRoutes.get("/locations/:id", async (c) => {
  const id = zId.parse(c.req.param("id"));
  const est = c.var.tenant.establishmentId;
  const { rows } = await c.var.db.query<Record<string, unknown>>(
    `select l.*, a.name as area_name, a.color as area_color, p.name as parent_name, p.type as parent_type
       from locations l left join areas a on a.id = coalesce(l.area_id, (select area_id from locations where id = l.parent_id))
       left join locations p on p.id = l.parent_id
      where l.establishment_id = $1 and l.id = $2 and l.archived_at is null`,
    [est, id],
  );
  const loc = rows[0];
  if (!loc) throw notFound("Local não encontrado.");
  const equipmentId = (loc.parent_id as string) ?? id;
  const [children, stock, movements, stats, allowed] = await Promise.all([
    c.var.db.query<Record<string, unknown>>(
      "select * from locations where establishment_id = $1 and parent_id = $2 and archived_at is null order by sort, name",
      [est, equipmentId],
    ),
    stockLines(c.var.db, est, { equipmentId }),
    listMovements(c.var.db, est, { locationId: id, limit: 30 }),
    locationStats(c.var.db, est),
    c.var.db.query<{ id: string; name: string; base_unit: string; category: string }>(
      `select i.id, i.name, i.base_unit, i.category from item_locations il join items i on i.id = il.item_id
        where il.establishment_id = $1 and il.location_id = $2 and i.archived_at is null order by i.name`,
      [est, id],
    ),
  ]);
  const scopedStock = loc.parent_id ? stock.filter((s) => s.locationId === id) : stock;
  return c.json({
    location: {
      ...toView(loc),
      areaName: (loc.area_name as string) ?? null,
      areaColor: (loc.area_color as string) ?? null,
      parentName: (loc.parent_name as string) ?? null,
      parentType: (loc.parent_type as string) ?? null,
    },
    children: children.rows.map(toView),
    stock: scopedStock,
    movements,
    stats: stats[equipmentId] ?? null,
    allowedItems: allowed.rows.map((r) => ({ id: r.id, name: r.name, baseUnit: r.base_unit, category: r.category })),
  });
});
