import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../http.js";
import { HttpError, body, conflict, notFound, zId, zName, zOptText } from "../http.js";
import type { Queryable } from "../db/client.js";
import { requirePermission } from "./establishments.js";
import { UNITS } from "../../shared/domain.js";
import { itemSummaries, listMovements, stockLines } from "../services/insights.js";

export const itemRoutes = new Hono<AppEnv>();
// Sessão e vínculo são checados uma vez em app.ts (rotas montadas sob /api/e/:eid).

const zUnit = z.enum(UNITS, { message: "Unidade inválida." });

const itemInput = z.object({
  name: zName(80),
  category: z.string().trim().min(1).max(40).default("Geral"),
  baseUnit: zUnit,
  minQty: z.number().min(0).max(1_000_000).nullable().optional(),
  shelfLifeDays: z.number().int().min(0).max(3650).nullable().optional(),
  openedShelfLifeDays: z.number().int().min(0).max(3650).nullable().optional(),
  notes: zOptText(500),
  units: z
    .array(z.object({ unit: zUnit, factor: z.number().positive("O fator precisa ser maior que zero.").max(100000) }))
    .max(10)
    .optional(),
  locationIds: z.array(zId).max(100).optional(),
});

async function saveRelations(q: Queryable, est: string, itemId: string, input: Partial<z.infer<typeof itemInput>>, baseUnit: string) {
  if (input.units) {
    const seen = new Set<string>();
    for (const u of input.units) {
      if (u.unit === baseUnit) throw new HttpError(422, "validation", "A unidade principal não precisa de conversão.");
      if (seen.has(u.unit)) throw new HttpError(422, "validation", `A unidade ${u.unit} aparece duas vezes.`);
      seen.add(u.unit);
    }
    await q.query("delete from item_units where establishment_id = $1 and item_id = $2", [est, itemId]);
    for (const u of input.units) {
      await q.query("insert into item_units (establishment_id, item_id, unit, factor) values ($1, $2, $3, $4)", [
        est,
        itemId,
        u.unit,
        u.factor,
      ]);
    }
  }
  if (input.locationIds) {
    await q.query("delete from item_locations where establishment_id = $1 and item_id = $2", [est, itemId]);
    for (const loc of new Set(input.locationIds)) {
      const ok = await q.query("select 1 from locations where establishment_id = $1 and id = $2 and archived_at is null", [
        est,
        loc,
      ]);
      if (!ok.rows.length) throw notFound("Local não encontrado.");
      await q.query("insert into item_locations (establishment_id, item_id, location_id) values ($1, $2, $3)", [
        est,
        itemId,
        loc,
      ]);
    }
  }
}

function uniqueViolation(err: unknown) {
  return (err as { code?: string })?.code === "23505";
}

itemRoutes.get("/items", async (c) => {
  const est = c.var.tenant.establishmentId;
  const [items, units, locs] = await Promise.all([
    itemSummaries(c.var.db, est),
    c.var.db.query<{ item_id: string; unit: string; factor: number }>(
      "select item_id, unit, factor from item_units where establishment_id = $1",
      [est],
    ),
    c.var.db.query<{ item_id: string; location_id: string }>(
      "select item_id, location_id from item_locations where establishment_id = $1",
      [est],
    ),
  ]);
  return c.json(
    items.map((i) => ({
      ...i,
      units: units.rows.filter((u) => u.item_id === i.id).map((u) => ({ unit: u.unit, factor: Number(u.factor) })),
      locationIds: locs.rows.filter((l) => l.item_id === i.id).map((l) => l.location_id),
    })),
  );
});

itemRoutes.post("/items", async (c) => {
  requirePermission(c, "items.manage", "Só gerentes e administradores cadastram ingredientes.");
  const input = await body(c, itemInput);
  const est = c.var.tenant.establishmentId;
  try {
    const id = await c.var.db.tx(async (q) => {
      const { rows } = await q.query<{ id: string }>(
        `insert into items (establishment_id, name, category, base_unit, min_qty, shelf_life_days, opened_shelf_life_days, notes, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
        [
          est,
          input.name,
          input.category,
          input.baseUnit,
          input.minQty ?? null,
          input.shelfLifeDays ?? null,
          input.openedShelfLifeDays ?? null,
          input.notes,
          c.var.user.id,
        ],
      );
      await saveRelations(q, est, rows[0]!.id, input, input.baseUnit);
      return rows[0]!.id;
    });
    return c.json({ id }, 201);
  } catch (err) {
    if (uniqueViolation(err)) throw conflict("duplicate", `Já existe um ingrediente chamado “${input.name}”.`);
    throw err;
  }
});

itemRoutes.patch("/items/:id", async (c) => {
  requirePermission(c, "items.manage", "Só gerentes e administradores editam ingredientes.");
  const id = zId.parse(c.req.param("id"));
  const input = await body(c, itemInput.partial());
  const est = c.var.tenant.establishmentId;
  try {
    await c.var.db.tx(async (q) => {
      const { rows } = await q.query<{ base_unit: string }>(
        "select base_unit from items where establishment_id = $1 and id = $2 and archived_at is null for update",
        [est, id],
      );
      if (!rows[0]) throw notFound("Ingrediente não encontrado.");
      if (input.baseUnit && input.baseUnit !== rows[0].base_unit) {
        const used = await q.query("select 1 from lots where establishment_id = $1 and item_id = $2 limit 1", [est, id]);
        if (used.rows.length) {
          throw conflict(
            "unit_locked",
            "A unidade principal não pode mudar depois que há lotes registrados. Use uma conversão de embalagem.",
          );
        }
      }
      const cols: Record<string, unknown> = {
        name: input.name,
        category: input.category,
        base_unit: input.baseUnit,
        min_qty: input.minQty,
        shelf_life_days: input.shelfLifeDays,
        opened_shelf_life_days: input.openedShelfLifeDays,
        notes: input.notes,
      };
      const sets: string[] = [];
      const params: unknown[] = [est, id];
      for (const [col, v] of Object.entries(cols)) {
        if (v === undefined) continue;
        params.push(v);
        sets.push(`${col} = $${params.length}`);
      }
      if (sets.length) await q.query(`update items set ${sets.join(", ")} where establishment_id = $1 and id = $2`, params);
      await saveRelations(q, est, id, input, input.baseUnit ?? rows[0].base_unit);
    });
  } catch (err) {
    if (uniqueViolation(err)) throw conflict("duplicate", "Já existe um ingrediente com este nome.");
    throw err;
  }
  return c.json({ ok: true });
});

itemRoutes.delete("/items/:id", async (c) => {
  requirePermission(c, "items.manage", "Só gerentes e administradores arquivam ingredientes.");
  const id = zId.parse(c.req.param("id"));
  const est = c.var.tenant.establishmentId;
  const { rows } = await c.var.db.query<{ total: number }>(
    `select coalesce(sum(b.quantity), 0) as total from lot_balances b join lots l on l.id = b.lot_id
      where b.establishment_id = $1 and l.item_id = $2`,
    [est, id],
  );
  if (Number(rows[0]?.total) > 0) {
    throw conflict("has_stock", "Este ingrediente ainda tem estoque. Dê baixa antes de arquivá-lo.");
  }
  await c.var.db.tx(async (q) => {
    await q.query("update items set archived_at = now() where establishment_id = $1 and id = $2", [est, id]);
    await q.query(
      `update count_entries set status = 'dismissed', resolved_by = $3, resolved_at = now(),
              resolution_note = 'Ingrediente arquivado'
        where establishment_id = $1 and item_id = $2 and status = 'pending'`,
      [est, id, c.var.user.id],
    );
  });
  return c.json({ ok: true });
});

itemRoutes.get("/items/:id", async (c) => {
  const id = zId.parse(c.req.param("id"));
  const est = c.var.tenant.establishmentId;
  const [summary] = await itemSummaries(c.var.db, est, id);
  if (!summary) throw notFound("Ingrediente não encontrado.");
  const [stock, movements, units, locs] = await Promise.all([
    stockLines(c.var.db, est, { itemId: id }),
    listMovements(c.var.db, est, { itemId: id, limit: 40 }),
    c.var.db.query<{ unit: string; factor: number }>("select unit, factor from item_units where item_id = $1 order by unit", [id]),
    c.var.db.query<{ location_id: string }>("select location_id from item_locations where item_id = $1", [id]),
  ]);
  return c.json({
    item: {
      ...summary,
      units: units.rows.map((u) => ({ unit: u.unit, factor: Number(u.factor) })),
      locationIds: locs.rows.map((l) => l.location_id),
    },
    stock,
    movements,
  });
});
