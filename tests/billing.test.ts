import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { setup, signup, type App } from "./helpers.js";
import type { Db } from "../server/db/client.js";

let app: App;
let db: Db;

beforeAll(async () => {
  ({ app, db } = await setup());
});

afterEach(() => {
  delete process.env.BILLING_ENFORCED;
});

describe("plano e assinatura", () => {
  it("começa em teste grátis de 14 dias e mostra o plano", async () => {
    const { c } = await signup(app, "Dono Plano");
    const r = await c.get("/api/billing");
    expect(r.status).toBe(200);
    expect(r.data.status).toBe("trialing");
    expect(r.data.trialDaysLeft).toBe(14);
    expect(r.data.establishmentLimit).toBe(3);
    expect(r.data.priceCents).toBe(14900);
    expect(r.data.writable).toBe(true);
  });

  it("limita a 3 estabelecimentos e libera mais com extra", async () => {
    const { c, userId } = await signup(app, "Dono Limite");
    for (let i = 1; i <= 3; i++) expect((await c.post("/api/establishments", { name: `Cozinha ${i}` })).status).toBe(201);
    const blocked = await c.post("/api/establishments", { name: "Cozinha 4" });
    expect(blocked.status).toBe(402);
    expect(blocked.data.error.code).toBe("plan_limit");
    await db.query("update subscriptions set extra_establishments = 1 where owner_id = $1", [userId]);
    expect((await c.post("/api/establishments", { name: "Cozinha 4" })).status).toBe(201);
    expect((await c.get("/api/billing")).data.priceCents).toBe(14900 + 3900);
  });

  it("modo consulta quando o teste acaba, só com BILLING_ENFORCED", async () => {
    const { c, userId } = await signup(app, "Dono Vencido");
    const eid = (await c.post("/api/establishments", { name: "Cozinha Vencida" })).data.id;
    await db.query("update subscriptions set trial_ends_at = now() - interval '1 day' where owner_id = $1", [userId]);

    // Sem a chave ligada, nada trava.
    expect((await c.post(`/api/e/${eid}/areas`, { name: "Estoque" })).status).toBe(201);

    process.env.BILLING_ENFORCED = "1";
    const info = await c.get(`/api/e/${eid}`);
    expect(info.status).toBe(200);
    expect(info.data.billing).toMatchObject({ ownerIsYou: true, readOnly: true });
    const write = await c.post(`/api/e/${eid}/areas`, { name: "Fria" });
    expect(write.status).toBe(402);
    expect(write.data.error.code).toBe("subscription_inactive");
    expect((await c.get(`/api/e/${eid}/areas`)).status).toBe(200);

    await db.query(
      "update subscriptions set status = 'active', current_period_end = now() + interval '30 days' where owner_id = $1",
      [userId],
    );
    expect((await c.post(`/api/e/${eid}/areas`, { name: "Fria" })).status).toBe(201);
  });
});
