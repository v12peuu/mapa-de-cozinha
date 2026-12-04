import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, signup, type App } from "./helpers.js";

let app: App;
const SECRET = "segredo-de-teste";

beforeAll(async () => {
  process.env.CAKTO_WEBHOOK_SECRET = SECRET;
  process.env.CAKTO_OFFER_MONTHLY = "oferta-mensal";
  process.env.CAKTO_OFFER_YEARLY = "oferta-anual";
  process.env.CAKTO_OFFER_EXTRA = "oferta-extra";
  ({ app } = await setup());
});

afterAll(() => {
  for (const k of ["CAKTO_WEBHOOK_SECRET", "CAKTO_OFFER_MONTHLY", "CAKTO_OFFER_YEARLY", "CAKTO_OFFER_EXTRA"]) delete process.env[k];
});

let seq = 0;
function order(over: Record<string, unknown> = {}) {
  seq += 1;
  return { id: `pedido-${seq}`, status: "paid", customer: { email: "x@x.com" }, offer: { id: "oferta-mensal" }, subscription: { id: "assin-1" }, ...over };
}

async function send(event: string, data: unknown, opts: { secret?: string; signed?: boolean } = {}) {
  const body = JSON.stringify({ secret: opts.signed ? undefined : (opts.secret ?? SECRET), event, data });
  const headers: Record<string, string> = { "content-type": "application/json", origin: "https://pay.cakto.com.br" };
  if (opts.signed) {
    const ts = String(Math.floor(Date.now() / 1000));
    headers["x-cakto-timestamp"] = ts;
    headers["x-cakto-signature"] = `v1=${createHmac("sha256", opts.secret ?? SECRET).update(`${ts}.${body}`).digest("hex")}`;
  }
  const res = await app.request("/api/webhooks/cakto", { method: "POST", headers, body });
  return { status: res.status, data: await res.json() };
}

describe("cobrança pela Cakto", () => {
  it("recusa aviso sem o segredo certo", async () => {
    expect((await send("purchase_approved", order(), { secret: "errado" })).status).toBe(401);
    expect((await send("purchase_approved", order(), { secret: "errado", signed: true })).status).toBe(401);
  });

  it("mostra os links de pagamento com o id da conta", async () => {
    const { c, userId } = await signup(app, "Dono Links");
    const b = (await c.get("/api/billing")).data;
    expect(b.enforced).toBe(true);
    expect(b.checkout.monthly).toBe(`https://pay.cakto.com.br/oferta-mensal?callback=${userId}`);
  });

  it("libera o plano no pagamento, ignora repetição e corta no reembolso", async () => {
    const { c, userId } = await signup(app, "Dono Pagante");
    const eid = (await c.post("/api/establishments", { name: "Cozinha Paga" })).data.id;
    const sub = { id: `assin-${userId}` };
    const paid = order({ callback: userId, subscription: sub });
    const r = await send("purchase_approved", paid, { signed: true });
    expect(r.status).toBe(200);
    expect(r.data.outcomes).toEqual(["applied"]);
    expect((await send("purchase_approved", paid, { signed: true })).data.outcomes).toEqual(["duplicate"]);
    let b = (await c.get("/api/billing")).data;
    expect(b.status).toBe("active");
    expect(b.writable).toBe(true);

    // Estabelecimento extra, achado pelo e-mail.
    const me = (await c.get("/api/auth/me")).data.user;
    await send("subscription_created", order({ customer: { email: me.email.toUpperCase() }, offer: { id: "oferta-extra" }, subscription: { id: `extra-${userId}` } }));
    b = (await c.get("/api/billing")).data;
    expect(b.establishmentLimit).toBe(4);

    await send("refund", order({ callback: userId, subscription: sub, status: "refunded" }));
    b = (await c.get("/api/billing")).data;
    expect(b.status).toBe("canceled");
    expect(b.readOnly).toBe(true);
    expect((await c.post(`/api/e/${eid}/areas`, { name: "Fria" })).status).toBe(402);
  });

  it("guarda avisos de clientes ou ofertas desconhecidos sem quebrar", async () => {
    expect((await send("purchase_approved", order({ customer: { email: "ninguem@x.com" } }))).data.outcomes).toEqual(["unknown_customer"]);
    expect((await send("purchase_approved", order({ offer: { id: "outra" } }))).data.outcomes).toEqual(["unknown_offer"]);
    expect((await send("pix_gerado", order())).data.outcomes).toEqual(["ignored"]);
  });
});
