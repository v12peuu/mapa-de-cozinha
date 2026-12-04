import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, signup, type App } from "./helpers.js";
import type { Db } from "../server/db/client.js";
import { handleCaktoEvent } from "../server/services/cakto.js";

let app: App;
let db: Db;

beforeAll(async () => {
  process.env.CAKTO_WEBHOOK_SECRET = "s";
  process.env.CAKTO_OFFER_MONTHLY = "oferta-mensal";
  ({ app, db } = await setup());
});

afterAll(() => {
  for (const k of ["CAKTO_WEBHOOK_SECRET", "CAKTO_OFFER_MONTHLY", "OWNER_EMAILS"]) delete process.env[k];
});

describe("painel do dono", () => {
  it("só o e-mail de OWNER_EMAILS entra; cliente comum recebe 404", async () => {
    const dono = await signup(app, "Pedro Dono");
    const cliente = await signup(app, "Cliente Comum");
    delete process.env.OWNER_EMAILS;
    // Sem a variável, ninguém é dono.
    expect((await dono.c.get("/api/owner/clients")).status).toBe(404);
    process.env.OWNER_EMAILS = ` outro@x.com , ${dono.email.toUpperCase()} `;
    expect((await cliente.c.get("/api/owner/clients")).status).toBe(404);
    expect((await cliente.c.post(`/api/owner/clients/${cliente.userId}/courtesy`, { on: true })).status).toBe(404);
    expect((await cliente.c.get("/api/auth/me")).data.user.isOwner).toBe(false);
    expect((await dono.c.get("/api/auth/me")).data.user.isOwner).toBe(true);

    const r = await dono.c.get("/api/owner/clients");
    expect(r.status).toBe(200);
    const me = r.data.find((x: { id: string }) => x.id === dono.userId);
    // A conta do dono vira cortesia sozinha e não pode perder a cortesia.
    expect(me).toMatchObject({ status: "courtesy", isSystemOwner: true });
    expect((await dono.c.post(`/api/owner/clients/${dono.userId}/courtesy`, { on: false })).status).toBe(409);
  });

  it("sem sessão, 401", async () => {
    const res = await app.request("/api/owner/clients");
    expect(res.status).toBe(401);
  });

  it("guarda nome, e-mail e telefone de quem pagou na Cakto e libera/tira cortesia", async () => {
    const dono = await signup(app, "Dono Dois");
    process.env.OWNER_EMAILS = dono.email;
    const cli = await signup(app, "Restaurante Bom");
    await cli.c.post("/api/establishments", { name: "Cozinha Boa", city: "Uberlândia" });
    const out = await db.tx((q) =>
      handleCaktoEvent(
        q,
        "purchase_approved",
        {
          id: "p1",
          callback: cli.userId,
          customer: { name: "Maria Pagadora", email: "maria@pag.com", phone: "5534999998888" },
          offer: { id: "oferta-mensal" },
          subscription: { id: "sub-1" },
        },
        {},
      ),
    );
    expect(out).toBe("applied");
    let row = (await dono.c.get("/api/owner/clients")).data.find((x: { id: string }) => x.id === cli.userId);
    expect(row).toMatchObject({
      status: "active",
      billingName: "Maria Pagadora",
      billingEmail: "maria@pag.com",
      billingPhone: "5534999998888",
    });
    expect(row.subscribedAt).toBeTruthy();
    expect(row.currentPeriodEnd).toBeTruthy();
    expect(row.establishments).toEqual([expect.objectContaining({ name: "Cozinha Boa", city: "Uberlândia", members: 1 })]);

    expect((await dono.c.post(`/api/owner/clients/${cli.userId}/courtesy`, { on: true, note: "parceiro" })).status).toBe(200);
    row = (await dono.c.get("/api/owner/clients")).data.find((x: { id: string }) => x.id === cli.userId);
    expect(row).toMatchObject({ status: "courtesy", courtesyNote: "parceiro" });
    expect((await cli.c.get("/api/billing")).data.status).toBe("courtesy");

    // Tirou a cortesia: volta a valer o que pagou na Cakto.
    expect((await dono.c.post(`/api/owner/clients/${cli.userId}/courtesy`, { on: false })).status).toBe(200);
    expect((await cli.c.get("/api/billing")).data.status).toBe("active");
  });

  it("tirar cortesia de quem nunca pagou volta ao teste", async () => {
    const dono = await signup(app, "Dono Tres");
    process.env.OWNER_EMAILS = dono.email;
    const cli = await signup(app, "Amigo");
    await cli.c.post("/api/establishments", { name: "Cozinha Amiga" });
    await dono.c.post(`/api/owner/clients/${cli.userId}/courtesy`, { on: true });
    expect((await cli.c.get("/api/billing")).data.status).toBe("courtesy");
    await dono.c.post(`/api/owner/clients/${cli.userId}/courtesy`, { on: false });
    expect((await cli.c.get("/api/billing")).data.status).toBe("trialing");
  });
});
