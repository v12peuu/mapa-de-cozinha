// Leituras agregadas: saldos, status de validade, estoque baixo, alertas por local e painel.
import type { Queryable } from "../db/client.js";

/** CTE com a data de hoje no fuso do estabelecimento e a janela de alerta de validade. */
const TODAY = `est as (
  select (now() at time zone timezone)::date as today, expiry_warning_days as warn
    from establishments where id = $1
)`;

const EXPIRY = `case
  when l.expires_at is null then 'none'
  when l.expires_at < est.today then 'expired'
  when l.expires_at <= est.today + est.warn then 'soon'
  else 'ok' end`;

export interface StockLine {
  lotId: string;
  lotCode: string;
  lotQrToken: string;
  itemId: string;
  itemName: string;
  category: string;
  baseUnit: string;
  quantity: number;
  expiresAt: string | null;
  openedAt: string | null;
  receivedAt: string;
  supplier: string | null;
  status: "expired" | "soon" | "ok" | "none";
  daysLeft: number | null;
  locationId: string;
  locationName: string;
  equipmentId: string;
  equipmentName: string;
  equipmentType: string;
  areaId: string | null;
}

export async function stockLines(
  q: Queryable,
  est: string,
  filter: { equipmentId?: string; itemId?: string; lotId?: string; status?: string[] } = {},
): Promise<StockLine[]> {
  const params: unknown[] = [est];
  const conds: string[] = [];
  if (filter.equipmentId) {
    params.push(filter.equipmentId);
    conds.push(`coalesce(loc.parent_id, loc.id) = $${params.length}`);
  }
  if (filter.itemId) {
    params.push(filter.itemId);
    conds.push(`l.item_id = $${params.length}`);
  }
  if (filter.lotId) {
    params.push(filter.lotId);
    conds.push(`l.id = $${params.length}`);
  }
  const { rows } = await q.query<Record<string, unknown>>(
    `with ${TODAY}
     select l.id as lot_id, l.code as lot_code, l.qr_token as lot_qr_token, i.id as item_id, i.name as item_name, i.category, i.base_unit,
            b.quantity, l.expires_at, l.opened_at, l.received_at, l.supplier,
            ${EXPIRY} as status, (l.expires_at - est.today) as days_left,
            loc.id as location_id, loc.name as location_name,
            coalesce(par.id, loc.id) as equipment_id, coalesce(par.name, loc.name) as equipment_name,
            coalesce(par.type, loc.type) as equipment_type, coalesce(loc.area_id, par.area_id) as area_id
       from lot_balances b
       join lots l on l.id = b.lot_id
       join items i on i.id = l.item_id
       join locations loc on loc.id = b.location_id
       left join locations par on par.id = loc.parent_id
       cross join est
      where b.establishment_id = $1 and b.quantity > 0 ${conds.length ? "and " + conds.join(" and ") : ""}
      order by l.expires_at asc nulls last, i.name, l.code`,
    params,
  );
  const lines = rows.map((r) => ({
    lotId: r.lot_id as string,
    lotCode: r.lot_code as string,
    lotQrToken: r.lot_qr_token as string,
    itemId: r.item_id as string,
    itemName: r.item_name as string,
    category: r.category as string,
    baseUnit: r.base_unit as string,
    quantity: Number(r.quantity),
    expiresAt: (r.expires_at as string) ?? null,
    openedAt: r.opened_at ? new Date(r.opened_at as string).toISOString() : null,
    receivedAt: r.received_at as string,
    supplier: (r.supplier as string) ?? null,
    status: r.status as StockLine["status"],
    daysLeft: r.days_left == null ? null : Number(r.days_left),
    locationId: r.location_id as string,
    locationName: r.location_name as string,
    equipmentId: r.equipment_id as string,
    equipmentName: r.equipment_name as string,
    equipmentType: r.equipment_type as string,
    areaId: (r.area_id as string) ?? null,
  }));
  return filter.status?.length ? lines.filter((l) => filter.status!.includes(l.status)) : lines;
}

export interface ItemSummary {
  id: string;
  name: string;
  category: string;
  baseUnit: string;
  minQty: number | null;
  total: number;
  lotCount: number;
  locationCount: number;
  nextExpiry: string | null;
  expired: number;
  soon: number;
  low: boolean;
  shelfLifeDays: number | null;
  openedShelfLifeDays: number | null;
  notes: string | null;
}

export async function itemSummaries(q: Queryable, est: string, itemId?: string): Promise<ItemSummary[]> {
  const params: unknown[] = [est];
  if (itemId) params.push(itemId);
  const { rows } = await q.query<Record<string, unknown>>(
    `with ${TODAY},
     s as (
       select l.item_id, b.quantity, b.location_id, l.id as lot_id, l.expires_at, ${EXPIRY} as status
         from lot_balances b join lots l on l.id = b.lot_id cross join est
        where b.establishment_id = $1 and b.quantity > 0
     )
     select i.id, i.name, i.category, i.base_unit, i.min_qty, i.shelf_life_days, i.opened_shelf_life_days, i.notes,
            coalesce(sum(s.quantity), 0) as total,
            count(distinct s.lot_id) as lot_count,
            count(distinct s.location_id) as location_count,
            min(s.expires_at) as next_expiry,
            count(distinct s.lot_id) filter (where s.status = 'expired') as expired,
            count(distinct s.lot_id) filter (where s.status = 'soon') as soon
       from items i left join s on s.item_id = i.id
      where i.establishment_id = $1 and i.archived_at is null ${itemId ? "and i.id = $2" : ""}
      group by i.id
      order by i.name`,
    params,
  );
  return rows.map((r) => {
    const total = Number(r.total);
    const minQty = r.min_qty == null ? null : Number(r.min_qty);
    return {
      id: r.id as string,
      name: r.name as string,
      category: r.category as string,
      baseUnit: r.base_unit as string,
      minQty,
      total,
      lotCount: Number(r.lot_count),
      locationCount: Number(r.location_count),
      nextExpiry: (r.next_expiry as string) ?? null,
      expired: Number(r.expired),
      soon: Number(r.soon),
      low: minQty != null && minQty > 0 && total < minQty,
      shelfLifeDays: (r.shelf_life_days as number) ?? null,
      openedShelfLifeDays: (r.opened_shelf_life_days as number) ?? null,
      notes: (r.notes as string) ?? null,
    };
  });
}

export interface LocationStats {
  itemCount: number;
  lotCount: number;
  expired: number;
  soon: number;
  low: number;
  divergences: number;
}

/** Indicadores por equipamento (somando os compartimentos), usados no mapa e nas listas. */
export async function locationStats(q: Queryable, est: string): Promise<Record<string, LocationStats>> {
  const { rows } = await q.query<Record<string, unknown>>(
    `with ${TODAY},
     s as (
       select coalesce(loc.parent_id, loc.id) as equip_id, l.item_id, l.id as lot_id, ${EXPIRY} as status
         from lot_balances b join lots l on l.id = b.lot_id join locations loc on loc.id = b.location_id cross join est
        where b.establishment_id = $1 and b.quantity > 0
     ),
     totals as (
       select l.item_id, sum(b.quantity) as total
         from lot_balances b join lots l on l.id = b.lot_id where b.establishment_id = $1 group by l.item_id
     ),
     low as (
       select i.id from items i left join totals t on t.item_id = i.id
        where i.establishment_id = $1 and i.archived_at is null and i.min_qty > 0 and coalesce(t.total, 0) < i.min_qty
     ),
     low_at as (
       select distinct s.equip_id, s.item_id from s join low on low.id = s.item_id
       union
       select distinct coalesce(loc.parent_id, loc.id), il.item_id
         from item_locations il join low on low.id = il.item_id join locations loc on loc.id = il.location_id
     ),
     div as (
       select coalesce(loc.parent_id, loc.id) as equip_id, count(*) as n
         from count_entries ce join locations loc on loc.id = ce.location_id
        where ce.establishment_id = $1 and ce.status = 'pending' group by 1
     )
     select loc.id,
            (select count(distinct item_id) from s where s.equip_id = loc.id) as item_count,
            (select count(distinct lot_id) from s where s.equip_id = loc.id) as lot_count,
            (select count(distinct lot_id) from s where s.equip_id = loc.id and s.status = 'expired') as expired,
            (select count(distinct lot_id) from s where s.equip_id = loc.id and s.status = 'soon') as soon,
            (select count(*) from low_at where low_at.equip_id = loc.id) as low,
            coalesce((select n from div where div.equip_id = loc.id), 0) as divergences
       from locations loc
      where loc.establishment_id = $1 and loc.parent_id is null and loc.archived_at is null`,
    [est],
  );
  const out: Record<string, LocationStats> = {};
  for (const r of rows) {
    out[r.id as string] = {
      itemCount: Number(r.item_count),
      lotCount: Number(r.lot_count),
      expired: Number(r.expired),
      soon: Number(r.soon),
      low: Number(r.low),
      divergences: Number(r.divergences),
    };
  }
  return out;
}

export interface Divergence {
  id: string;
  itemId: string;
  itemName: string;
  lotId: string;
  lotCode: string;
  locationId: string;
  locationName: string;
  equipmentId: string;
  expected: number;
  counted: number;
  baseUnit: string;
  countedBy: string;
  createdAt: string;
}

export async function pendingDivergences(q: Queryable, est: string): Promise<Divergence[]> {
  const { rows } = await q.query<Record<string, unknown>>(
    `select ce.id, i.id as item_id, i.name as item_name, l.id as lot_id, l.code as lot_code, loc.id as location_id,
            case when par.id is null then loc.name else par.name || ' › ' || loc.name end as location_name,
            coalesce(par.id, loc.id) as equipment_id, ce.expected, ce.counted, i.base_unit, u.name as counted_by, ce.created_at
       from count_entries ce
       join items i on i.id = ce.item_id
       join lots l on l.id = ce.lot_id
       join locations loc on loc.id = ce.location_id
       left join locations par on par.id = loc.parent_id
       join count_sessions cs on cs.id = ce.count_session_id
       join users u on u.id = cs.created_by
      where ce.establishment_id = $1 and ce.status = 'pending'
      order by ce.created_at desc`,
    [est],
  );
  return rows.map((r) => ({
    id: r.id as string,
    itemId: r.item_id as string,
    itemName: r.item_name as string,
    lotId: r.lot_id as string,
    lotCode: r.lot_code as string,
    locationId: r.location_id as string,
    locationName: r.location_name as string,
    equipmentId: r.equipment_id as string,
    expected: Number(r.expected),
    counted: Number(r.counted),
    baseUnit: r.base_unit as string,
    countedBy: r.counted_by as string,
    createdAt: new Date(r.created_at as string).toISOString(),
  }));
}

export async function alerts(q: Queryable, est: string) {
  const [lines, items, divergences] = await Promise.all([
    stockLines(q, est, { status: ["expired", "soon"] }),
    itemSummaries(q, est),
    pendingDivergences(q, est),
  ]);
  return {
    expired: lines.filter((l) => l.status === "expired"),
    soon: lines.filter((l) => l.status === "soon"),
    low: items.filter((i) => i.low),
    divergences,
  };
}

export interface MovementView {
  id: string;
  groupId: string;
  type: string;
  itemId: string;
  itemName: string;
  baseUnit: string;
  lotId: string | null;
  lotCode: string | null;
  toLotId: string | null;
  toLotCode: string | null;
  fromLocationId: string | null;
  fromLocation: string | null;
  toLocationId: string | null;
  toLocation: string | null;
  quantity: number;
  delta: number;
  inputQuantity: number | null;
  inputUnit: string | null;
  balanceAfter: number | null;
  countedQuantity: number | null;
  reason: string | null;
  notes: string | null;
  userId: string;
  userName: string;
  createdAt: string;
}

export interface MovementFilter {
  type?: string;
  itemId?: string;
  lotId?: string;
  locationId?: string;
  userId?: string;
  since?: string;
  until?: string;
  before?: string;
  limit?: number;
}

export async function listMovements(q: Queryable, est: string, f: MovementFilter = {}): Promise<MovementView[]> {
  const params: unknown[] = [est];
  const conds: string[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (f.type) conds.push(`m.type = ${p(f.type)}`);
  if (f.itemId) conds.push(`m.item_id = ${p(f.itemId)}`);
  if (f.lotId) {
    const x = p(f.lotId);
    conds.push(`(m.lot_id = ${x} or m.to_lot_id = ${x})`);
  }
  if (f.locationId) {
    const x = p(f.locationId);
    conds.push(
      `(m.from_location_id in (select id from locations where id = ${x} or parent_id = ${x}) or m.to_location_id in (select id from locations where id = ${x} or parent_id = ${x}))`,
    );
  }
  if (f.userId) conds.push(`m.user_id = ${p(f.userId)}`);
  if (f.since) conds.push(`m.created_at >= ${p(f.since)}::timestamptz`);
  if (f.until) conds.push(`m.created_at < ${p(f.until)}::timestamptz`);
  if (f.before) conds.push(`m.created_at < ${p(f.before)}::timestamptz`);
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 1000);
  const { rows } = await q.query<Record<string, unknown>>(
    `select m.*, i.name as item_name, i.base_unit, l.code as lot_code, tl.code as to_lot_code, u.name as user_name,
            case when fp.id is null then fl.name else fp.name || ' › ' || fl.name end as from_name,
            case when tp.id is null then tlo.name else tp.name || ' › ' || tlo.name end as to_name
       from movements m
       join items i on i.id = m.item_id
       join users u on u.id = m.user_id
       left join lots l on l.id = m.lot_id
       left join lots tl on tl.id = m.to_lot_id
       left join locations fl on fl.id = m.from_location_id
       left join locations fp on fp.id = fl.parent_id
       left join locations tlo on tlo.id = m.to_location_id
       left join locations tp on tp.id = tlo.parent_id
      where m.establishment_id = $1 ${conds.length ? "and " + conds.join(" and ") : ""}
      order by m.created_at desc, m.id
      limit ${limit}`,
    params,
  );
  return rows.map((r) => ({
    id: r.id as string,
    groupId: r.group_id as string,
    type: r.type as string,
    itemId: r.item_id as string,
    itemName: r.item_name as string,
    baseUnit: r.base_unit as string,
    lotId: (r.lot_id as string) ?? null,
    lotCode: (r.lot_code as string) ?? null,
    toLotId: (r.to_lot_id as string) ?? null,
    toLotCode: (r.to_lot_code as string) ?? null,
    fromLocationId: (r.from_location_id as string) ?? null,
    fromLocation: (r.from_name as string) ?? null,
    toLocationId: (r.to_location_id as string) ?? null,
    toLocation: (r.to_name as string) ?? null,
    quantity: Number(r.quantity),
    delta: Number(r.delta),
    inputQuantity: r.input_quantity == null ? null : Number(r.input_quantity),
    inputUnit: (r.input_unit as string) ?? null,
    balanceAfter: r.balance_after == null ? null : Number(r.balance_after),
    countedQuantity: r.counted_quantity == null ? null : Number(r.counted_quantity),
    reason: (r.reason as string) ?? null,
    notes: (r.notes as string) ?? null,
    userId: r.user_id as string,
    userName: r.user_name as string,
    createdAt: new Date(r.created_at as string).toISOString(),
  }));
}
