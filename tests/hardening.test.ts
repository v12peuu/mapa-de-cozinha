import { beforeAll, describe, expect, it } from "vitest";
import { client, rid, setup, signup, type App, type Client } from "./helpers.js";

let app: App;
let admin: Client;
let adminEmail: string;
let eid: string;
let shelf: string;
let item: string;

const p = (path: string) => `/api/e/${eid}${path}`;
const daysFromToday = (n: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

beforeAll(async () => {
  ({ app } = await setup());
  ({ c: admin, email: adminEmail } = await signup(app, "Rui Admin"));
  eid = (await admin.post("/api/establishments", { name: "Cozinha Segura" })).data.id;
  shelf = (await admin.post(p("/locations"), { type: "shelf", name: "Prateleira" })).data.id;
  item = (await admin.post(p("/items"), { name: "Leite", category: "Laticínios", baseUnit: "L" })).data.id;
});

describe("validade na retirada", () => {
  let expiredLot: string;
  let goodLot: string;

  beforeAll(async () => {
    const a = await admin.post(p("/movements"), {
      clientRequestId: rid(),
      type: "entry",
      itemId: item,
      locationId: shelf,
      quantity: 2,
      unit: "L",
      receivedAt: daysFromToday(-10),
      expiresAt: daysFromToday(-2),
    });
    expect(a.status).toBe(201);
    expiredLot = a.data.lines[0].lotId;
    const b = await admin.post(p("/movements"), {
      clientRequestId: rid(),
      type: "entry",
      itemId: item,
      locationId: shelf,
      quantity: 3,
      unit: "L",
      expiresAt: daysFromToday(5),
    });
    goodLot = b.data.lines[0].lotId;
  });

  it("a retirada automática pula o lote vencido", async () => {
    const r = await admin.post(p("/movements"), {
      clientRequestId: rid(),
      type: "withdrawal",
      itemId: item,
      locationId: shelf,
      quantity: 1,
      unit: "L",
    });
    expect(r.status).toBe(201);
    expect(r.data.lines.map((l: { lotId: string }) => l.lotId)).toEqual([goodLot]);
  });

  it("não deixa retirar um lote vencido escolhido à mão", async () => {
    const r = await admin.post(p("/movements"), {
      clientRequestId: rid(),
      type: "withdrawal",
      itemId: item,
      locationId: shelf,
      lotId: expiredLot,
      quantity: 1,
      unit: "L",
    });
    expect(r.status).toBe(409);
    expect(r.data.error.code).toBe("expired_lot");
  });

  it("avisa que há vencido quando o válido não basta", async () => {
    const r = await admin.post(p("/movements"), {
      clientRequestId: rid(),
      type: "withdrawal",
      itemId: item,
      locationId: shelf,
      quantity: 4,
      unit: "L",
    });
    expect(r.status).toBe(409);
    expect(r.data.error.message).toMatch(/vencidos/);
  });

  it("a perda pode dar baixa no vencido", async () => {
    const r = await admin.post(p("/movements"), {
      clientRequestId: rid(),
      type: "loss",
      itemId: item,
      locationId: shelf,
      lotId: expiredLot,
      quantity: 2,
      unit: "L",
      reason: "Vencido",
    });
    expect(r.status).toBe(201);
  });

  it("recusa quantidade que arredonda para zero", async () => {
    const r = await admin.post(p("/movements"), {
      clientRequestId: rid(),
      type: "withdrawal",
      itemId: item,
      locationId: shelf,
      quantity: 0.0001,
      unit: "L",
    });
    expect(r.status).toBe(422);
  });

  it("recusa data impossível e entrada no futuro", async () => {
    const base = { type: "entry", itemId: item, locationId: shelf, quantity: 1, unit: "L" };
    expect((await admin.post(p("/movements"), { ...base, clientRequestId: rid(), expiresAt: "2026-02-31" })).status).toBe(422);
    expect((await admin.post(p("/movements"), { ...base, clientRequestId: rid(), receivedAt: daysFromToday(30) })).status).toBe(422);
  });
});

describe("contagem", () => {
  it("uma contagem nova substitui a divergência pendente anterior", async () => {
    const { c: staff, email } = await signup(app, "Edu Equipe");
    const inv = await admin.post(p("/invitations"), { email, role: "staff" });
    const token = String(inv.data.link).split("/").pop();
    expect((await staff.post(`/api/invitations/${token}/accept`)).status).toBe(200);

    const sheet = await staff.get(p(`/counts/sheet?locationId=${shelf}`));
    const line = sheet.data[0];
    const count = (counted: number) =>
      staff.post(p("/counts"), {
        clientRequestId: rid(),
        locationId: shelf,
        lines: [{ lotId: line.lotId, locationId: line.locationId, counted }],
      });
    expect((await count(line.expected - 1)).data.pending).toBe(1);
    expect((await count(line.expected - 1)).data.pending).toBe(1);
    const alerts = await admin.get(p("/alerts"));
    expect(alerts.data.divergences).toHaveLength(1);
  });
});

describe("proteções", () => {
  it("o identificador de envio de uma pessoa não devolve a resposta para outra", async () => {
    const id = rid();
    const body = { clientRequestId: id, type: "entry", itemId: item, locationId: shelf, quantity: 1, unit: "L" };
    expect((await admin.post(p("/movements"), body)).status).toBe(201);
    const { c: other, email } = await signup(app, "Gil Gerente");
    const inv = await admin.post(p("/invitations"), { email, role: "manager" });
    await other.post(`/api/invitations/${String(inv.data.link).split("/").pop()}/accept`);
    const replay = await other.post(p("/movements"), body);
    expect(replay.status).toBe(409);
  });

  it("um convite não pode ser aceito duas vezes", async () => {
    const { c: person, email } = await signup(app, "Lia");
    const inv = await admin.post(p("/invitations"), { email, role: "staff" });
    const token = String(inv.data.link).split("/").pop();
    const [a, b] = await Promise.all([
      person.post(`/api/invitations/${token}/accept`),
      person.post(`/api/invitations/${token}/accept`),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it("trocar a senha encerra as outras sessões", async () => {
    const other = client(app);
    expect((await other.post("/api/auth/login", { email: adminEmail, password: "senha-segura-1" })).status).toBe(200);
    expect((await other.get(p("/dashboard"))).status).toBe(200);
    const wrong = await admin.patch("/api/auth/me", { name: "Nome Novo", currentPassword: "errada", newPassword: "senha-nova-22" });
    expect(wrong.status).toBe(400);
    expect((await admin.get("/api/auth/me")).data.user.name).toBe("Rui Admin");
    const ok = await admin.patch("/api/auth/me", { currentPassword: "senha-segura-1", newPassword: "senha-nova-22" });
    expect(ok.status).toBe(200);
    expect((await other.get(p("/dashboard"))).status).toBe(401);
    expect((await admin.get(p("/dashboard"))).status).toBe(200);
  });

  it("bloqueia escrita de outra origem ou sem JSON de verdade", async () => {
    const send = (headers: Record<string, string>) =>
      app.request("/api/auth/login", { method: "POST", headers, body: JSON.stringify({ email: "x@y.com", password: "1" }) });
    expect((await send({ "content-type": "text/plain; application/json" })).status).toBe(400);
    expect((await send({ "content-type": "application/json", origin: "https://ataque.com", host: "app.com" })).status).toBe(403);
  });

  it("envia cabeçalhos de segurança", async () => {
    const r = await app.request("/api/health");
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
