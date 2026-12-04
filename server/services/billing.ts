import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../http.js";
import { HttpError } from "../http.js";
import type { Queryable } from "../db/client.js";
import { PLAN, type SubscriptionStatus } from "../../shared/domain.js";
import { caktoConfigured, checkoutLinks } from "./cakto.js";

/**
 * Assinatura do Estocaí. A conta que paga é a de quem criou o estabelecimento (establishments.created_by).
 * O limite de estabelecimentos vale sempre. O modo consulta (só leitura quando o teste acaba sem pagamento)
 * liga sozinho quando a Cakto está configurada (ou à força com BILLING_ENFORCED=1; BILLING_ENFORCED=0 desliga).
 */
export const billingEnforced = () => {
  const flag = process.env.BILLING_ENFORCED?.trim();
  if (flag === "1") return true;
  if (flag === "0") return false;
  // Com a Cakto configurada já existe como pagar: o modo consulta liga sozinho.
  return caktoConfigured();
};

interface SubscriptionRow {
  status: SubscriptionStatus;
  trial_ends_at: Date | string;
  current_period_end: Date | string | null;
  billing_cycle: "monthly" | "yearly";
  extra_establishments: number;
}

const DAY = 24 * 3600 * 1000;
const toDate = (v: Date | string | null) => (v == null ? null : v instanceof Date ? v : new Date(v));

/** Cria a assinatura em teste grátis na primeira vez que a conta é usada como dona. */
export async function ensureSubscription(q: Queryable, ownerId: string): Promise<SubscriptionRow> {
  await q.query(
    `insert into subscriptions (owner_id, trial_ends_at) values ($1, now() + make_interval(days => $2))
     on conflict (owner_id) do nothing`,
    [ownerId, PLAN.trialDays],
  );
  const { rows } = await q.query<SubscriptionRow>(
    "select status, trial_ends_at, current_period_end, billing_cycle, extra_establishments from subscriptions where owner_id = $1",
    [ownerId],
  );
  return rows[0]!;
}

/** Se a conta pode registrar coisas novas (fora do modo consulta). */
export function isWritable(sub: SubscriptionRow, now = Date.now()): boolean {
  const grace = PLAN.graceDays * DAY;
  const periodEnd = toDate(sub.current_period_end)?.getTime();
  switch (sub.status) {
    case "courtesy":
      return true;
    case "trialing":
      return toDate(sub.trial_ends_at)!.getTime() > now;
    case "active":
    case "past_due":
      return periodEnd == null || periodEnd + grace > now;
    case "canceled":
      // Cancelou: usa até o fim do período que já pagou.
      return periodEnd != null && periodEnd > now;
  }
}

export function establishmentLimit(sub: SubscriptionRow) {
  return PLAN.includedEstablishments + sub.extra_establishments;
}

export async function ownedEstablishments(q: Queryable, ownerId: string) {
  const { rows } = await q.query<{ n: number }>(
    "select count(*)::int as n from establishments where created_by = $1",
    [ownerId],
  );
  return rows[0]!.n;
}

/** Resumo da assinatura de uma conta, para a tela de plano e os avisos. */
export async function accountSummary(q: Queryable, ownerId: string) {
  const sub = await ensureSubscription(q, ownerId);
  const used = await ownedEstablishments(q, ownerId);
  const trialEnds = toDate(sub.trial_ends_at)!;
  const periodEnd = toDate(sub.current_period_end);
  const writable = isWritable(sub);
  const cycleCents = (monthly: number, yearly: number) => (sub.billing_cycle === "yearly" ? yearly : monthly);
  return {
    plan: PLAN.name,
    status: sub.status,
    billingCycle: sub.billing_cycle,
    trialEndsAt: trialEnds.toISOString(),
    trialDaysLeft: sub.status === "trialing" ? Math.max(0, Math.ceil((trialEnds.getTime() - Date.now()) / DAY)) : null,
    currentPeriodEnd: periodEnd?.toISOString() ?? null,
    includedEstablishments: PLAN.includedEstablishments,
    extraEstablishments: sub.extra_establishments,
    establishmentLimit: establishmentLimit(sub),
    establishmentsUsed: used,
    priceCents:
      cycleCents(PLAN.monthlyCents, PLAN.yearlyCents) +
      sub.extra_establishments * cycleCents(PLAN.extraEstablishmentMonthlyCents, PLAN.extraEstablishmentYearlyCents),
    writable,
    readOnly: billingEnforced() && !writable,
    enforced: billingEnforced(),
    checkout: checkoutLinks(ownerId),
  };
}

export type AccountSummary = Awaited<ReturnType<typeof accountSummary>>;

/** Antes de criar um estabelecimento: respeita o limite do plano da conta. */
export async function assertCanCreateEstablishment(q: Queryable, ownerId: string) {
  // Trava a linha da assinatura para dois cadastros simultâneos não passarem do limite.
  await ensureSubscription(q, ownerId);
  const { rows } = await q.query<SubscriptionRow>(
    "select status, trial_ends_at, current_period_end, billing_cycle, extra_establishments from subscriptions where owner_id = $1 for update",
    [ownerId],
  );
  const sub = rows[0]!;
  const limit = establishmentLimit(sub);
  const used = await ownedEstablishments(q, ownerId);
  if (used >= limit) {
    throw new HttpError(
      402,
      "plan_limit",
      `Seu plano inclui ${limit} estabelecimentos e você já tem ${used}. Para abrir mais um, adicione um estabelecimento extra em Ajustes › Plano.`,
      { limit, used },
    );
  }
  if (billingEnforced() && !isWritable(sub)) {
    throw new HttpError(402, "subscription_inactive", "Sua assinatura não está ativa. Regularize em Ajustes › Plano para abrir um novo estabelecimento.");
  }
}

/** Situação da assinatura do dono do estabelecimento (usada pelos avisos de toda a equipe). */
export async function establishmentBilling(q: Queryable, establishmentId: string, userId: string) {
  const { rows } = await q.query<{ created_by: string | null }>("select created_by from establishments where id = $1", [
    establishmentId,
  ]);
  const ownerId = rows[0]?.created_by ?? null;
  if (!ownerId) return { ownerIsYou: false, status: "courtesy" as SubscriptionStatus, writable: true, readOnly: false, trialDaysLeft: null };
  const s = await accountSummary(q, ownerId);
  return { ownerIsYou: ownerId === userId, status: s.status, writable: s.writable, readOnly: s.readOnly, trialDaysLeft: s.trialDaysLeft };
}

/** Modo consulta: com a assinatura do dono vencida, a equipe só lê. Vale para toda escrita dentro do estabelecimento. */
export const requireWritableTenant: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (billingEnforced() && !["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const b = await establishmentBilling(c.var.db, c.var.tenant.establishmentId, c.var.user.id);
    if (!b.writable) {
      throw new HttpError(
        402,
        "subscription_inactive",
        b.ownerIsYou
          ? "Seu teste grátis ou sua assinatura acabou. Assine em Ajustes › Plano para voltar a registrar."
          : "A assinatura deste estabelecimento está pendente. Avise o responsável pela conta. Você ainda pode consultar tudo.",
      );
    }
  }
  await next();
};
