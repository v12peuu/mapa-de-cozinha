import { Link } from "@tanstack/react-router";
import { CreditCard, Lock, Sparkles } from "lucide-react";
import { Card, Skeleton } from "@/components/ui";
import { useBilling } from "@/lib/queries";
import { useEst } from "@/lib/est-context";
import { PLAN, SUBSCRIPTION_STATUS_LABEL } from "@shared/domain";
import { cn } from "@/lib/utils";

export const money = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: cents % 100 ? 2 : 0 });

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "long" });

/** Faixa no topo: fim do teste chegando ou modo consulta. */
export function BillingBanner() {
  const { eid, est } = useEst();
  const b = est.billing;
  if (!b) return null;
  const toPlan = b.ownerIsYou ? (
    <Link to="/e/$eid/ajustes" params={{ eid }} hash="plano" className="font-semibold underline underline-offset-2">
      Ver plano
    </Link>
  ) : null;
  if (b.readOnly) {
    return (
      <div className="mb-5 flex items-start gap-3 rounded-2xl bg-expired-soft p-4 text-expired-ink">
        <Lock className="mt-0.5 size-5 shrink-0" />
        <div className="text-sm">
          <b>Modo consulta.</b>{" "}
          {b.ownerIsYou
            ? "Seu teste grátis ou sua assinatura acabou. Dá para ver tudo, mas para registrar de novo é preciso assinar. "
            : "A assinatura deste estabelecimento está pendente. Você pode consultar tudo; avise o responsável pela conta."}{" "}
          {toPlan}
        </div>
      </div>
    );
  }
  if (b.status === "trialing" && b.trialDaysLeft != null && b.trialDaysLeft <= 5 && b.ownerIsYou) {
    return (
      <div className="mb-5 flex items-start gap-3 rounded-2xl bg-soon-soft p-4 text-soon-ink">
        <Sparkles className="mt-0.5 size-5 shrink-0" />
        <div className="text-sm">
          {b.trialDaysLeft === 0
            ? "Seu teste grátis acaba hoje."
            : `Seu teste grátis acaba em ${b.trialDaysLeft} ${b.trialDaysLeft === 1 ? "dia" : "dias"}.`}{" "}
          {toPlan}
        </div>
      </div>
    );
  }
  return null;
}

/** Seção "Plano" em Ajustes, para quem é dono da conta. */
export function PlanSection() {
  const billing = useBilling();
  const b = billing.data;
  return (
    <Card id="plano" className="scroll-mt-24 p-4 sm:p-6">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-ink text-lime">
          <CreditCard className="size-5" />
        </span>
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight">Plano</h2>
          <p className="text-sm text-muted">Um plano só, com tudo liberado.</p>
        </div>
      </div>
      {!b ? (
        <Skeleton className="h-32" />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-2xl bg-paper-2 p-4">
            <div>
              <div className="text-sm text-muted">{b.plan}</div>
              <div className="font-display text-3xl font-semibold tracking-tight">
                {money(PLAN.monthlyCents)}
                <span className="text-base font-normal text-muted">/mês</span>
              </div>
              <div className="text-sm text-muted">ou {money(PLAN.yearlyCents)} por ano (2 meses grátis)</div>
            </div>
            <span
              className={cn(
                "rounded-full px-3 py-1 text-sm font-semibold",
                b.readOnly ? "bg-expired-soft text-expired-ink" : b.status === "trialing" ? "bg-soon-soft text-soon-ink" : "bg-lime-soft text-lime-deep",
              )}
            >
              {SUBSCRIPTION_STATUS_LABEL[b.status]}
            </span>
          </div>
          <ul className="space-y-1.5 text-sm">
            <li>✓ Mapa da cozinha, estoque, validades, contagens e QR Codes</li>
            <li>✓ Pessoas, equipamentos e itens sem limite</li>
            <li>
              ✓ Até {PLAN.includedEstablishments} estabelecimentos. Cada um a mais: {money(PLAN.extraEstablishmentMonthlyCents)}/mês
            </li>
          </ul>
          <div className="text-sm">
            Você usa <b>{b.establishmentsUsed}</b> de <b>{b.establishmentLimit}</b> estabelecimentos.
          </div>
          {b.status === "trialing" && (
            <div className="text-sm text-muted">
              {b.trialDaysLeft ? `Teste grátis até ${day(b.trialEndsAt)} (${b.trialDaysLeft} ${b.trialDaysLeft === 1 ? "dia" : "dias"}).` : "Seu teste grátis acabou."}
            </div>
          )}
          {b.currentPeriodEnd && b.status !== "trialing" && (
            <div className="text-sm text-muted">
              {b.status === "canceled" ? "Acesso até" : "Próxima cobrança em"} {day(b.currentPeriodEnd)}.
            </div>
          )}
          {b.status !== "courtesy" && b.checkout && (
            <div className="space-y-2">
              {b.status !== "active" && b.checkout.monthly && (
                <div className="flex flex-wrap gap-2">
                  <PayLink href={b.checkout.monthly} primary>
                    Assinar por {money(PLAN.monthlyCents)}/mês
                  </PayLink>
                  {b.checkout.yearly && <PayLink href={b.checkout.yearly}>Assinar anual por {money(PLAN.yearlyCents)}</PayLink>}
                </div>
              )}
              {b.status === "active" && b.checkout.extra && (
                <PayLink href={b.checkout.extra}>
                  Adicionar estabelecimento extra ({money(PLAN.extraEstablishmentMonthlyCents)}/mês)
                </PayLink>
              )}
              <p className="text-[13px] text-muted">
                Pagamento seguro pela Cakto, por Pix ou cartão. Use o mesmo e-mail da sua conta do Estocaí. Depois de pagar, o plano é liberado
                em instantes.
              </p>
            </div>
          )}
          {b.status !== "active" && b.status !== "courtesy" && !b.checkout && (
            <div className="rounded-xl border border-dashed border-line-strong p-3 text-sm text-muted">
              O pagamento por Pix ou cartão será liberado aqui em breve.
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function PayLink({ href, primary, children }: { href: string; primary?: boolean; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "inline-flex h-11 items-center rounded-xl px-4 text-sm font-semibold transition",
        primary ? "bg-ink text-lime hover:bg-ink-2" : "border border-line-strong bg-card hover:bg-paper-2",
      )}
    >
      {children}
    </a>
  );
}
