// Motor de movimentações. Toda alteração de saldo passa por aqui, dentro de uma transação:
// trava os saldos envolvidos (FOR UPDATE), valida, grava a movimentação e atualiza o saldo.
// O saldo nunca fica negativo (CHECK no banco + validação aqui) e cada pedido é idempotente.
import { z } from "zod";
import type { Db, Queryable } from "../db/client.js";
import { HttpError, conflict, forbidden, notFound, randomToken, uuid, zDate, zId, zOptText, zQty } from "../http.js";
import {
  ADJUSTMENT_REASONS,
  METRIC,
  MOVEMENT_PERMISSION,
  UNIT_LABEL,
  can,
  type MovementType,
  type Role,
  type Unit,
} from "../../shared/domain.js";

// ------------------------------------------------------------------ quantidades

/** Trabalhamos em milésimos inteiros para não acumular erro de ponto flutuante. */
export const toMilli = (n: number) => Math.round(n * 1000);
export const fromMilli = (m: number) => m / 1000;

export function fmtQty(n: number, unit: string): string {
  const v = Number.isInteger(n) ? String(n) : n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
  const label = UNIT_LABEL[unit as Unit]?.short ?? unit;
  return `${v} ${label}`;
}

export interface ItemRow {
  id: string;
  name: string;
  base_unit: string;
  shelf_life_days: number | null;
  opened_shelf_life_days: number | null;
}

export async function loadItem(q: Queryable, est: string, itemId: string): Promise<ItemRow> {
  const { rows } = await q.query<ItemRow>(
    `select id, name, base_unit, shelf_life_days, opened_shelf_life_days
       from items where establishment_id = $1 and id = $2 and archived_at is null`,
    [est, itemId],
  );
  if (!rows[0]) throw notFound("Ingrediente não encontrado.");
  return rows[0];
}

interface LocationRow {
  id: string;
  name: string;
  parent_name: string | null;
}

async function loadLocation(q: Queryable, est: string, locationId: string, label = "Local"): Promise<LocationRow> {
  const { rows } = await q.query<LocationRow>(
    `select l.id, l.name, p.name as parent_name
       from locations l left join locations p on p.id = l.parent_id
      where l.establishment_id = $1 and l.id = $2 and l.archived_at is null`,
    [est, locationId],
  );
  if (!rows[0]) throw notFound(`${label} não encontrado.`);
  return rows[0];
}

const locLabel = (l: LocationRow) => (l.parent_name ? `${l.parent_name} › ${l.name}` : l.name);

/** Quantos <base_unit> há em 1 <unit> para este item. */
export async function unitFactor(q: Queryable, item: ItemRow, unit: string): Promise<number> {
  if (unit === item.base_unit) return 1;
  const metricFrom = METRIC[unit as Unit];
  if (metricFrom && metricFrom.base === item.base_unit) return metricFrom.factor;
  const metricTo = METRIC[item.base_unit as Unit];
  if (metricTo && metricTo.base === unit) return 1 / metricTo.factor;
  const { rows } = await q.query<{ factor: number }>("select factor from item_units where item_id = $1 and unit = $2", [
    item.id,
    unit,
  ]);
  if (!rows[0]) throw new HttpError(422, "unit", `A unidade “${unit}” não está configurada para ${item.name}.`);
  return rows[0].factor;
}

async function today(q: Queryable, est: string): Promise<string> {
  const { rows } = await q.query<{ today: string }>(
    "select (now() at time zone timezone)::date::text as today from establishments where id = $1",
    [est],
  );
  return rows[0]!.today;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function nextLotCode(q: Queryable, est: string): Promise<string> {
  const { rows } = await q.query<{ lot_seq: number }>(
    "update establishments set lot_seq = lot_seq + 1 where id = $1 returning lot_seq",
    [est],
  );
  return `L${String(rows[0]!.lot_seq).padStart(4, "0")}`;
}

// ------------------------------------------------------------------ entrada de dados

const base = { clientRequestId: zId, notes: zOptText(500) };
const qtyUnit = { quantity: zQty, unit: z.string().min(1).max(20) };

export const movementInput = z.discriminatedUnion("type", [
  z.object({
    ...base,
    ...qtyUnit,
    type: z.literal("entry"),
    itemId: zId,
    locationId: zId,
    expiresAt: zDate.nullable().optional(),
    receivedAt: zDate.optional(),
    supplier: zOptText(120),
    supplierLot: zOptText(60),
  }),
  z.object({
    ...base,
    ...qtyUnit,
    type: z.literal("withdrawal"),
    itemId: zId,
    locationId: zId,
    lotId: zId.optional().nullable(),
  }),
  z.object({
    ...base,
    ...qtyUnit,
    type: z.literal("loss"),
    itemId: zId,
    locationId: zId,
    lotId: zId.optional().nullable(),
    reason: z.string().trim().min(1, "Informe o motivo da perda.").max(120),
  }),
  z.object({
    ...base,
    ...qtyUnit,
    type: z.literal("transfer"),
    itemId: zId,
    fromLocationId: zId,
    toLocationId: zId,
    lotId: zId.optional().nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("open"),
    lotId: zId,
    locationId: zId,
    quantity: zQty.optional(),
    unit: z.string().min(1).max(20).optional(),
    expiresAt: zDate.nullable().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("adjustment"),
    lotId: zId,
    locationId: zId,
    newQuantity: z.coerce.number().finite().min(0, "O saldo não pode ser negativo.").max(1_000_000),
    unit: z.string().min(1).max(20),
    reason: z.string().trim().min(3, "Explique o motivo do ajuste.").max(300),
  }),
]);
export type MovementInput = z.infer<typeof movementInput>;

export interface MovementContext {
  establishmentId: string;
  userId: string;
  role: Role;
}

export interface MovementResult {
  groupId: string;
  type: MovementType;
  item: { id: string; name: string; baseUnit: string };
  lines: Array<{
    lotId: string;
    lotCode: string;
    expiresAt: string | null;
    quantity: number;
    fromLocation: string | null;
    toLocation: string | null;
  }>;
  /** Saldo do item no local principal da operação, depois dela. */
  locationTotal: number;
  locationName: string;
  /** Saldo do item em todo o estabelecimento. */
  itemTotal: number;
  message: string;
  replayed?: boolean;
}

// ------------------------------------------------------------------ alocação (FEFO)

interface Allocation {
  lotId: string;
  lotCode: string;
  expiresAt: string | null;
  take: number; // milli
  remaining: number; // milli
}

async function allocate(
  q: Queryable,
  est: string,
  item: ItemRow,
  location: LocationRow,
  neededMilli: number,
  lotId: string | null | undefined,
  factor: number,
  unit: string,
  opts: { blockExpired?: boolean; skipExpired?: boolean; today?: string } = {},
): Promise<Allocation[]> {
  const params: unknown[] = [est, location.id, item.id];
  let filter = "";
  if (lotId) {
    params.push(lotId);
    filter = "and b.lot_id = $4";
  }
  let expiredNote = "";
  if (opts.today && (opts.blockExpired || (!lotId && opts.skipExpired))) {
    // Lotes vencidos não entram na escolha automática nem em retiradas para uso.
    const todayParam = `$${params.length + 1}`;
    const expired = await q.query<{ code: string; quantity: number }>(
      `select l.code, b.quantity from lot_balances b join lots l on l.id = b.lot_id
        where b.establishment_id = $1 and b.location_id = $2 and l.item_id = $3 and b.quantity > 0
          and l.expires_at < ${todayParam} ${filter}`,
      [...params, opts.today],
    );
    if (lotId && opts.blockExpired && expired.rows.length) {
      throw conflict(
        "expired_lot",
        `O lote ${expired.rows[0]!.code} está vencido e não pode ser usado. Registre como perda com o motivo “Vencido”.`,
      );
    }
    if (!lotId) {
      const expiredMilli = expired.rows.reduce((sum, r) => sum + toMilli(r.quantity), 0);
      if (expiredMilli > 0) {
        expiredNote = ` Há também ${fmtQty(fromMilli(expiredMilli), item.base_unit)} vencidos aqui, que não podem ser usados.`;
      }
      params.push(opts.today);
      filter += ` and (l.expires_at is null or l.expires_at >= ${todayParam})`;
    }
  }
  // Primeiro vence, primeiro sai. Lotes abertos antes dos fechados com a mesma validade.
  const { rows } = await q.query<{ lot_id: string; code: string; expires_at: string | null; quantity: number }>(
    `select b.lot_id, l.code, l.expires_at, b.quantity
       from lot_balances b join lots l on l.id = b.lot_id
      where b.establishment_id = $1 and b.location_id = $2 and l.item_id = $3 and b.quantity > 0 ${filter}
      order by l.expires_at asc nulls last, l.opened_at asc nulls last, l.received_at asc, l.code asc
      for update of b`,
    params,
  );
  const available = rows.reduce((sum, r) => sum + toMilli(r.quantity), 0);
  if (available < neededMilli) {
    const where = lotId ? `no lote ${rows[0]?.code ?? "selecionado"} em ${locLabel(location)}` : `em ${locLabel(location)}`;
    const availableInUnit = fromMilli(available) / factor;
    throw conflict(
      "insufficient_stock",
      available === 0
        ? `Não há ${item.name} dentro da validade ${where}.${expiredNote}`.replace(" dentro da validade", expiredNote ? " dentro da validade" : "")
        : `Só há ${fmtQty(Math.round(availableInUnit * 1000) / 1000, unit)} de ${item.name} ${where}.${expiredNote}`,
      { available: fromMilli(available), availableInUnit: Math.floor(availableInUnit * 1000) / 1000, unit },
    );
  }
  const out: Allocation[] = [];
  let rest = neededMilli;
  for (const r of rows) {
    if (rest <= 0) break;
    const have = toMilli(r.quantity);
    const take = Math.min(have, rest);
    rest -= take;
    out.push({ lotId: r.lot_id, lotCode: r.code, expiresAt: r.expires_at, take, remaining: have - take });
  }
  return out;
}

// ------------------------------------------------------------------ gravação

interface MovementRow {
  type: MovementType;
  itemId: string;
  lotId: string | null;
  toLotId?: string | null;
  from?: string | null;
  to?: string | null;
  quantity: number; // milli, >= 0
  delta: number; // milli
  inputQuantity?: number | null;
  inputUnit?: string | null;
  balanceAfter?: number | null; // milli
  countedQuantity?: number | null; // milli
  reason?: string | null;
  notes?: string | null;
}

export async function insertMovement(q: Queryable, ctx: MovementContext, groupId: string, m: MovementRow) {
  await q.query(
    `insert into movements (establishment_id, group_id, type, item_id, lot_id, to_lot_id, from_location_id, to_location_id,
        quantity, delta, input_quantity, input_unit, balance_after, counted_quantity, reason, notes, user_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
    [
      ctx.establishmentId,
      groupId,
      m.type,
      m.itemId,
      m.lotId,
      m.toLotId ?? null,
      m.from ?? null,
      m.to ?? null,
      fromMilli(m.quantity),
      fromMilli(m.delta),
      m.inputQuantity ?? null,
      m.inputUnit ?? null,
      m.balanceAfter == null ? null : fromMilli(m.balanceAfter),
      m.countedQuantity == null ? null : fromMilli(m.countedQuantity),
      m.reason ?? null,
      m.notes ?? null,
      ctx.userId,
    ],
  );
}

async function setBalance(q: Queryable, est: string, lotId: string, locationId: string, milli: number) {
  await q.query(
    `insert into lot_balances (establishment_id, lot_id, location_id, quantity, updated_at)
     values ($1, $2, $3, $4, now())
     on conflict (lot_id, location_id) do update set quantity = excluded.quantity, updated_at = now()`,
    [est, lotId, locationId, fromMilli(milli)],
  );
}

async function addBalance(q: Queryable, est: string, lotId: string, locationId: string, milli: number) {
  await q.query(
    `insert into lot_balances (establishment_id, lot_id, location_id, quantity, updated_at)
     values ($1, $2, $3, $4, now())
     on conflict (lot_id, location_id) do update set quantity = lot_balances.quantity + excluded.quantity, updated_at = now()`,
    [est, lotId, locationId, fromMilli(milli)],
  );
}

export async function itemTotals(q: Queryable, est: string, itemId: string, locationId: string) {
  const { rows } = await q.query<{ at_location: number; total: number }>(
    `select coalesce(sum(b.quantity) filter (where b.location_id = $3), 0) as at_location,
            coalesce(sum(b.quantity), 0) as total
       from lot_balances b join lots l on l.id = b.lot_id
      where b.establishment_id = $1 and l.item_id = $2`,
    [est, itemId, locationId],
  );
  return { atLocation: Number(rows[0]?.at_location ?? 0), total: Number(rows[0]?.total ?? 0) };
}

/** Reserva o identificador do pedido. Devolve a resposta anterior se o pedido já foi processado. */
export async function claimRequest<T>(q: Queryable, ctx: MovementContext, clientRequestId: string): Promise<T | null> {
  const ins = await q.query(
    `insert into movement_requests (establishment_id, client_request_id, user_id) values ($1, $2, $3)
     on conflict do nothing returning client_request_id`,
    [ctx.establishmentId, clientRequestId, ctx.userId],
  );
  if (ins.rows.length) return null;
  const prev = await q.query<{ response: T | null; user_id: string }>(
    "select response, user_id from movement_requests where establishment_id = $1 and client_request_id = $2",
    [ctx.establishmentId, clientRequestId],
  );
  // O identificador é de quem fez o pedido: outra pessoa não recebe a resposta dele.
  if (prev.rows[0] && prev.rows[0].user_id !== ctx.userId) {
    throw conflict("duplicate_request", "Identificador de envio já usado. Tente de novo.");
  }
  if (!prev.rows[0]?.response) throw conflict("duplicate_request", "Este registro já está sendo processado.");
  return { ...prev.rows[0].response, replayed: true } as T;
}

export async function storeResponse(q: Queryable, ctx: MovementContext, clientRequestId: string, response: unknown) {
  await q.query("update movement_requests set response = $3 where establishment_id = $1 and client_request_id = $2", [
    ctx.establishmentId,
    clientRequestId,
    JSON.stringify(response),
  ]);
}

// ------------------------------------------------------------------ operação principal

/**
 * Fila por ingrediente: movimentações do mesmo ingrediente esperam a vez, em ordem fixa.
 * Sem isso, duas transferências em sentidos opostos (A→B e B→A) travam uma à outra no Postgres
 * e ficam abortando e repetindo. Ingredientes diferentes continuam em paralelo.
 */
export async function lockStock(q: Queryable, est: string, by: { itemIds?: string[]; lotIds?: string[] }) {
  const ids = new Set(by.itemIds ?? []);
  if (by.lotIds?.length) {
    const { rows } = await q.query<{ item_id: string }>(
      "select distinct item_id from lots where establishment_id = $1 and id = any($2::uuid[])",
      [est, by.lotIds],
    );
    for (const r of rows) ids.add(r.item_id);
  }
  for (const id of [...ids].sort()) {
    await q.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`stock:${id}`]);
  }
}

export async function registerMovement(db: Db, ctx: MovementContext, input: MovementInput): Promise<MovementResult> {
  if (!can(ctx.role, MOVEMENT_PERMISSION[input.type])) {
    throw forbidden(
      input.type === "adjustment"
        ? "Só gerentes e administradores podem ajustar saldos."
        : "Você não tem permissão para registrar esta movimentação.",
    );
  }
  return db.tx(async (q) => {
    const replay = await claimRequest<MovementResult>(q, ctx, input.clientRequestId);
    if (replay) return replay;
    await lockStock(q, ctx.establishmentId, "itemId" in input ? { itemIds: [input.itemId] } : { lotIds: [input.lotId] });
    const result = await apply(q, ctx, input);
    await storeResponse(q, ctx, input.clientRequestId, result);
    return result;
  });
}

async function apply(q: Queryable, ctx: MovementContext, input: MovementInput): Promise<MovementResult> {
  const est = ctx.establishmentId;
  const groupId = uuid();

  switch (input.type) {
    case "entry": {
      const item = await loadItem(q, est, input.itemId);
      const location = await loadLocation(q, est, input.locationId);
      const factor = await unitFactor(q, item, input.unit);
      const qty = toMilli(input.quantity * factor);
      if (qty <= 0) throw new HttpError(422, "validation", "Quantidade pequena demais.");
      const todayStr = await today(q, est);
      const received = input.receivedAt ?? todayStr;
      if (received > addDays(todayStr, 1)) {
        throw new HttpError(422, "validation", "A data de entrada não pode estar no futuro.");
      }
      let expires: string | null = input.expiresAt === undefined ? null : input.expiresAt;
      if (input.expiresAt === undefined && item.shelf_life_days != null) expires = addDays(received, item.shelf_life_days);
      if (expires && expires < received) {
        throw new HttpError(422, "validation", "A validade não pode ser anterior à data de entrada.");
      }
      const code = await nextLotCode(q, est);
      const lot = await q.query<{ id: string }>(
        `insert into lots (establishment_id, item_id, code, qr_token, received_qty, received_unit, received_qty_base,
            received_at, expires_at, supplier, supplier_lot, notes, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
        [
          est,
          item.id,
          code,
          randomToken(12),
          input.quantity,
          input.unit,
          fromMilli(qty),
          received,
          expires,
          input.supplier,
          input.supplierLot,
          input.notes,
          ctx.userId,
        ],
      );
      const lotId = lot.rows[0]!.id;
      await setBalance(q, est, lotId, location.id, qty);
      await insertMovement(q, ctx, groupId, {
        type: "entry",
        itemId: item.id,
        lotId,
        to: location.id,
        quantity: qty,
        delta: qty,
        inputQuantity: input.quantity,
        inputUnit: input.unit,
        balanceAfter: qty,
        notes: input.notes,
      });
      const totals = await itemTotals(q, est, item.id, location.id);
      return {
        groupId,
        type: "entry",
        item: { id: item.id, name: item.name, baseUnit: item.base_unit },
        lines: [{ lotId, lotCode: code, expiresAt: expires, quantity: fromMilli(qty), fromLocation: null, toLocation: locLabel(location) }],
        locationTotal: totals.atLocation,
        locationName: locLabel(location),
        itemTotal: totals.total,
        message: `Lote ${code} criado em ${locLabel(location)}.`,
      };
    }

    case "withdrawal":
    case "loss": {
      const item = await loadItem(q, est, input.itemId);
      const location = await loadLocation(q, est, input.locationId);
      const factor = await unitFactor(q, item, input.unit);
      const qty = toMilli(input.quantity * factor);
      if (qty <= 0) throw new HttpError(422, "validation", "Quantidade pequena demais.");
      // Retirada é para uso: nunca pega lote vencido. Perda pode (é justamente como se descarta o vencido).
      const allocs = await allocate(q, est, item, location, qty, input.lotId, factor, input.unit, {
        today: await today(q, est),
        blockExpired: input.type === "withdrawal",
        skipExpired: input.type === "withdrawal",
      });
      for (const a of allocs) {
        await setBalance(q, est, a.lotId, location.id, a.remaining);
        await insertMovement(q, ctx, groupId, {
          type: input.type,
          itemId: item.id,
          lotId: a.lotId,
          from: location.id,
          quantity: a.take,
          delta: -a.take,
          inputQuantity: Math.round((fromMilli(a.take) / factor) * 1000) / 1000,
          inputUnit: input.unit,
          balanceAfter: a.remaining,
          reason: input.type === "loss" ? input.reason : null,
          notes: input.notes,
        });
      }
      const totals = await itemTotals(q, est, item.id, location.id);
      return {
        groupId,
        type: input.type,
        item: { id: item.id, name: item.name, baseUnit: item.base_unit },
        lines: allocs.map((a) => ({
          lotId: a.lotId,
          lotCode: a.lotCode,
          expiresAt: a.expiresAt,
          quantity: fromMilli(a.take),
          fromLocation: locLabel(location),
          toLocation: null,
        })),
        locationTotal: totals.atLocation,
        locationName: locLabel(location),
        itemTotal: totals.total,
        message: `${fmtQty(input.quantity, input.unit)} de ${item.name} ${input.type === "loss" ? "baixados como perda" : "retirados"} de ${locLabel(location)}.`,
      };
    }

    case "transfer": {
      if (input.fromLocationId === input.toLocationId) {
        throw new HttpError(422, "validation", "Escolha um destino diferente da origem.");
      }
      const item = await loadItem(q, est, input.itemId);
      const from = await loadLocation(q, est, input.fromLocationId, "Local de origem");
      const to = await loadLocation(q, est, input.toLocationId, "Local de destino");
      const factor = await unitFactor(q, item, input.unit);
      const qty = toMilli(input.quantity * factor);
      if (qty <= 0) throw new HttpError(422, "validation", "Quantidade pequena demais.");
      // Na escolha automática, vencidos ficam de fora; escolhendo o lote, dá para levá-lo (ex.: para descarte).
      const allocs = await allocate(q, est, item, from, qty, input.lotId, factor, input.unit, {
        today: await today(q, est),
        skipExpired: true,
      });
      // Os dois lados acontecem na mesma transação: não existe transferência registrada só de um lado.
      for (const a of allocs) {
        await setBalance(q, est, a.lotId, from.id, a.remaining);
        await addBalance(q, est, a.lotId, to.id, a.take);
        await insertMovement(q, ctx, groupId, {
          type: "transfer",
          itemId: item.id,
          lotId: a.lotId,
          toLotId: a.lotId,
          from: from.id,
          to: to.id,
          quantity: a.take,
          delta: 0,
          inputQuantity: Math.round((fromMilli(a.take) / factor) * 1000) / 1000,
          inputUnit: input.unit,
          balanceAfter: a.remaining,
          notes: input.notes,
        });
      }
      const totals = await itemTotals(q, est, item.id, to.id);
      return {
        groupId,
        type: "transfer",
        item: { id: item.id, name: item.name, baseUnit: item.base_unit },
        lines: allocs.map((a) => ({
          lotId: a.lotId,
          lotCode: a.lotCode,
          expiresAt: a.expiresAt,
          quantity: fromMilli(a.take),
          fromLocation: locLabel(from),
          toLocation: locLabel(to),
        })),
        locationTotal: totals.atLocation,
        locationName: locLabel(to),
        itemTotal: totals.total,
        message: `${fmtQty(input.quantity, input.unit)} de ${item.name} levados de ${locLabel(from)} para ${locLabel(to)}.`,
      };
    }

    case "open": {
      const location = await loadLocation(q, est, input.locationId);
      const lotRes = await q.query<{
        id: string;
        code: string;
        item_id: string;
        expires_at: string | null;
        opened_at: string | null;
        received_at: string;
        received_unit: string;
        supplier: string | null;
        supplier_lot: string | null;
      }>(
        `select id, code, item_id, expires_at, opened_at, received_at, received_unit, supplier, supplier_lot
           from lots where establishment_id = $1 and id = $2 for update`,
        [est, input.lotId],
      );
      const lot = lotRes.rows[0];
      if (!lot) throw notFound("Lote não encontrado.");
      if (lot.opened_at) throw conflict("already_open", `O lote ${lot.code} já está aberto.`);
      const item = await loadItem(q, est, lot.item_id);
      const bal = await q.query<{ quantity: number }>(
        "select quantity from lot_balances where lot_id = $1 and location_id = $2 for update",
        [lot.id, location.id],
      );
      const have = toMilli(bal.rows[0]?.quantity ?? 0);
      if (have <= 0) throw conflict("insufficient_stock", `O lote ${lot.code} não tem saldo em ${locLabel(location)}.`);
      const unit = input.unit ?? item.base_unit;
      const factor = await unitFactor(q, item, unit);
      const qty = input.quantity ? toMilli(input.quantity * factor) : have;
      if (qty <= 0) throw new HttpError(422, "validation", "Quantidade pequena demais.");
      if (qty > have) {
        throw conflict(
          "insufficient_stock",
          `Só há ${fmtQty(fromMilli(have), item.base_unit)} do lote ${lot.code} em ${locLabel(location)}.`,
          { available: fromMilli(have) },
        );
      }
      const now = await today(q, est);
      let newExpiry = lot.expires_at;
      if (input.expiresAt !== undefined) newExpiry = input.expiresAt;
      else if (item.opened_shelf_life_days != null) {
        const after = addDays(now, item.opened_shelf_life_days);
        newExpiry = !lot.expires_at || after < lot.expires_at ? after : lot.expires_at;
      }
      const others = await q.query<{ other: number }>(
        "select coalesce(sum(quantity), 0) as other from lot_balances where lot_id = $1 and location_id <> $2",
        [lot.id, location.id],
      );
      const wholeLot = qty === have && toMilli(others.rows[0]?.other ?? 0) === 0;
      let openedLotId = lot.id;
      let openedCode = lot.code;
      if (wholeLot) {
        await q.query("update lots set opened_at = now(), expires_at = $2 where id = $1", [lot.id, newExpiry]);
      } else {
        // Abertura parcial: a parte aberta vira um lote filho, com a própria validade e o próprio QR.
        openedCode = await nextLotCode(q, est);
        const child = await q.query<{ id: string }>(
          `insert into lots (establishment_id, item_id, parent_lot_id, code, qr_token, received_qty, received_unit,
              received_qty_base, received_at, expires_at, opened_at, supplier, supplier_lot, notes, created_by)
           values ($1,$2,$3,$4,$5,$6,$7,$6,$8,$9,now(),$10,$11,$12,$13) returning id`,
          [
            est,
            item.id,
            lot.id,
            openedCode,
            randomToken(12),
            fromMilli(qty),
            item.base_unit,
            lot.received_at,
            newExpiry,
            lot.supplier,
            lot.supplier_lot,
            `Aberto a partir do lote ${lot.code}`,
            ctx.userId,
          ],
        );
        openedLotId = child.rows[0]!.id;
        await setBalance(q, est, lot.id, location.id, have - qty);
        await setBalance(q, est, openedLotId, location.id, qty);
      }
      const expiryNote =
        newExpiry !== lot.expires_at ? `Validade após abertura: ${brDate(newExpiry)} (antes ${brDate(lot.expires_at)})` : null;
      await insertMovement(q, ctx, groupId, {
        type: "open",
        itemId: item.id,
        lotId: lot.id,
        toLotId: openedLotId,
        from: location.id,
        quantity: qty,
        delta: 0,
        inputQuantity: input.quantity ?? fromMilli(qty),
        inputUnit: unit,
        balanceAfter: wholeLot ? qty : have - qty,
        reason: expiryNote,
        notes: input.notes,
      });
      const totals = await itemTotals(q, est, item.id, location.id);
      return {
        groupId,
        type: "open",
        item: { id: item.id, name: item.name, baseUnit: item.base_unit },
        lines: [
          {
            lotId: openedLotId,
            lotCode: openedCode,
            expiresAt: newExpiry,
            quantity: fromMilli(qty),
            fromLocation: locLabel(location),
            toLocation: null,
          },
        ],
        locationTotal: totals.atLocation,
        locationName: locLabel(location),
        itemTotal: totals.total,
        message: wholeLot
          ? `Lote ${lot.code} marcado como aberto.`
          : `${fmtQty(fromMilli(qty), item.base_unit)} abertos do lote ${lot.code}: nova etiqueta ${openedCode}.`,
      };
    }

    case "adjustment": {
      const location = await loadLocation(q, est, input.locationId);
      const lotRes = await q.query<{ id: string; code: string; item_id: string; expires_at: string | null }>(
        "select id, code, item_id, expires_at from lots where establishment_id = $1 and id = $2",
        [est, input.lotId],
      );
      const lot = lotRes.rows[0];
      if (!lot) throw notFound("Lote não encontrado.");
      const item = await loadItem(q, est, lot.item_id);
      const factor = await unitFactor(q, item, input.unit);
      const bal = await q.query<{ quantity: number }>(
        "select quantity from lot_balances where lot_id = $1 and location_id = $2 for update",
        [lot.id, location.id],
      );
      const current = toMilli(bal.rows[0]?.quantity ?? 0);
      const target = toMilli(input.newQuantity * factor);
      const delta = target - current;
      if (delta === 0) throw conflict("no_change", "O saldo informado é igual ao saldo atual.");
      await setBalance(q, est, lot.id, location.id, target);
      await insertMovement(q, ctx, groupId, {
        type: "adjustment",
        itemId: item.id,
        lotId: lot.id,
        from: location.id,
        quantity: Math.abs(delta),
        delta,
        inputQuantity: input.newQuantity,
        inputUnit: input.unit,
        balanceAfter: target,
        countedQuantity: target,
        reason: input.reason,
        notes: input.notes,
      });
      const totals = await itemTotals(q, est, item.id, location.id);
      return {
        groupId,
        type: "adjustment",
        item: { id: item.id, name: item.name, baseUnit: item.base_unit },
        lines: [
          {
            lotId: lot.id,
            lotCode: lot.code,
            expiresAt: lot.expires_at,
            quantity: fromMilli(Math.abs(delta)),
            fromLocation: locLabel(location),
            toLocation: null,
          },
        ],
        locationTotal: totals.atLocation,
        locationName: locLabel(location),
        itemTotal: totals.total,
        message: `Saldo do lote ${lot.code} ajustado de ${fmtQty(fromMilli(current), item.base_unit)} para ${fmtQty(fromMilli(target), item.base_unit)}.`,
      };
    }
  }
}

export { ADJUSTMENT_REASONS };

/** 2026-12-06 → 06/12/2026, para textos gravados no histórico. */
function brDate(d: string | null | undefined): string {
  return d ? d.split("-").reverse().join("/") : "sem validade";
}
