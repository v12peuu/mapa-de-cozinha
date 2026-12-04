import { useMemo, useState } from "react";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronRight,
  ClipboardCheck,
  MoreHorizontal,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  Kbd,
  PageHeader,
  PageSkeleton,
  SectionTitle,
  Sheet,
  StatusPill,
} from "@/components/ui";
import { EquipmentBadge } from "@/components/brand";
import { LotRow, MovementRow } from "@/components/rows";
import { useEst } from "@/lib/est-context";
import { keys, useAreas, useLocation, useLocations } from "@/lib/queries";
import { api, errorMessage } from "@/lib/api";
import { alertCount, qty, worstAlert, plural } from "@/lib/format";
import { locationTypeLabel, type MovementType } from "@shared/domain";
import { QrCode as QrImage } from "@/features/qr/QrCode";
import { useMovementSheet, TYPE_UI } from "@/features/movements/MovementSheet";
import type { StockLine } from "@/lib/types";
import { cn } from "@/lib/utils";

export function LocationsPage() {
  const { eid, can } = useEst();
  const locations = useLocations(eid);
  const areas = useAreas(eid);
  const [q, setQ] = useState("");

  if (locations.isLoading) return <PageSkeleton />;
  const all = locations.data ?? [];
  const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const match = (s: string) => !q || norm(s).includes(norm(q));
  const equipment = all.filter((l) => !l.parentId);
  const groups = [...(areas.data ?? []).map((a) => ({ id: a.id as string | null, name: a.name, color: a.color })), { id: null, name: "Sem área", color: "#A9B4BE" }]
    .map((g) => ({
      ...g,
      items: equipment.filter(
        (e) => e.areaId === g.id && (match(`${e.name} ${e.code}`) || all.some((c) => c.parentId === e.id && match(`${c.name} ${c.code}`))),
      ),
    }))
    .filter((g) => g.items.length);

  return (
    <div>
      <PageHeader
        title="Equipamentos e locais"
        subtitle="Tudo onde algo pode ser guardado, com o que tem dentro e os alertas de cada lugar."
        actions={
          can("map.manage") && (
            <Link to="/e/$eid/mapa/editar" params={{ eid }}>
              <Button variant="dark" icon={<Plus className="size-4" />}>
                Adicionar
              </Button>
            </Link>
          )
        }
      />
      <label className="relative mb-5 block max-w-md">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-faint" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome ou código (ex.: GEL-01)" className="pl-11" />
      </label>
      {!equipment.length ? (
        <EmptyState
          icon={<Plus className="size-6" />}
          title="Nenhum local cadastrado"
          action={
            can("map.manage") && (
              <Link to="/e/$eid/mapa/editar" params={{ eid }}>
                <Button>Montar o mapa</Button>
              </Link>
            )
          }
        >
          Cadastre os equipamentos e áreas onde os ingredientes ficam guardados.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.id ?? "none"}>
              <div className="mb-2 flex items-center gap-2 font-mono text-[12px] font-bold tracking-[0.12em] uppercase" style={{ color: g.color === "#C8F135" ? "#456800" : undefined }}>
                <span className="size-2.5 rounded-full" style={{ background: g.color }} />
                <span className="text-ink-5">{g.name}</span>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {g.items.map((e) => {
                  const kids = all.filter((c) => c.parentId === e.id);
                  const kind = worstAlert(e.stats);
                  return (
                    <Link
                      key={e.id}
                      to="/e/$eid/locais/$locId"
                      params={{ eid, locId: e.id }}
                      className="group flex flex-col rounded-2xl border border-line bg-card p-4 transition hover:-translate-y-0.5 hover:shadow-float"
                    >
                      <div className="flex items-center gap-3">
                        <EquipmentBadge type={e.type} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold">{e.name}</div>
                          <div className="text-[13px] text-muted">
                            {locationTypeLabel(e.type)} · <span className="font-mono">{e.code}</span>
                          </div>
                        </div>
                        <ChevronRight className="size-5 text-faint transition group-hover:translate-x-0.5 group-hover:text-ink" />
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-paper-2 px-2 py-0.5 text-[12px] font-bold">{plural(e.stats?.itemCount ?? 0, "item", "itens")}</span>
                        {kids.length > 0 && (
                          <span className="rounded-full bg-paper-2 px-2 py-0.5 text-[12px] font-bold">{plural(kids.length, "compartimento", "compartimentos")}</span>
                        )}
                        {!!e.stats?.expired && <StatusPill kind="expired">{e.stats.expired}</StatusPill>}
                        {!!e.stats?.soon && <StatusPill kind="soon">{e.stats.soon}</StatusPill>}
                        {!!e.stats?.low && <StatusPill kind="low">{e.stats.low}</StatusPill>}
                        {!!e.stats?.divergences && <StatusPill kind="diverge">{e.stats.divergences}</StatusPill>}
                        {!kind && (e.stats?.itemCount ?? 0) > 0 && <StatusPill kind="ok" />}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ detalhe do local (destino do QR)

export function LocationPage() {
  const { locId } = useParams({ strict: false }) as { locId: string };
  const search = useSearch({ strict: false }) as { qr?: number };
  const { eid, can } = useEst();
  const detail = useLocation(eid, locId);
  const movement = useMovementSheet();
  const qc = useQueryClient();
  const [qrOpen, setQrOpen] = useState(false);
  const [itemSheet, setItemSheet] = useState<{ itemId: string; name: string } | null>(null);
  const [newComp, setNewComp] = useState("");
  const [compBusy, setCompBusy] = useState(false);
  const [removeComp, setRemoveComp] = useState<{ id: string; name: string } | null>(null);

  const byItem = useMemo(() => {
    const map = new Map<string, { itemId: string; name: string; category: string; unit: string; total: number; lots: StockLine[] }>();
    for (const s of detail.data?.stock ?? []) {
      const cur = map.get(s.itemId) ?? { itemId: s.itemId, name: s.itemName, category: s.category, unit: s.baseUnit, total: 0, lots: [] };
      cur.total += s.quantity;
      cur.lots.push(s);
      map.set(s.itemId, cur);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [detail.data]);

  if (detail.isLoading) return <PageSkeleton />;
  if (detail.error || !detail.data) return <ErrorState error={detail.error} onRetry={() => detail.refetch()} />;
  const { location, children, movements, stats, allowedItems } = detail.data;
  const isCompartment = !!location.parentId;
  const missing = allowedItems.filter((a) => !byItem.some((b) => b.itemId === a.id));
  const empty = detail.data.stock.length === 0;

  const addCompartment = async () => {
    setCompBusy(true);
    try {
      await api.post(`/e/${eid}/locations`, { type: "compartment", parentId: location.id, name: newComp || undefined });
      setNewComp("");
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCompBusy(false);
    }
  };

  return (
    <div className="pb-24 lg:pb-0">
      {search.qr === 1 && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-lime p-3 text-ink animate-pop">
          <ScanLine className="size-5" />
          <span className="text-sm font-semibold">QR lido. Você está em {location.name}.</span>
        </div>
      )}
      <div className="mb-2 text-[13px] font-medium text-muted">
        <Link to="/e/$eid/locais" params={{ eid }} className="hover:text-ink">
          Locais
        </Link>
        {isCompartment && (
          <>
            {" / "}
            <Link to="/e/$eid/locais/$locId" params={{ eid, locId: location.parentId! }} className="hover:text-ink">
              {location.parentName}
            </Link>
          </>
        )}
      </div>
      <div className="mb-5 flex flex-wrap items-center gap-4 animate-rise">
        <EquipmentBadge type={isCompartment ? "compartment" : location.type} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-[30px] leading-[1.05] font-bold tracking-[-0.03em]">{location.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            {locationTypeLabel(location.type)}
            <Kbd>{location.code}</Kbd>
            {location.areaName && (
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: location.areaColor ?? "#ccc" }} />
                {location.areaName}
              </span>
            )}
          </div>
        </div>
        <div className="hidden gap-2 lg:flex">
          <Button variant="outline" icon={<QrCode className="size-4" />} onClick={() => setQrOpen(true)}>
            QR Code
          </Button>
          <Button
            variant="dark"
            disabled={empty}
            title={empty ? "Nada guardado aqui ainda" : undefined}
            icon={<ArrowUpFromLine className="size-4" />}
            onClick={() => movement.open({ type: "withdrawal", locationId: locId })}
          >
            Retirar
          </Button>
          <Button icon={<ArrowDownToLine className="size-4" />} onClick={() => movement.open({ type: "entry", locationId: locId })}>
            Entrada
          </Button>
        </div>
      </div>

      {stats && (
        <div className="mb-5 flex flex-wrap gap-1.5">
          {!!stats.expired && <StatusPill kind="expired">{plural(stats.expired, "lote vencido", "lotes vencidos")}</StatusPill>}
          {!!stats.soon && <StatusPill kind="soon">{stats.soon} vencendo</StatusPill>}
          {!!stats.low && <StatusPill kind="low">{stats.low} abaixo do mínimo</StatusPill>}
          {!!stats.divergences && <StatusPill kind="diverge">{plural(stats.divergences, "divergência", "divergências")}</StatusPill>}
          {!alertCount(stats) && <StatusPill kind="ok">Sem alertas</StatusPill>}
        </div>
      )}

      <div className="grid *:min-w-0 gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-6">
          {!isCompartment && (children.length > 0 || can("map.manage")) && (
            <section>
              <SectionTitle>Prateleiras e compartimentos</SectionTitle>
              <div className="flex flex-wrap gap-2">
                {children.map((c) => (
                  <span key={c.id} className="group inline-flex items-center rounded-2xl border border-line bg-card">
                    <Link to="/e/$eid/locais/$locId" params={{ eid, locId: c.id }} className="flex items-center gap-2 py-2 pr-2 pl-3 text-sm font-semibold">
                      {c.name}
                      <span className="font-mono text-[11px] text-muted">{c.code}</span>
                    </Link>
                    {can("map.manage") && (
                      <button aria-label={`Remover ${c.name}`} onClick={() => setRemoveComp({ id: c.id, name: c.name })} className="mr-1 rounded-lg p-1.5 text-faint hover:bg-expired-soft hover:text-expired-ink">
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </span>
                ))}
                {can("map.manage") && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      addCompartment();
                    }}
                    className="flex items-center gap-1 rounded-2xl border border-dashed border-line-strong bg-card/60 py-1 pr-1 pl-3"
                  >
                    <input
                      value={newComp}
                      onChange={(e) => setNewComp(e.target.value)}
                      placeholder="Nova prateleira, gaveta…"
                      className="w-44 bg-transparent text-sm outline-none"
                    />
                    <Button size="sm" variant="soft" loading={compBusy} type="submit" icon={<Plus className="size-4" />}>
                      Adicionar
                    </Button>
                  </form>
                )}
              </div>
            </section>
          )}

          <section>
            <SectionTitle>O que está guardado aqui</SectionTitle>
            {byItem.length ? (
              <div className="space-y-2.5">
                {byItem.map((g) => (
                  <Card key={g.itemId} className="p-1.5">
                    <button
                      onClick={() => setItemSheet({ itemId: g.itemId, name: g.name })}
                      className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition hover:bg-paper-2/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[17px] font-semibold">{g.name}</div>
                        <div className="text-[13px] text-muted">
                          {g.category} · {g.lots.length} lote{g.lots.length > 1 ? "s" : ""}
                        </div>
                      </div>
                      <div className="font-display text-2xl font-bold tabular">{qty(g.total, g.unit)}</div>
                      <span className="flex size-9 items-center justify-center rounded-xl bg-ink text-lime">
                        <MoreHorizontal className="size-5" />
                      </span>
                    </button>
                    <div className="px-1 pb-1">
                      {g.lots.map((s) => (
                        <LotRow key={`${s.lotId}-${s.locationId}`} s={s} eid={eid} showItem={false} showLocation={s.locationId !== locId} />
                      ))}
                    </div>
                  </Card>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={<ArrowDownToLine className="size-6" />}
                title="Nada guardado aqui ainda"
                action={<Button onClick={() => movement.open({ type: "entry", locationId: locId })}>Registrar entrada</Button>}
              >
                Registre a chegada de um ingrediente para começar a acompanhar este local.
              </EmptyState>
            )}
            {missing.length > 0 && (
              <div className="mt-3 rounded-2xl bg-low-soft p-3.5 text-[14px] text-low-ink">
                <b>Costuma ficar aqui e está em falta:</b> {missing.map((m) => m.name).join(", ")}
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <Card className="p-4">
            <div className="flex items-center gap-4">
              <button onClick={() => setQrOpen(true)} className="w-28 shrink-0 rounded-xl border border-line bg-white p-1.5 transition hover:shadow-float">
                <QrImage token={location.qrToken} />
              </button>
              <div className="min-w-0 text-sm">
                <div className="font-semibold">QR Code fixo deste local</div>
                <p className="mt-0.5 text-muted">Cole no equipamento. Continua o mesmo quando o conteúdo muda.</p>
                <Link to="/e/$eid/qrcodes" params={{ eid }} search={{ ids: location.id }} className="mt-2 inline-flex items-center gap-1 font-semibold text-lime-deep hover:underline">
                  <Printer className="size-4" /> Imprimir etiqueta
                </Link>
              </div>
            </div>
          </Card>
          <Card className="p-4">
            <SectionTitle
              action={
                <Link to="/e/$eid/movimentacoes" params={{ eid }} search={{ local: locId }} className="text-sm font-semibold text-muted hover:text-ink">
                  Ver tudo
                </Link>
              }
            >
              Últimas movimentações
            </SectionTitle>
            {movements.length ? (
              <div className="divide-y divide-line">
                {movements.slice(0, 8).map((m) => (
                  <MovementRow key={m.id} m={m} eid={eid} />
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted">Nenhuma movimentação registrada aqui.</p>
            )}
          </Card>
          <Link to="/e/$eid/contagem" params={{ eid }} search={{ local: location.parentId ?? location.id }}>
            <Button variant="outline" block icon={<ClipboardCheck className="size-4" />}>
              Contar este {isCompartment ? "equipamento" : "local"}
            </Button>
          </Link>
        </aside>
      </div>

      {/* barra de ação no celular, ao alcance do polegar */}
      <div className="fixed inset-x-0 bottom-[68px] z-30 border-t border-line bg-paper/95 px-4 py-3 backdrop-blur lg:hidden safe-bottom">
        <div className="mx-auto grid max-w-md grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
          {/* Local vazio: Entrada ocupa o lugar principal e Retirar some, porque não há o que retirar. */}
          {!empty && (
            <Button size="lg" variant="dark" icon={<ArrowUpFromLine className="size-5" />} onClick={() => movement.open({ type: "withdrawal", locationId: locId })}>
              Retirar
            </Button>
          )}
          <Button
            size="lg"
            className={empty ? "col-span-2" : undefined}
            icon={<ArrowDownToLine className="size-5" />}
            onClick={() => movement.open({ type: "entry", locationId: locId })}
          >
            {empty ? "Dar entrada aqui" : "Entrada"}
          </Button>
          <Button size="lg" variant="outline" aria-label="Mais ações" onClick={() => movement.open({ locationId: locId })}>
            <MoreHorizontal className="size-5" />
          </Button>
        </div>
      </div>

      <Sheet open={qrOpen} onClose={() => setQrOpen(false)} title="QR Code do local">
        <div className="flex flex-col items-center text-center">
          <div className="w-64 rounded-3xl border border-line bg-white p-4">
            <QrImage token={location.qrToken} />
          </div>
          <div className="mt-3 font-display text-xl font-semibold">{location.name}</div>
          <Kbd className="mt-1">{location.code}</Kbd>
          <p className="mt-3 max-w-xs text-sm text-muted">
            Quem escanear precisa estar logado e fazer parte da equipe. O código não mostra dados para estranhos.
          </p>
          <div className="mt-4 flex gap-2">
            <Link to="/e/$eid/qrcodes" params={{ eid }} search={{ ids: location.id }}>
              <Button icon={<Printer className="size-4" />}>Imprimir</Button>
            </Link>
            {can("map.manage") && (
              <Button
                variant="outline"
                icon={<RefreshCw className="size-4" />}
                onClick={async () => {
                  try {
                    await api.post(`/e/${eid}/locations/${location.id}/qr`);
                    await qc.invalidateQueries({ queryKey: keys.est(eid) });
                    toast.success("Novo QR gerado. Imprima e substitua a etiqueta antiga.");
                  } catch (err) {
                    toast.error(errorMessage(err));
                  }
                }}
              >
                Gerar novo
              </Button>
            )}
          </div>
        </div>
      </Sheet>

      <Sheet open={!!itemSheet} onClose={() => setItemSheet(null)} title={itemSheet?.name}>
        {itemSheet && (
          <div className="grid grid-cols-2 gap-2">
            {(["withdrawal", "transfer", "loss", "open", "adjustment"] as MovementType[])
              .filter((t) => t !== "adjustment" || can("movement.adjustment"))
              .map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    const p = { type: t, locationId: locId, itemId: itemSheet.itemId };
                    setItemSheet(null);
                    movement.open(p);
                  }}
                  className={cn("flex min-h-24 flex-col justify-between rounded-2xl p-4 text-left active:scale-[0.97]", TYPE_UI[t].tone)}
                >
                  {TYPE_UI[t].icon}
                  <span className="font-display text-lg font-semibold">
                    {{ withdrawal: "Retirar", transfer: "Transferir", loss: "Perda", open: "Abrir embalagem", adjustment: "Ajustar" }[t as string]}
                  </span>
                </button>
              ))}
            <Link
              to="/e/$eid/estoque/$itemId"
              params={{ eid, itemId: itemSheet.itemId }}
              onClick={() => setItemSheet(null)}
              className="flex min-h-24 flex-col justify-between rounded-2xl border border-line bg-card p-4"
            >
              <SlidersHorizontal className="size-6" />
              <span className="font-display text-lg font-semibold">Ver ingrediente</span>
            </Link>
          </div>
        )}
      </Sheet>

      <ConfirmDialog
        open={!!removeComp}
        onClose={() => setRemoveComp(null)}
        title={`Remover ${removeComp?.name}?`}
        confirmLabel="Remover"
        danger
        onConfirm={async () => {
          try {
            await api.del(`/e/${eid}/locations/${removeComp!.id}`);
            await qc.invalidateQueries({ queryKey: keys.est(eid) });
          } catch (err) {
            toast.error(errorMessage(err));
          }
          setRemoveComp(null);
        }}
      >
        Só compartimentos vazios podem ser removidos. O histórico é preservado.
      </ConfirmDialog>
    </div>
  );
}

