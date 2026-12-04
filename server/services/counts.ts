// Contagem física por área ou equipamento e resolução de divergências.
import { z } from "zod";
import type { Db, Queryable } from "../db/client.js";
import { HttpError, conflict, forbidden, notFound, uuid, zId, zOptText } from "../http.js";
import { can } from "../../shared/domain.js";
import {
  claimRequest,
  fromMilli,
  fmtQty,
  insertMovement,
  lockStock,
  storeResponse,
  toMilli,
  type MovementContext,
} from "./stock.js";

export interface CountSheetLine {
  lotId: string;
  lotCode: string;
  itemId: string;
  itemName: string;
  category: string;
  baseUnit: string;
  expiresAt: string | null;
  locationId: string;
  locationName: string;
  equipmentId: string;
  equipmentName: string;
  expected: number;
}

/** Lista de conferência: todos os lotes com saldo nos locais escolhidos (incluindo compartimentos). */
export async function countSheet(q: Queryable, est: string, scope: { areaId?: string; locationId?: string }) {
  const params: unknown[] = [est];
  let where = "";
  if (scope.locationId) {
    params.push(scope.locationId);
    where = `and (loc.id = $2 or loc.parent_id = $2)`;
  } else if (scope.areaId) {
    params.push(scope.areaId);
    where = `and coalesce(loc.area_id, par.area_id) = $2`;
  }
  const { rows } = await q.query<{
    lot_id: string;
    lot_code: string;
    item_id: string;
    item_name: string;
    category: string;
    base_unit: string;
    expires_at: string | null;
    location_id: string;
    location_name: string;
    equipment_id: string;
    equipment_name: string;
    quantity: number;
  }>(
    `select b.lot_id, l.code as lot_code, i.id as item_id, i.name as item_name, i.category, i.base_unit, l.expires_at,
            loc.id as location_id, loc.name as location_name,
            coalesce(par.id, loc.id) as equipment_id, coalesce(par.name, loc.name) as equipment_name, b.quantity
       from lot_balances b
       join lots l on l.id = b.lot_id
       join items i on i.id = l.item_id
       join locations loc on loc.id = b.location_id
       left join locations par on par.id = loc.parent_id
      where b.establishment_id = $1 and b.quantity > 0 and loc.archived_at is null ${where}
      order by coalesce(par.sort, loc.sort), coalesce(par.name, loc.name), loc.name, i.name, l.expires_at nulls last, l.code`,
    params,
  );
  return rows.map<CountSheetLine>((r) => ({
    lotId: r.lot_id,
    lotCode: r.lot_code,
    itemId: r.item_id,
    itemName: r.item_name,
    category: r.category,
    baseUnit: r.base_unit,
    expiresAt: r.expires_at,
    locationId: r.location_id,
    locationName: r.location_name,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name,
    expected: r.quantity,
  }));
}

export const countInput = z.object({
  clientRequestId: zId,
  areaId: zId.optional().nullable(),
  locationId: zId.optional().nullable(),
  lines: z
    .array(z.object({ lotId: zId, locationId: zId, counted: z.coerce.number().finite().min(0).max(1_000_000) }))
    .min(1, "Conte pelo menos um item.")
    .max(2000),
  applyDivergences: z.boolean().default(false),
  reason: zOptText(300),
  notes: zOptText(500),
});
export type CountInput = z.infer<typeof countInput>;

export interface CountResult {
  sessionId: string;
  counted: number;
  matches: number;
  applied: number;
  pending: number;
  divergences: Array<{ lotCode: string; itemName: string; locationName: string; expected: number; counted: number; unit: string }>;
  replayed?: boolean;
}

export async function submitCount(db: Db, ctx: MovementContext, input: CountInput): Promise<CountResult> {
  if (!can(ctx.role, "count.submit")) throw forbidden();
  const applying = input.applyDivergences;
  if (applying && !can(ctx.role, "count.apply")) {
    throw forbidden("Só gerentes e administradores podem aplicar divergências de contagem.");
  }
  const seen = new Set<string>();
  for (const l of input.lines) {
    const key = `${l.lotId}:${l.locationId}`;
    if (seen.has(key)) throw new HttpError(422, "validation", "Há linhas repetidas na contagem.");
    seen.add(key);
  }
  const est = ctx.establishmentId;
  return db.tx(async (q) => {
    const replay = await claimRequest<CountResult>(q, ctx, input.clientRequestId);
    if (replay) return replay;
    const session = await q.query<{ id: string }>(
      `insert into count_sessions (establishment_id, area_id, location_id, created_by, notes)
       values ($1, $2, $3, $4, $5) returning id`,
      [est, input.areaId ?? null, input.locationId ?? null, ctx.userId, input.notes],
    );
    const sessionId = session.rows[0]!.id;
    await lockStock(q, est, { lotIds: input.lines.map((l) => l.lotId) });
    const result: CountResult = { sessionId, counted: 0, matches: 0, applied: 0, pending: 0, divergences: [] };

    for (const line of input.lines) {
      const row = await q.query<{
        quantity: number | null;
        item_id: string;
        item_name: string;
        base_unit: string;
        code: string;
        location_name: string;
      }>(
        `select b.quantity, l.item_id, i.name as item_name, i.base_unit, l.code, loc.name as location_name
           from lots l
           join items i on i.id = l.item_id
           join locations loc on loc.id = $3 and loc.establishment_id = $1 and loc.archived_at is null
           left join lot_balances b on b.lot_id = l.id and b.location_id = loc.id
          where l.establishment_id = $1 and l.id = $2
          for update of l`,
        [est, line.lotId, line.locationId],
      );
      const r = row.rows[0];
      if (!r) throw notFound("Lote ou local da contagem não encontrado.");
      if (r.quantity != null) {
        await q.query("select 1 from lot_balances where lot_id = $1 and location_id = $2 for update", [
          line.lotId,
          line.locationId,
        ]);
      }
      const expected = toMilli(r.quantity ?? 0);
      const counted = toMilli(line.counted);
      result.counted += 1;
      // Uma contagem nova substitui divergências antigas do mesmo lote e local: aplicar as duas dobraria a diferença.
      await q.query(
        `update count_entries set status = 'dismissed', resolved_by = $4, resolved_at = now(),
                resolution_note = 'Substituída por uma contagem mais recente'
          where establishment_id = $1 and lot_id = $2 and location_id = $3 and status = 'pending'`,
        [est, line.lotId, line.locationId, ctx.userId],
      );
      if (expected === counted) {
        result.matches += 1;
        await insertEntry(q, est, sessionId, r.item_id, line, expected, counted, "match", null, ctx.userId);
        continue;
      }
      result.divergences.push({
        lotCode: r.code,
        itemName: r.item_name,
        locationName: r.location_name,
        expected: fromMilli(expected),
        counted: fromMilli(counted),
        unit: r.base_unit,
      });
      if (applying) {
        if (!input.reason) throw new HttpError(422, "validation", "Explique o motivo das divergências para aplicá-las.");
        const groupId = uuid();
        await q.query(
          `insert into lot_balances (establishment_id, lot_id, location_id, quantity, updated_at)
           values ($1, $2, $3, $4, now())
           on conflict (lot_id, location_id) do update set quantity = excluded.quantity, updated_at = now()`,
          [est, line.lotId, line.locationId, fromMilli(counted)],
        );
        await insertMovement(q, ctx, groupId, {
          type: "count",
          itemId: r.item_id,
          lotId: line.lotId,
          from: line.locationId,
          quantity: Math.abs(counted - expected),
          delta: counted - expected,
          inputQuantity: fromMilli(counted),
          inputUnit: r.base_unit,
          balanceAfter: counted,
          countedQuantity: counted,
          reason: input.reason,
          notes: `Contagem física: esperado ${fmtQty(fromMilli(expected), r.base_unit)}, contado ${fmtQty(fromMilli(counted), r.base_unit)}`,
        });
        await insertEntry(q, est, sessionId, r.item_id, line, expected, counted, "applied", groupId, ctx.userId);
        result.applied += 1;
      } else {
        await insertEntry(q, est, sessionId, r.item_id, line, expected, counted, "pending", null, null);
        result.pending += 1;
      }
    }
    await storeResponse(q, ctx, input.clientRequestId, result);
    return result;
  });
}

async function insertEntry(
  q: Queryable,
  est: string,
  sessionId: string,
  itemId: string,
  line: { lotId: string; locationId: string },
  expected: number,
  counted: number,
  status: "match" | "applied" | "pending",
  groupId: string | null,
  resolvedBy: string | null,
) {
  await q.query(
    `insert into count_entries (establishment_id, count_session_id, item_id, lot_id, location_id, expected, counted, status,
        movement_group_id, resolved_by, resolved_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, case when $10::uuid is null then null else now() end)`,
    [est, sessionId, itemId, line.lotId, line.locationId, fromMilli(expected), fromMilli(counted), status, groupId, resolvedBy],
  );
}

export const resolveInput = z.object({
  action: z.enum(["apply", "dismiss"]),
  reason: z.string().trim().min(3, "Explique a decisão.").max(300),
});

/**
 * Aplica ou descarta uma divergência pendente. Ao aplicar, soma a diferença observada na contagem ao saldo atual
 * (o estoque pode ter se movido desde a contagem), sem deixar o saldo negativo.
 */
export async function resolveDivergence(
  db: Db,
  ctx: MovementContext,
  entryId: string,
  input: z.infer<typeof resolveInput>,
) {
  if (!can(ctx.role, "count.apply")) throw forbidden("Só gerentes e administradores resolvem divergências.");
  const est = ctx.establishmentId;
  return db.tx(async (q) => {
    // Mesma fila por ingrediente das movimentações, antes de travar a linha da divergência.
    const pre = await q.query<{ lot_id: string }>("select lot_id from count_entries where establishment_id = $1 and id = $2", [est, entryId]);
    if (pre.rows[0]) await lockStock(q, est, { lotIds: [pre.rows[0].lot_id] });
    const { rows } = await q.query<{
      id: string;
      status: string;
      lot_id: string;
      location_id: string;
      item_id: string;
      expected: number;
      counted: number;
      base_unit: string;
      code: string;
    }>(
      `select ce.id, ce.status, ce.lot_id, ce.location_id, ce.item_id, ce.expected, ce.counted, i.base_unit, l.code
         from count_entries ce join items i on i.id = ce.item_id join lots l on l.id = ce.lot_id
        where ce.establishment_id = $1 and ce.id = $2 for update of ce`,
      [est, entryId],
    );
    const entry = rows[0];
    if (!entry) throw notFound("Divergência não encontrada.");
    if (entry.status !== "pending") throw conflict("already_resolved", "Esta divergência já foi resolvida.");
    let groupId: string | null = null;
    if (input.action === "apply") {
      const bal = await q.query<{ quantity: number }>(
        "select quantity from lot_balances where lot_id = $1 and location_id = $2 for update",
        [entry.lot_id, entry.location_id],
      );
      const current = toMilli(bal.rows[0]?.quantity ?? 0);
      const delta = toMilli(entry.counted) - toMilli(entry.expected);
      const target = current + delta;
      if (target < 0) {
        throw conflict(
          "stock_moved",
          "O saldo mudou desde a contagem e a diferença deixaria o lote negativo. Faça uma nova contagem.",
        );
      }
      groupId = uuid();
      await q.query(
        `insert into lot_balances (establishment_id, lot_id, location_id, quantity, updated_at) values ($1,$2,$3,$4,now())
         on conflict (lot_id, location_id) do update set quantity = excluded.quantity, updated_at = now()`,
        [est, entry.lot_id, entry.location_id, fromMilli(target)],
      );
      await insertMovement(q, ctx, groupId, {
        type: "adjustment",
        itemId: entry.item_id,
        lotId: entry.lot_id,
        from: entry.location_id,
        quantity: Math.abs(delta),
        delta,
        inputQuantity: fromMilli(target),
        inputUnit: entry.base_unit,
        balanceAfter: target,
        countedQuantity: toMilli(entry.counted),
        reason: input.reason,
        notes: `Divergência de contagem aplicada: esperado ${fmtQty(entry.expected, entry.base_unit)}, contado ${fmtQty(entry.counted, entry.base_unit)}`,
      });
    }
    await q.query(
      `update count_entries set status = $3, resolved_by = $4, resolved_at = now(), resolution_note = $5, movement_group_id = $6
        where establishment_id = $1 and id = $2`,
      [est, entryId, input.action === "apply" ? "applied" : "dismissed", ctx.userId, input.reason, groupId],
    );
    return { ok: true, status: input.action === "apply" ? "applied" : "dismissed" };
  });
}
