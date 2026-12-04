// Dados de demonstração para desenvolvimento: um bistrô com cozinha montada, estoque, alertas e histórico.
import type { Db, Queryable } from "./client.js";
import { hashPassword } from "../auth.js";
import { randomUUID } from "node:crypto";
import { createLocation } from "../routes/map.js";
import { registerMovement, type MovementContext, type MovementInput } from "../services/stock.js";
import { submitCount } from "../services/counts.js";
import type { Role, Unit } from "../../shared/domain.js";

export const DEMO_EMAIL = "demo@estocai.app";
export const DEMO_PASSWORD = "cozinha123";

function addDays(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function seedDemo(db: Db, opts: { force?: boolean } = {}): Promise<boolean> {
  const existing = await db.query<{ n: number }>("select count(*) as n from users");
  if (!opts.force && Number(existing.rows[0]?.n) > 0) return false;

  const hash = await hashPassword(DEMO_PASSWORD);
  const users: Record<string, string> = {};
  for (const [key, name, email] of [
    ["admin", "Marina Alves", DEMO_EMAIL],
    ["manager", "Carla Souza", "gerente@estocai.app"],
    ["staff", "João Lima", "equipe@estocai.app"],
  ] as const) {
    const { rows } = await db.query<{ id: string }>(
      "insert into users (email, name, password_hash) values ($1, $2, $3) on conflict do nothing returning id",
      [email, name, hash],
    );
    users[key] = rows[0]?.id ?? (await db.query<{ id: string }>("select id from users where email = $1", [email])).rows[0]!.id;
  }

  const est = (
    await db.query<{ id: string }>(
      `insert into establishments (name, kind, city, created_by, map_cols, map_rows, onboarding_step, expiry_warning_days)
       values ('Bistrô Aurora', 'Restaurante', 'Fortaleza', $1, 14, 10, 7, 3) returning id`,
      [users.admin],
    )
  ).rows[0]!.id;
  // Conta de demonstração nunca entra em modo consulta.
  await db.query(
    `insert into subscriptions (owner_id, status) values ($1, 'courtesy')
     on conflict (owner_id) do update set status = 'courtesy'`,
    [users.admin],
  );
  for (const role of ["admin", "manager", "staff"] as Role[]) {
    await db.query("insert into memberships (establishment_id, user_id, role) values ($1, $2, $3)", [est, users[role], role]);
  }

  const area = async (name: string, color: string, sort: number) =>
    (
      await db.query<{ id: string }>(
        "insert into areas (establishment_id, name, color, sort) values ($1, $2, $3, $4) returning id",
        [est, name, color, sort],
      )
    ).rows[0]!.id;
  const areas = {
    estoque: await area("Estoque", "#F2D16B", 0),
    fria: await area("Cozinha fria", "#7CC4E8", 1),
    quente: await area("Cozinha quente", "#F5A97F", 2),
    confeitaria: await area("Confeitaria", "#B79CF5", 3),
  };

  const loc = (q: Queryable, input: Parameters<typeof createLocation>[2]) => createLocation(q, est, input);
  const L = await db.tx(async (q) => ({
    despensa: await loc(q, { type: "dry_storage", name: "Despensa principal", areaId: areas.estoque, posX: 0, posZ: 0, sizeW: 3, sizeD: 1 }),
    enlatados: await loc(q, { type: "shelf", name: "Prateleira de enlatados", areaId: areas.estoque, posX: 0, posZ: 2, rot: 1 }),
    camara: await loc(q, { type: "cold_room", name: "Câmara fria", areaId: areas.estoque, posX: 0, posZ: 6, sizeW: 3, sizeD: 3 }),
    freezer1: await loc(q, { type: "freezer", name: "Freezer 1", areaId: areas.fria, posX: 5, posZ: 0 }),
    freezer2: await loc(q, { type: "freezer", name: "Freezer 2", areaId: areas.fria, posX: 7, posZ: 0 }),
    lacticinios: await loc(q, { type: "fridge", name: "Geladeira de laticínios", areaId: areas.fria, posX: 10, posZ: 0 }),
    horti: await loc(q, { type: "fridge", name: "Geladeira de hortifrúti", areaId: areas.fria, posX: 11, posZ: 0 }),
    preparo: await loc(q, { type: "counter", name: "Bancada de pré-preparo", areaId: areas.fria, posX: 6, posZ: 2, sizeW: 3 }),
    gaveta: await loc(q, { type: "drawer", name: "Gaveta da praça quente", areaId: areas.quente, posX: 5, posZ: 6 }),
    chapa: await loc(q, { type: "counter", name: "Bancada da chapa", areaId: areas.quente, posX: 8, posZ: 6 }),
    doces: await loc(q, { type: "shelf", name: "Prateleira de secos doces", areaId: areas.confeitaria, posX: 11, posZ: 8, sizeW: 2 }),
    confeitaria: await loc(q, { type: "fridge", name: "Geladeira da confeitaria", areaId: areas.confeitaria, posX: 13, posZ: 8 }),
  }));
  const C = await db.tx(async (q) => ({
    topo: await loc(q, { type: "compartment", parentId: L.lacticinios.id, name: "Prateleira de cima" }),
    meio: await loc(q, { type: "compartment", parentId: L.lacticinios.id, name: "Prateleira do meio" }),
    gavetaBaixo: await loc(q, { type: "compartment", parentId: L.lacticinios.id, name: "Gaveta de baixo" }),
    cestoA: await loc(q, { type: "compartment", parentId: L.freezer1.id, name: "Cesto A" }),
    cestoB: await loc(q, { type: "compartment", parentId: L.freezer1.id, name: "Cesto B" }),
  }));

  const item = async (
    name: string,
    category: string,
    unit: Unit,
    min: number | null,
    shelf: number | null,
    opened: number | null,
    units: Array<[Unit, number]> = [],
    allowed: string[] = [],
    notes: string | null = null,
  ) => {
    const id = (
      await db.query<{ id: string }>(
        `insert into items (establishment_id, name, category, base_unit, min_qty, shelf_life_days, opened_shelf_life_days, notes, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
        [est, name, category, unit, min, shelf, opened, notes, users.admin],
      )
    ).rows[0]!.id;
    for (const [u, f] of units) {
      await db.query("insert into item_units (establishment_id, item_id, unit, factor) values ($1,$2,$3,$4)", [est, id, u, f]);
    }
    for (const l of allowed) {
      await db.query("insert into item_locations (establishment_id, item_id, location_id) values ($1,$2,$3)", [est, id, l]);
    }
    return id;
  };

  const I = {
    frango: await item("Frango (peito)", "Aves", "pct", 20, 90, 2, [["cx", 12]], [L.freezer1.id, L.camara.id], "Pacotes de 1 kg"),
    carne: await item("Carne moída", "Carnes", "kg", 8, 60, 1, [], [L.freezer2.id]),
    salmao: await item("Salmão", "Peixes e frutos do mar", "kg", 4, 3, 1, [], [L.camara.id, L.gaveta.id]),
    mucarela: await item("Queijo muçarela", "Laticínios", "kg", 5, 30, 5, [["pct", 1]], [L.lacticinios.id]),
    leite: await item("Leite integral", "Laticínios", "L", 12, 90, 3, [["cx", 12]], [L.lacticinios.id]),
    creme: await item("Creme de leite", "Laticínios", "un", 24, 120, 2, [["cx", 27]], [L.lacticinios.id, L.confeitaria.id]),
    manteiga: await item("Manteiga", "Laticínios", "kg", 3, 60, 15, [], [L.lacticinios.id]),
    ovos: await item("Ovos", "Laticínios", "un", 60, 21, null, [["dz", 12], ["cx", 360]], [L.horti.id]),
    tomate: await item("Tomate", "Hortifrúti", "kg", 10, 7, null, [], [L.horti.id]),
    cebola: await item("Cebola", "Hortifrúti", "kg", 8, 20, null, [], [L.despensa.id]),
    arroz: await item("Arroz", "Secos", "kg", 20, 365, 90, [["saco", 5]], [L.despensa.id]),
    feijao: await item("Feijão carioca", "Secos", "kg", 10, 180, 60, [["saco", 1]], [L.despensa.id]),
    farinha: await item("Farinha de trigo", "Secos", "kg", 15, 120, 60, [["saco", 25]], [L.despensa.id, L.doces.id]),
    azeite: await item("Azeite extravirgem", "Molhos e temperos", "L", 3, 365, 90, [["garrafa", 0.5]], [L.enlatados.id]),
    tomatePelado: await item("Tomate pelado", "Secos", "lata", 12, 540, 3, [["cx", 24]], [L.enlatados.id]),
    chocolate: await item("Chocolate meio amargo", "Panificação", "kg", 2, 240, 120, [], [L.doces.id]),
    batata: await item("Batata palito congelada", "Congelados", "kg", 10, 180, 1, [["pct", 2.5]], [L.freezer2.id]),
  };

  const ctx = (role: Role): MovementContext => ({ establishmentId: est, userId: users[role]!, role });
  const mv = (role: Role, input: Omit<MovementInput, "clientRequestId">) =>
    registerMovement(db, ctx(role), { ...input, clientRequestId: randomUUID() } as MovementInput);

  const entry = (
    itemId: string,
    locationId: string,
    quantity: number,
    unit: Unit,
    expires: number,
    received: number,
    supplier: string | null = null,
  ) =>
    mv("admin", {
      type: "entry",
      itemId,
      locationId,
      quantity,
      unit,
      expiresAt: addDays(expires),
      receivedAt: addDays(received),
      supplier,
      notes: null,
    } as MovementInput);

  await entry(I.frango, C.cestoA.id, 2, "cx", 75, -6, "Avícola Serra Verde");
  await entry(I.frango, C.cestoB.id, 14, "pct", 40, -20, "Avícola Serra Verde");
  await entry(I.carne, L.freezer2.id, 12, "kg", 50, -4, "Frigorífico Boi Bom");
  await entry(I.batata, L.freezer2.id, 8, "pct", 150, -12, "Distribuidora Polar");
  await entry(I.salmao, L.camara.id, 6, "kg", 1, -2, "Pescados do Porto");
  await entry(I.mucarela, C.meio.id, 6, "kg", 2, -10, "Laticínios Aurora");
  await entry(I.mucarela, C.meio.id, 4, "kg", 22, -1, "Laticínios Aurora");
  await entry(I.leite, C.topo.id, 2, "cx", 60, -3, "Laticínios Aurora");
  const creme = await entry(I.creme, C.gavetaBaixo.id, 1, "cx", -1, -40, "Laticínios Aurora");
  await entry(I.creme, L.confeitaria.id, 18, "un", 70, -5, "Laticínios Aurora");
  await entry(I.manteiga, C.topo.id, 1, "kg", 40, -8);
  await entry(I.ovos, L.horti.id, 10, "dz", 12, -2, "Granja Feliz");
  await entry(I.tomate, L.horti.id, 6, "kg", 3, -2, "Ceasa");
  await entry(I.cebola, L.despensa.id, 12, "kg", 15, -5, "Ceasa");
  await entry(I.arroz, L.despensa.id, 6, "saco", 300, -15, "Atacadão");
  await entry(I.feijao, L.despensa.id, 12, "saco", 150, -15, "Atacadão");
  await entry(I.farinha, L.despensa.id, 1, "saco", 100, -9, "Moinho Dourado");
  await entry(I.azeite, L.enlatados.id, 4, "garrafa", 280, -30);
  await entry(I.tomatePelado, L.enlatados.id, 1, "cx", 400, -30, "Atacadão");
  await entry(I.chocolate, L.doces.id, 3, "kg", 200, -25);

  // Rotina do turno
  await mv("staff", { type: "withdrawal", itemId: I.frango, locationId: C.cestoB.id, quantity: 4, unit: "pct" } as MovementInput);
  await mv("staff", { type: "transfer", itemId: I.salmao, fromLocationId: L.camara.id, toLocationId: L.gaveta.id, quantity: 2, unit: "kg" } as MovementInput);
  await mv("staff", { type: "withdrawal", itemId: I.tomate, locationId: L.horti.id, quantity: 2, unit: "kg" } as MovementInput);
  await mv("staff", { type: "loss", itemId: I.tomate, locationId: L.horti.id, quantity: 0.5, unit: "kg", reason: "Estragado" } as MovementInput);
  await mv("manager", { type: "transfer", itemId: I.carne, fromLocationId: L.freezer2.id, toLocationId: L.gaveta.id, quantity: 3, unit: "kg" } as MovementInput);
  await mv("staff", { type: "withdrawal", itemId: I.arroz, locationId: L.despensa.id, quantity: 8, unit: "kg" } as MovementInput);
  const leite = await db.query<{ id: string }>("select id from lots where item_id = $1 limit 1", [I.leite]);
  await mv("staff", { type: "open", lotId: leite.rows[0]!.id, locationId: C.topo.id, quantity: 1, unit: "L" } as MovementInput);
  await mv("staff", { type: "withdrawal", itemId: I.azeite, locationId: L.enlatados.id, quantity: 0.5, unit: "L" } as MovementInput);
  await mv("manager", { type: "withdrawal", itemId: I.chocolate, locationId: L.doces.id, quantity: 1.2, unit: "kg" } as MovementInput);
  await mv("staff", { type: "withdrawal", itemId: I.ovos, locationId: L.horti.id, quantity: 3, unit: "dz" } as MovementInput);

  // Contagem do funcionário com divergência pendente para o gerente revisar
  const mucarelaLots = await db.query<{ id: string }>("select id from lots where item_id = $1 order by expires_at", [I.mucarela]);
  await submitCount(db, ctx("staff"), {
    clientRequestId: randomUUID(),
    locationId: L.lacticinios.id,
    lines: [
      { lotId: mucarelaLots.rows[0]!.id, locationId: C.meio.id, counted: 5.2 },
      { lotId: mucarelaLots.rows[1]!.id, locationId: C.meio.id, counted: 4 },
      { lotId: creme.lines[0]!.lotId, locationId: C.gavetaBaixo.id, counted: 27 },
    ],
    applyDivergences: false,
    reason: null,
    notes: null,
  });

  // Espalha o histórico de demonstração pelos últimos dias (apenas na semente; o app nunca altera movimentações).
  await db.tx(async (q) => {
    await q.query("alter table movements disable trigger movements_append_only");
    await q.query(
      `with ordered as (select id, row_number() over (order by created_at, id) as rn, count(*) over () as total
                          from movements where establishment_id = $1)
       update movements m set created_at = now() - ((ordered.total - ordered.rn) * interval '3 hours 17 minutes') - interval '20 minutes'
         from ordered where ordered.id = m.id`,
      [est],
    );
    await q.query("alter table movements enable trigger movements_append_only");
  });
  return true;
}
