import { createHmac, timingSafeEqual } from "node:crypto";
import type { Queryable } from "../db/client.js";
import { PLAN } from "../../shared/domain.js";

/**
 * Integração com a Cakto (https://docs.cakto.com.br/conceitos/webhooks).
 * O cliente assina pelo link da oferta (https://pay.cakto.com.br/{oferta}?callback={id da conta}).
 * A Cakto avisa cada pagamento por webhook; aqui guardamos a assinatura e recalculamos o plano da conta.
 *
 * Variáveis de ambiente:
 *   CAKTO_WEBHOOK_SECRET  segredo do webhook (painel da Cakto > Integrações > Webhooks)
 *   CAKTO_OFFER_MONTHLY   id da oferta do plano mensal (R$ 149)
 *   CAKTO_OFFER_YEARLY    id da oferta do plano anual (R$ 1.490), opcional
 *   CAKTO_OFFER_EXTRA     id da oferta do estabelecimento extra (R$ 39/mês), opcional
 */
const env = (k: string) => process.env[k]?.trim() || null;

export const caktoOffers = () => ({
  monthly: env("CAKTO_OFFER_MONTHLY"),
  yearly: env("CAKTO_OFFER_YEARLY"),
  extra: env("CAKTO_OFFER_EXTRA"),
});

export const caktoConfigured = () => Boolean(env("CAKTO_WEBHOOK_SECRET") && caktoOffers().monthly);

/** Links de pagamento da conta. O callback leva o id da conta para o aviso voltar para a pessoa certa. */
export function checkoutLinks(ownerId: string) {
  if (!caktoConfigured()) return null;
  const o = caktoOffers();
  const link = (offer: string | null) => (offer ? `https://pay.cakto.com.br/${encodeURIComponent(offer)}?callback=${ownerId}` : null);
  return { monthly: link(o.monthly), yearly: link(o.yearly), extra: link(o.extra) };
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Confere que o aviso veio mesmo da Cakto: pela assinatura HMAC dos cabeçalhos (preferida)
 * ou, se ela não vier, pelo campo "secret" do corpo.
 */
export function verifyCakto(raw: string, headers: { signature?: string; timestamp?: string }, bodySecret: unknown, now = Date.now()) {
  const secret = env("CAKTO_WEBHOOK_SECRET");
  if (!secret) return false;
  if (headers.signature && headers.timestamp) {
    const ts = Number(headers.timestamp);
    if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 300) return false;
    const expected = createHmac("sha256", secret).update(`${headers.timestamp}.${raw}`).digest("hex");
    const given = headers.signature.replace(/^v1=/, "");
    return safeEqual(given, expected);
  }
  return typeof bodySecret === "string" && safeEqual(bodySecret, secret);
}

type Effect = "activate" | "late" | "cancel" | "revoke" | "ignore";

const EFFECT: Record<string, Effect> = {
  purchase_approved: "activate",
  subscription_created: "activate",
  subscription_renewed: "activate",
  subscription_resumed: "activate",
  subscription_late_recovered: "activate",
  subscription_late: "late",
  subscription_renewal_refused: "late",
  subscription_paused: "cancel",
  subscription_canceled: "cancel",
  refund: "revoke",
  chargeback: "revoke",
};

interface CaktoData {
  id?: string;
  status?: string;
  callback?: string | null;
  customer?: { name?: string | null; email?: string | null; phone?: string | null } | null;
  offer?: { id?: string | null } | null;
  subscription?: { id?: string | null; next_payment_date?: string | null } | null;
  subscription_period?: number | null;
  paidAt?: string | null;
}

const clean = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** Contato de quem pagou, como a Cakto manda (telefone só com dígitos, com DDI: 5511999999999). */
function customerContact(d: CaktoData) {
  const phone = clean(d.customer?.phone, 40)?.replace(/[^\d+]/g, "") || null;
  return { name: clean(d.customer?.name, 160), email: clean(d.customer?.email, 160), phone };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function findOwner(q: Queryable, d: CaktoData): Promise<string | null> {
  const cb = d.callback?.trim();
  if (cb && UUID_RE.test(cb)) {
    const { rows } = await q.query<{ id: string }>("select id from users where id = $1", [cb]);
    if (rows[0]) return rows[0].id;
  }
  const email = d.customer?.email?.trim();
  if (email) {
    const { rows } = await q.query<{ id: string }>("select id from users where lower(email) = lower($1)", [email]);
    if (rows[0]) return rows[0].id;
  }
  return null;
}

/** Processa um aviso da Cakto. Devolve o que aconteceu (fica registrado em billing_events). */
export async function handleCaktoEvent(q: Queryable, event: string, d: CaktoData, payload: unknown): Promise<string> {
  const dedupe = `${event}:${d.id ?? "-"}:${d.subscription?.id ?? "-"}:${d.subscription_period ?? "-"}`;
  const seen = await q.query("select 1 from billing_events where provider = 'cakto' and dedupe_key = $1", [dedupe]);
  if (seen.rows.length) return "duplicate";

  const record = async (outcome: string, ownerId: string | null = null) => {
    await q.query(
      `insert into billing_events (provider, dedupe_key, event, owner_id, outcome, payload)
       values ('cakto', $1, $2, $3, $4, $5::jsonb) on conflict do nothing`,
      [dedupe, event, ownerId, outcome, JSON.stringify(payload)],
    );
    return outcome;
  };

  const effect = EFFECT[event] ?? "ignore";
  if (effect === "ignore") return record("ignored");

  const offers = caktoOffers();
  const offerId = d.offer?.id ?? null;
  const kind = offerId && offerId === offers.extra ? "extra" : offerId && (offerId === offers.monthly || offerId === offers.yearly) ? "plan" : null;
  if (!kind) return record("unknown_offer");
  const cycle = offerId === offers.yearly ? "yearly" : "monthly";

  const ownerId = await findOwner(q, d);
  if (!ownerId) return record("unknown_customer");

  const contact = customerContact(d);
  const externalId = d.subscription?.id ?? d.id;
  if (!externalId) return record("missing_id", ownerId);

  if (effect === "activate") {
    const next = d.subscription?.next_payment_date ? new Date(d.subscription.next_payment_date) : null;
    const days = cycle === "yearly" ? 366 : 31;
    const paidUntil = next && !Number.isNaN(next.getTime()) ? next : new Date(Date.now() + days * 24 * 3600 * 1000);
    await q.query(
      `insert into provider_subscriptions (provider, external_id, owner_id, kind, cycle, status, paid_until, customer_email, customer_name, customer_phone)
       values ('cakto', $1, $2, $3, $4, 'active', $5, $6, $7, $8)
       on conflict (provider, external_id) do update
         set status = 'active', owner_id = excluded.owner_id, kind = excluded.kind, cycle = excluded.cycle,
             paid_until = greatest(provider_subscriptions.paid_until, excluded.paid_until),
             customer_email = coalesce(excluded.customer_email, provider_subscriptions.customer_email),
             customer_name = coalesce(excluded.customer_name, provider_subscriptions.customer_name),
             customer_phone = coalesce(excluded.customer_phone, provider_subscriptions.customer_phone), updated_at = now()`,
      [externalId, ownerId, kind, cycle, paidUntil.toISOString(), contact.email, contact.name, contact.phone],
    );
  } else {
    const status = effect === "late" ? "past_due" : "canceled";
    // Reembolso e chargeback cortam o acesso na hora; cancelamento mantém até o fim do que já foi pago.
    const updated = await q.query(
      `update provider_subscriptions
          set status = $3, paid_until = case when $4 then least(coalesce(paid_until, now()), now()) else paid_until end, updated_at = now()
        where provider = 'cakto' and external_id = $1 and owner_id = $2 returning 1`,
      [externalId, ownerId, status, effect === "revoke"],
    );
    if (!updated.rows.length) return record("unknown_subscription", ownerId);
  }

  await recomputeSubscription(q, ownerId);
  // Nome, e-mail e telefone de quem pagou, para o painel do dono.
  if (contact.name || contact.email || contact.phone) {
    await q.query(
      `update subscriptions set billing_name = coalesce($2, billing_name), billing_email = coalesce($3, billing_email),
              billing_phone = coalesce($4, billing_phone) where owner_id = $1`,
      [ownerId, contact.name, contact.email, contact.phone],
    );
  }
  return record("applied", ownerId);
}

/** Recalcula a assinatura da conta a partir das assinaturas da Cakto. */
export async function recomputeSubscription(q: Queryable, ownerId: string) {
  const { rows } = await q.query<{ kind: "plan" | "extra"; cycle: "monthly" | "yearly"; status: string; paid_until: Date | string | null }>(
    "select kind, cycle, status, paid_until from provider_subscriptions where owner_id = $1",
    [ownerId],
  );
  const now = Date.now();
  const grace = PLAN.graceDays * 24 * 3600 * 1000;
  const until = (v: Date | string | null) => (v ? new Date(v).getTime() : 0);
  const plans = rows.filter((r) => r.kind === "plan").sort((a, b) => until(b.paid_until) - until(a.paid_until));
  const extras = rows.filter((r) => r.kind === "extra" && r.status !== "canceled" && until(r.paid_until) + grace > now).length;
  const best = plans.find((p) => p.status === "active") ?? plans.find((p) => p.status === "past_due") ?? plans[0];
  if (!best) {
    await q.query("update subscriptions set extra_establishments = $2, updated_at = now() where owner_id = $1 and status <> 'courtesy'", [
      ownerId,
      extras,
    ]);
    return;
  }
  await q.query(
    `insert into subscriptions (owner_id, status, current_period_end, billing_cycle, extra_establishments, provider)
     values ($1, $2, $3, $4, $5, 'cakto')
     on conflict (owner_id) do update
       set status = case when subscriptions.status = 'courtesy' then 'courtesy' else excluded.status end,
           current_period_end = excluded.current_period_end, billing_cycle = excluded.billing_cycle,
           extra_establishments = excluded.extra_establishments, provider = 'cakto', updated_at = now()`,
    [ownerId, best.status, best.paid_until ? new Date(best.paid_until).toISOString() : null, best.cycle, extras],
  );
}
