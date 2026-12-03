import { beforeAll, describe, expect, it } from "vitest";
import { client, rid, setup, signup, type App, type Client } from "./helpers.js";
import type { Db } from "../server/db/client.js";

let app: App;
let db: Db;
let admin: Client;
let eid: string;
let freezer: string;
let fridge: string;
let shelf: string;
let frango: string;

beforeAll(async () => {
  ({ app, db } = await setup());
  ({ c: admin } = await signup(app, "Ana Admin"));
  const est = await admin.post("/api/establishments", { name: "Cantina Teste", kind: "Restaurante" });
  expect(est.status).toBe(201);
  eid = est.data.id;
});

const p = (path: string) => `/api/e/${eid}${path}`;

describe("autenticação", () => {
  it("recusa senha errada e aceita a certa", async () => {
    const c = client(app);
    await c.post("/api/auth/signup", { name: "Bia", email: "bia@teste.com", password: "12345678" });
    const anon = client(app);
    expect((await anon.post("/api/auth/login", { email: "bia@teste.com", password: "errada" })).status).toBe(401);
    expect((await anon.post("/api/auth/login", { email: "BIA@teste.com", password: "12345678" })).status).toBe(200);
    expect((await anon.get("/api/auth/me")).data.user.email).toBe("bia@teste.com");
  });

  it("redefine a senha com o link de recuperação", async () => {
    process.env.NODE_ENV = "development";
    const anon = client(app);
    const r = await anon.post("/api/auth/forgot", { email: "bia@teste.com" });
    process.env.NODE_ENV = "test";
    const token = String(r.data.devLink).split("/").pop();
    expect((await anon.post("/api/auth/reset", { token, password: "nova-senha-9" })).status).toBe(200);
    expect((await anon.post("/api/auth/reset", { token, password: "outra-senha-9" })).status).toBe(400);
    expect((await client(app).post("/api/auth/login", { email: "bia@teste.com", password: "nova-senha-9" })).status).toBe(200);
  });

  it("exige login nas rotas do estabelecimento", async () => {
    expect((await client(app).get(p("/dashboard"))).status).toBe(401);
  });
});

describe("montagem da cozinha", () => {
  it("cria área e equipamentos sem sobreposição", async () => {
    const area = await admin.post(p("/areas"), { name: "Cozinha fria" });
    expect(area.status).toBe(201);
    const f = await admin.post(p("/locations"), { type: "freezer", name: "Freezer 2", areaId: area.data.id });
    expect(f.status).toBe(201);
    expect(f.data.code).toBe("FRZ-01");
    freezer = f.data.id;
    const g = await admin.post(p("/locations"), { type: "fridge", name: "Geladeira", areaId: area.data.id });
    fridge = g.data.id;
    expect(g.data.posX).not.toBe(f.data.posX); // posicionado automaticamente em lugar livre
    const s = await admin.post(p("/locations"), { type: "shelf", name: "Prateleira seca", posX: 0, posZ: 5 });
    shelf = s.data.id;
    const overlap = await admin.patch(p(`/locations/${fridge}`), { posX: 0, posZ: 5 });
    expect(overlap.status).toBe(409);
    const outside = await admin.patch(p(`/locations/${fridge}`), { posX: 40, posZ: 0 });
    expect(outside.status).toBe(409);
    const moved = await admin.put(p("/layout"), {
      items: [{ id: fridge, posX: 10, posZ: 8, rot: 1, sizeW: 1, sizeD: 1 }],
    });
    expect(moved.status).toBe(200);
    const comp = await admin.post(p("/locations"), { type: "compartment", parentId: freezer, name: "Cesto A" });
    expect(comp.status).toBe(201);
    expect(comp.data.code).toBe("CMP-01");
  });

  it("cadastra ingrediente com conversão de embalagem", async () => {
    const r = await admin.post(p("/items"), {
      name: "Frango",
      category: "Aves",
      baseUnit: "pct",
      minQty: 20,
      shelfLifeDays: 90,
      openedShelfLifeDays: 2,
      units: [{ unit: "cx", factor: 12 }],
      locationIds: [freezer],
    });
    expect(r.status).toBe(201);
    frango = r.data.id;
    const dup = await admin.post(p("/items"), { name: "frango", baseUnit: "kg" });
    expect(dup.status).toBe(409);
  });
});

describe("movimentações", () => {
  let lotA: string;
  it("registra entrada criando lote e saldo", async () => {
    const r = await admin.post(p("/movements"), {
      type: "entry",
      clientRequestId: rid(),
      itemId: frango,
      locationId: freezer,
      quantity: 2,
      unit: "cx",
      expiresAt: "2099-01-10",
      supplier: "Avícola",
    });
    expect(r.status).toBe(201);
    expect(r.data.locationTotal).toBe(24);
    lotA = r.data.lines[0].lotId;
    const b = await admin.post(p("/movements"), {
      type: "entry",
      clientRequestId: rid(),
      itemId: frango,
      locationId: freezer,
      quantity: 6,
      unit: "pct",
      expiresAt: "2099-01-02",
    });
    expect(b.data.locationTotal).toBe(30);
  });

  it("retira primeiro o que vence primeiro e mostra o saldo", async () => {
    const r = await admin.post(p("/movements"), {
      type: "withdrawal",
      clientRequestId: rid(),
      itemId: frango,
      locationId: freezer,
      quantity: 10,
      unit: "pct",
    });
    expect(r.status).toBe(201);
    expect(r.data.locationTotal).toBe(20);
    expect(r.data.lines.map((l: { quantity: number }) => l.quantity)).toEqual([6, 4]);
    expect(r.data.lines[0].expiresAt).toBe("2099-01-02");
  });

  it("impede saldo negativo e informa quanto existe", async () => {
    const r = await admin.post(p("/movements"), {
      type: "withdrawal",
      clientRequestId: rid(),
      itemId: frango,
      locationId: freezer,
      quantity: 21,
      unit: "pct",
    });
    expect(r.status).toBe(409);
    expect(r.data.error.code).toBe("insufficient_stock");
    expect(r.data.error.message).toContain("Só há 20 pct");
    const total = await admin.get(p(`/items/${frango}`));
    expect(total.data.item.total).toBe(20);
  });

  it("é idempotente: o mesmo pedido enviado duas vezes vale uma vez", async () => {
    const id = rid();
    const body = { type: "withdrawal", clientRequestId: id, itemId: frango, locationId: freezer, quantity: 1, unit: "pct" };
    const [a, b] = await Promise.all([admin.post(p("/movements"), body), admin.post(p("/movements"), body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const item = await admin.get(p(`/items/${frango}`));
    expect(item.data.item.total).toBe(19);
  });

  it("transfere atualizando os dois lados na mesma operação", async () => {
    const r = await admin.post(p("/movements"), {
      type: "transfer",
      clientRequestId: rid(),
      itemId: frango,
      fromLocationId: freezer,
      toLocationId: fridge,
      quantity: 5,
      unit: "pct",
    });
    expect(r.status).toBe(201);
    expect(r.data.locationTotal).toBe(5);
    const item = await admin.get(p(`/items/${frango}`));
    expect(item.data.item.total).toBe(19);
    const byLoc = item.data.stock.reduce((acc: Record<string, number>, s: { locationId: string; quantity: number }) => {
      acc[s.locationId] = (acc[s.locationId] ?? 0) + s.quantity;
      return acc;
    }, {});
    expect(byLoc[freezer]).toBe(14);
    expect(byLoc[fridge]).toBe(5);
  });

  it("exige motivo na perda", async () => {
    const semMotivo = await admin.post(p("/movements"), {
      type: "loss",
      clientRequestId: rid(),
      itemId: frango,
      locationId: fridge,
      quantity: 1,
      unit: "pct",
      reason: "",
    });
    expect(semMotivo.status).toBe(422);
    const ok = await admin.post(p("/movements"), {
      type: "loss",
      clientRequestId: rid(),
      itemId: frango,
      locationId: fridge,
      quantity: 1,
      unit: "pct",
      reason: "Temperatura inadequada",
    });
    expect(ok.status).toBe(201);
  });

  it("abre parte de um lote criando uma etiqueta filha com validade de aberto", async () => {
    const r = await admin.post(p("/movements"), {
      type: "open",
      clientRequestId: rid(),
      lotId: lotA,
      locationId: freezer,
      quantity: 2,
      unit: "pct",
    });
    expect(r.status).toBe(201);
    const child = r.data.lines[0];
    expect(child.lotId).not.toBe(lotA);
    expect(child.quantity).toBe(2);
    const lot = await admin.get(p(`/lots/${child.lotId}`));
    expect(lot.data.lot.parentLotId).toBe(lotA);
    expect(lot.data.lot.openedAt).not.toBeNull();
    expect(lot.data.lot.daysLeft).toBe(2);
    const again = await admin.post(p("/movements"), {
      type: "open",
      clientRequestId: rid(),
      lotId: child.lotId,
      locationId: freezer,
    });
    expect(again.status).toBe(409);
  });

  it("ajuste exige justificativa e fica na trilha", async () => {
    const semMotivo = await admin.post(p("/movements"), {
      type: "adjustment",
      clientRequestId: rid(),
      lotId: lotA,
      locationId: freezer,
      newQuantity: 3,
      unit: "pct",
      reason: "",
    });
    expect(semMotivo.status).toBe(422);
    const r = await admin.post(p("/movements"), {
      type: "adjustment",
      clientRequestId: rid(),
      lotId: lotA,
      locationId: freezer,
      newQuantity: 10,
      unit: "pct",
      reason: "Contagem do fechamento",
    });
    expect(r.status).toBe(201);
    const hist = await admin.get(p(`/movements?type=adjustment`));
    expect(hist.data[0].reason).toBe("Contagem do fechamento");
    expect(hist.data[0].userName).toBe("Ana Admin");
  });

  it("não deixa alterar nem apagar a trilha, nem no banco", async () => {
    await expect(db.query("update movements set quantity = 0")).rejects.toThrow(/não pode ser alterada/);
    await expect(db.query("delete from movements")).rejects.toThrow(/não pode ser alterada/);
    await expect(
      db.query("update lot_balances set quantity = -1 where location_id = $1", [freezer]),
    ).rejects.toThrow();
  });

  it("histórico guarda responsável, local, tipo e quantidade", async () => {
    const r = await admin.get(p(`/movements?locationId=${freezer}&limit=100`));
    const types = new Set(r.data.map((m: { type: string }) => m.type));
    expect([...types]).toEqual(expect.arrayContaining(["entry", "withdrawal", "transfer", "open", "adjustment"]));
    const w = r.data.find((m: { type: string }) => m.type === "withdrawal");
    expect(w.userName).toBe("Ana Admin");
    expect(w.fromLocation).toContain("Freezer 2");
    expect(w.quantity).toBeGreaterThan(0);
  });

  it("não remove local com estoque", async () => {
    expect((await admin.del(p(`/locations/${freezer}`))).status).toBe(409);
    expect((await admin.del(p(`/locations/${shelf}`))).status).toBe(200);
  });
});

describe("papéis e contagem", () => {
  let staff: Client;
  let staffEmail: string;
  it("convida um funcionário que aceita com o próprio e-mail", async () => {
    const s = await signup(app, "Caio Equipe");
    staff = s.c;
    staffEmail = s.email;
    const inv = await admin.post(p("/invitations"), { email: staffEmail, role: "staff" });
    expect(inv.status).toBe(201);
    const token = String(inv.data.link).split("/").pop();
    const outsider = await signup(app, "Outra Pessoa");
    expect((await outsider.c.post(`/api/invitations/${token}/accept`)).status).toBe(403);
    expect((await staff.post(`/api/invitations/${token}/accept`)).status).toBe(200);
    expect((await staff.get(p("/dashboard"))).status).toBe(200);
  });

  it("funcionário registra retirada mas não ajusta nem monta o mapa", async () => {
    const ok = await staff.post(p("/movements"), {
      type: "withdrawal",
      clientRequestId: rid(),
      itemId: frango,
      locationId: freezer,
      quantity: 1,
      unit: "pct",
    });
    expect(ok.status).toBe(201);
    const lots = await staff.get(p(`/items/${frango}`));
    const lot = lots.data.stock[0];
    const adj = await staff.post(p("/movements"), {
      type: "adjustment",
      clientRequestId: rid(),
      lotId: lot.lotId,
      locationId: lot.locationId,
      newQuantity: 99,
      unit: "pct",
      reason: "quero",
    });
    expect(adj.status).toBe(403);
    expect((await staff.post(p("/locations"), { type: "fridge" })).status).toBe(403);
    expect((await staff.post(p("/items"), { name: "Sal", baseUnit: "kg" })).status).toBe(403);
  });

  it("contagem do funcionário vira divergência pendente que o gerente resolve", async () => {
    const sheet = await staff.get(p(`/counts/sheet?locationId=${freezer}`));
    expect(sheet.status).toBe(200);
    const line = sheet.data[0];
    const count = await staff.post(p("/counts"), {
      clientRequestId: rid(),
      locationId: freezer,
      lines: [{ lotId: line.lotId, locationId: line.locationId, counted: line.expected - 1 }],
    });
    expect(count.status).toBe(201);
    expect(count.data.pending).toBe(1);
    const alerts = await admin.get(p("/alerts"));
    expect(alerts.data.divergences).toHaveLength(1);
    const map = await admin.get(p("/locations"));
    expect(map.data.find((l: { id: string }) => l.id === freezer).stats.divergences).toBe(1);
    const div = alerts.data.divergences[0];
    expect((await staff.post(p(`/divergences/${div.id}/resolve`), { action: "apply", reason: "eu acho" })).status).toBe(403);
    const before = (await admin.get(p(`/items/${frango}`))).data.item.total;
    const res = await admin.post(p(`/divergences/${div.id}/resolve`), { action: "apply", reason: "Conferido na câmera" });
    expect(res.status).toBe(200);
    const after = (await admin.get(p(`/items/${frango}`))).data.item.total;
    expect(after).toBe(before - 1);
    expect((await admin.get(p("/alerts"))).data.divergences).toHaveLength(0);
  });

  it("não deixa remover o último administrador", async () => {
    const me = await admin.get("/api/auth/me");
    const r = await admin.patch(p(`/members/${me.data.user.id}`), { role: "staff" });
    expect(r.status).toBe(409);
  });
});

describe("isolamento entre estabelecimentos", () => {
  it("outro cliente não vê nem usa dados deste estabelecimento", async () => {
    const other = await signup(app, "Rival");
    const own = await other.c.post("/api/establishments", { name: "Outro Restaurante" });
    const oid = own.data.id;
    expect((await other.c.get(p("/dashboard"))).status).toBe(404);
    expect((await other.c.get(p(`/locations/${freezer}`))).status).toBe(404);
    // Tenta usar o freezer e o item deste restaurante dentro do próprio estabelecimento
    const item = await other.c.post(`/api/e/${oid}/items`, { name: "Frango", baseUnit: "pct" });
    const r = await other.c.post(`/api/e/${oid}/movements`, {
      type: "entry",
      clientRequestId: rid(),
      itemId: item.data.id,
      locationId: freezer,
      quantity: 1,
      unit: "pct",
    });
    expect(r.status).toBe(404);
    const r2 = await other.c.post(`/api/e/${oid}/movements`, {
      type: "withdrawal",
      clientRequestId: rid(),
      itemId: frango,
      locationId: freezer,
      quantity: 1,
      unit: "pct",
    });
    expect(r2.status).toBe(404);
    // QR Code de outro estabelecimento não resolve
    const loc = await admin.get(p(`/locations/${freezer}`));
    expect((await other.c.get(`/api/qr/${loc.data.location.qrToken}`)).status).toBe(404);
    expect((await admin.get(`/api/qr/${loc.data.location.qrToken}`)).data).toMatchObject({ kind: "location", id: freezer });
    expect((await client(app).get(`/api/qr/${loc.data.location.qrToken}`)).status).toBe(401);
  });

  it("o banco recusa referências cruzadas mesmo sem passar pela API", async () => {
    const { rows } = await db.query<{ id: string }>("select id from establishments where name = 'Outro Restaurante'");
    await expect(
      db.query("insert into item_locations (establishment_id, item_id, location_id) values ($1, $2, $3)", [
        rows[0]!.id,
        frango,
        freezer,
      ]),
    ).rejects.toThrow();
  });
});
