import { useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  CalendarClock,
  ClipboardCheck,
  Maximize2,
  PackageMinus,
  Scale,
  ScanLine,
  Sparkles,
} from "lucide-react";
import { Button, Card, ErrorState, PageHeader, PageSkeleton, SectionTitle, Stat } from "@/components/ui";
import { EquipmentBadge } from "@/components/brand";
import { ItemRow, LotRow, MovementRow } from "@/components/rows";
import { useEst } from "@/lib/est-context";
import { useAreas, useDashboard, useLocations } from "@/lib/queries";
import { ALERT_META, alertCount, longDay, worstAlert } from "@/lib/format";
import { useMovementSheet } from "@/features/movements/MovementSheet";
import { KitchenMap } from "@/features/map/KitchenMap";
import { toEquipment } from "@/features/map/layout";
import { cn } from "@/lib/utils";
import { useMe } from "@/lib/queries";

function greeting() {
  const h = new Date().getHours();
  return h >= 5 && h < 12 ? "Bom dia" : h >= 12 && h < 18 ? "Boa tarde" : "Boa noite";
}

export function DashboardPage() {
  const { eid, est, can } = useEst();
  const me = useMe();
  const dash = useDashboard(eid);
  const locations = useLocations(eid);
  const areas = useAreas(eid);
  const navigate = useNavigate();
  const movement = useMovementSheet();
  const [onlyAlerts, setOnlyAlerts] = useState(false);

  const equipment = useMemo(() => toEquipment(locations.data ?? []), [locations.data]);
  const dimIds = useMemo(
    () => (onlyAlerts ? new Set(equipment.filter((e) => alertCount(e.stats) > 0).map((e) => e.id)) : null),
    [onlyAlerts, equipment],
  );

  if (dash.isLoading || locations.isLoading) return <PageSkeleton />;
  if (dash.error) return <ErrorState error={dash.error} onRetry={() => dash.refetch()} />;
  const d = dash.data!;
  const a = d.alerts;
  const attention = a.expired.length + a.soon.length + a.low.length + a.divergences.length;
  const firstExpiring = [...a.expired, ...a.soon].slice(0, 6);
  const alertLocations = equipment
    .filter((e) => alertCount(e.stats) > 0)
    .sort((x, y) => alertCount(y.stats) - alertCount(x.stats));
  const firstName = me.data?.user?.name?.split(" ")[0] ?? "";

  return (
    <div>
      <PageHeader
        eyebrow={longDay()}
        title={
          <>
            {greeting()}, {firstName}.
          </>
        }
        subtitle={
          attention ? (
            <>
              <b className="text-ink">{attention}</b> {attention === 1 ? "ponto precisa" : "pontos precisam"} de atenção em {est.name}.
            </>
          ) : (
            <>Nada pendente em {est.name}. Tudo em dia.</>
          )
        }
        actions={
          <div className="hidden gap-2 sm:flex">
            <Button variant="outline" icon={<ArrowDownToLine className="size-4" />} onClick={() => movement.open({ type: "entry" })}>
              Entrada
            </Button>
            <Button variant="dark" icon={<ArrowUpFromLine className="size-4" />} onClick={() => movement.open({ type: "withdrawal" })}>
              Retirada
            </Button>
          </div>
        }
      />

      {est.onboardingStep < 7 && can("settings.manage") && (
        <Link
          to="/e/$eid/configurar"
          params={{ eid }}
          className="mb-5 flex items-center gap-4 rounded-3xl bg-ink p-4 text-paper transition hover:bg-ink-2 animate-rise"
        >
          <span className="flex size-12 items-center justify-center rounded-2xl bg-lime text-ink">
            <Sparkles className="size-6" />
          </span>
          <div className="flex-1">
            <div className="font-display text-lg font-semibold">Continue a configuração da cozinha</div>
            <div className="text-sm text-smoke">Passo {est.onboardingStep} de 6 · leva poucos minutos</div>
          </div>
          <ArrowRight className="size-5 text-lime" />
        </Link>
      )}

      {/* Ações rápidas no celular */}
      <div className="mb-5 grid grid-cols-4 gap-2 sm:hidden">
        {[
          { label: "Escanear", icon: <ScanLine className="size-6" />, onClick: () => navigate({ to: "/e/$eid/escanear", params: { eid } }), tone: "bg-lime text-ink" },
          { label: "Entrada", icon: <ArrowDownToLine className="size-6" />, onClick: () => movement.open({ type: "entry" }), tone: "bg-card border border-line" },
          { label: "Retirada", icon: <ArrowUpFromLine className="size-6" />, onClick: () => movement.open({ type: "withdrawal" }), tone: "bg-ink text-lime" },
          { label: "Contar", icon: <ClipboardCheck className="size-6" />, onClick: () => navigate({ to: "/e/$eid/contagem", params: { eid } }), tone: "bg-card border border-line" },
        ].map((q) => (
          <button key={q.label} onClick={q.onClick} className={cn("flex flex-col items-center gap-1.5 rounded-2xl py-3.5 text-[13px] font-semibold active:scale-95", q.tone)}>
            {q.icon}
            {q.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Vencidos"
          value={a.expired.length}
          hint={a.expired.length ? "retire do uso agora" : "nenhum lote vencido"}
          tone={a.expired.length ? "expired" : undefined}
          icon={<AlertTriangle className="size-4" />}
          onClick={() => navigate({ to: "/e/$eid/alertas", params: { eid }, search: { aba: "expired" } })}
        />
        <Stat
          label="Vencendo"
          value={a.soon.length}
          hint={`nos próximos ${est.expiryWarningDays} dias`}
          tone={a.soon.length ? "soon" : undefined}
          icon={<CalendarClock className="size-4" />}
          onClick={() => navigate({ to: "/e/$eid/alertas", params: { eid }, search: { aba: "soon" } })}
        />
        <Stat
          label="Abaixo do mínimo"
          value={a.low.length}
          hint={a.low.length ? "hora de repor" : "estoque suficiente"}
          tone={a.low.length ? "low" : undefined}
          icon={<PackageMinus className="size-4" />}
          onClick={() => navigate({ to: "/e/$eid/alertas", params: { eid }, search: { aba: "low" } })}
        />
        <Stat
          label="Divergências"
          value={a.divergences.length}
          hint={a.divergences.length ? "contagens para revisar" : "contagens conferidas"}
          tone={a.divergences.length ? "diverge" : undefined}
          icon={<Scale className="size-4" />}
          onClick={() => navigate({ to: "/e/$eid/alertas", params: { eid }, search: { aba: "diverge" } })}
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <section className="min-w-0">
          <SectionTitle
            action={
              <Link to="/e/$eid/mapa" params={{ eid }} className="flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink">
                <Maximize2 className="size-4" /> Abrir mapa
              </Link>
            }
          >
            Sua cozinha agora
          </SectionTitle>
          {equipment.length ? (
            <>
              <KitchenMap
                compact
                className="h-[380px] sm:h-[440px]"
                equipment={equipment}
                areas={areas.data ?? []}
                cols={est.mapCols}
                rows={est.mapRows}
                selectedId={null}
                dimIds={dimIds}
                onSelect={(id) => id && navigate({ to: "/e/$eid/locais/$locId", params: { eid, locId: id } })}
                toolbarExtra={
                  <button
                    onClick={() => setOnlyAlerts((v) => !v)}
                    className={cn(
                      "h-11 rounded-2xl px-3.5 text-sm font-semibold transition",
                      onlyAlerts ? "bg-expired text-white" : "bg-ink-3 text-paper hover:bg-ink-4",
                    )}
                  >
                    {onlyAlerts ? "Mostrando alertas" : "Só com alertas"}
                  </button>
                }
              />
              {alertLocations.length > 0 && (
                <div className="mt-3 flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                  {alertLocations.map((e) => {
                    const kind = worstAlert(e.stats)!;
                    return (
                      <Link
                        key={e.id}
                        to="/e/$eid/locais/$locId"
                        params={{ eid, locId: e.id }}
                        className="flex shrink-0 items-center gap-2 rounded-2xl border border-line bg-card py-2 pr-3 pl-2 text-sm font-semibold transition hover:border-ink-5"
                      >
                        <EquipmentBadge type={e.type} size="sm" />
                        {e.name}
                        <span className="rounded-full px-1.5 text-xs font-bold text-white" style={{ background: ALERT_META[kind].hex }}>
                          {alertCount(e.stats)}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <Card className="flex flex-col items-start gap-3 p-6">
              <div className="font-display text-xl font-semibold">Sua cozinha ainda não tem equipamentos</div>
              <p className="text-muted">Monte o mapa com as geladeiras, freezers e prateleiras que existem de verdade no seu restaurante.</p>
              {can("map.manage") && (
                <Link to="/e/$eid/mapa/editar" params={{ eid }}>
                  <Button>Montar o mapa</Button>
                </Link>
              )}
            </Card>
          )}
        </section>

        <section className="min-w-0 space-y-6">
          <Card className="p-4">
            <SectionTitle
              action={
                <Link to="/e/$eid/alertas" params={{ eid }} className="text-sm font-semibold text-muted hover:text-ink">
                  Ver todos
                </Link>
              }
            >
              Vence primeiro
            </SectionTitle>
            {firstExpiring.length ? (
              <div className="-mx-2">
                {firstExpiring.map((s) => (
                  <LotRow key={`${s.lotId}-${s.locationId}`} s={s} eid={eid} />
                ))}
              </div>
            ) : (
              <p className="py-4 text-[15px] text-muted">Nenhum lote vencido ou vencendo nos próximos {est.expiryWarningDays} dias.</p>
            )}
          </Card>
          <Card className="p-4">
            <SectionTitle>Abaixo do mínimo</SectionTitle>
            {a.low.length ? (
              <div className="space-y-2">
                {a.low.slice(0, 5).map((i) => (
                  <ItemRow key={i.id} item={{ ...i, units: [], locationIds: [] }} eid={eid} />
                ))}
              </div>
            ) : (
              <p className="py-4 text-[15px] text-muted">Todos os ingredientes com mínimo definido estão acima dele.</p>
            )}
          </Card>
        </section>
      </div>

      <section className="mt-6">
        <Card className="p-4 sm:p-5">
          <SectionTitle
            action={
              <Link to="/e/$eid/movimentacoes" params={{ eid }} className="text-sm font-semibold text-muted hover:text-ink">
                Histórico completo
              </Link>
            }
          >
            Movimentações recentes
          </SectionTitle>
          {d.recent.length ? (
            <div className="divide-y divide-line">
              {d.recent.map((m) => (
                <MovementRow key={m.id} m={m} eid={eid} />
              ))}
            </div>
          ) : (
            <p className="py-4 text-[15px] text-muted">Nenhuma movimentação ainda. Registre a primeira entrada para começar.</p>
          )}
        </Card>
      </section>
    </div>
  );
}
