// Requer Postgres real (TEST_DATABASE_URL); PGlite executa uma transação por vez.
import { describe, expect, it } from "vitest";
import { rid, setup, signup } from "./helpers.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("concorrência no Postgres", () => {
  it("vinte retiradas simultâneas nunca deixam o saldo negativo", async () => {
    const { app, db } = await setup(url);
    const { c } = await signup(app, "Paralela");
    const eid = (await c.post("/api/establishments", { name: "Concorrência" })).data.id;
    const p = (s: string) => `/api/e/${eid}${s}`;
    const loc = (await c.post(p("/locations"), { type: "freezer" })).data.id;
    const item = (await c.post(p("/items"), { name: "Frango", baseUnit: "pct" })).data.id;
    for (const exp of ["2099-01-01", "2099-02-01"]) {
      await c.post(p("/movements"), { type: "entry", clientRequestId: rid(), itemId: item, locationId: loc, quantity: 5, unit: "pct", expiresAt: exp });
    }
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        c.post(p("/movements"), { type: "withdrawal", clientRequestId: rid(), itemId: item, locationId: loc, quantity: 1, unit: "pct" }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(10);
    expect(results.filter((r) => r.status === 409)).toHaveLength(10);
    const detail = await c.get(p(`/items/${item}`));
    expect(detail.data.item.total).toBe(0);
    const sum = await db.query<{ s: number }>(
      "select coalesce(sum(delta), 0) as s from movements where item_id = $1",
      [item],
    );
    expect(sum.rows[0]!.s).toBe(0);
    await db.close();
  });

  it("transferências cruzadas simultâneas preservam o total", async () => {
    const { app, db } = await setup(url);
    const { c } = await signup(app, "Cruzada");
    const eid = (await c.post("/api/establishments", { name: "Cruzada" })).data.id;
    const p = (s: string) => `/api/e/${eid}${s}`;
    const a = (await c.post(p("/locations"), { type: "freezer" })).data.id;
    const b = (await c.post(p("/locations"), { type: "fridge" })).data.id;
    const item = (await c.post(p("/items"), { name: "Leite", baseUnit: "L" })).data.id;
    await c.post(p("/movements"), { type: "entry", clientRequestId: rid(), itemId: item, locationId: a, quantity: 30, unit: "L" });
    await c.post(p("/movements"), { type: "entry", clientRequestId: rid(), itemId: item, locationId: b, quantity: 30, unit: "L" });
    await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        c.post(p("/movements"), {
          type: "transfer",
          clientRequestId: rid(),
          itemId: item,
          fromLocationId: i % 2 ? a : b,
          toLocationId: i % 2 ? b : a,
          quantity: 2,
          unit: "L",
        }),
      ),
    );
    const detail = await c.get(p(`/items/${item}`));
    expect(detail.data.item.total).toBe(60);
    await db.close();
  });
});
