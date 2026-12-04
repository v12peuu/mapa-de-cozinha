import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CalendarClock, Check, ClipboardCheck, Download, PackageMinus, Scale, Search, Equal } from "lucide-react";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
  Select,
  Sheet,
  Textarea,
  StatusPill,
} from "@/components/ui";
import { EquipmentBadge } from "@/components/brand";
import { ItemRow, LotRow, MovementRow } from "@/components/rows";
import { useEst } from "@/lib/est-context";
import { keys, useAlerts, useAreas, useLocations, useMembers, useMovements } from "@/lib/queries";
import { api, errorMessage } from "@/lib/api";
import { dayKey, day, num, qty, relative, unitShort, plural } from "@/lib/format";
import { MOVEMENT_LABEL, MOVEMENT_TYPES } from "@shared/domain";
import { Scanner } from "@/features/qr/Scanner";
import { locationLabel } from "@/features/movements/MovementSheet";
import type { CountSheetLine, Divergence, Movement, SearchResult } from "@/lib/types";
import { cn, newRequestId, vibrate } from "@/lib/utils";

// ------------------------------------------------------------------ histórico

const PERIODS = [
  { key: "today", label: "Hoje", days: 0 },
  { key: "7", label: "7 dias", days: 7 },
  { key: "30", label: "30 dias", days: 30 },
  { key: "all", label: "Tudo", days: null },
] as const;

export function MovementsPage() {
  const { eid } = useEst();
  const search = useSearch({ strict: false }) as { local?: string; tipo?: string; pessoa?: string };
  const navigate = useNavigate();
  const locations = useLocations(eid);
  const members = useMembers(eid);
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["key"]>("7");
  const [q, setQ] = useState("");

  const since = useMemo(() => {
    const p = PERIODS.find((x) => x.key === period)!;
    if (p.days == null) return undefined;
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - p.days);
    return d.toISOString();
  }, [period]);

  const list = useMovements(eid, { type: search.tipo, locationId: search.local, userId: search.pessoa, since, limit: "500" });
  const setFilter = (patch: Record<string, string | undefined>) =>
    navigate({ to: "/e/$eid/movimentacoes", params: { eid }, search: { ...search, ...patch } as never, replace: true });

  const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const rows = (list.data ?? []).filter((m) => !q || norm(`${m.itemName} ${m.lotCode ?? ""} ${m.reason ?? ""}`).includes(norm(q)));
  const groups = new Map<string, Movement[]>();
  for (const m of rows) {
    const k = dayKey(m.createdAt);
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }

  const exportCsv = () => {
    const header = ["data_hora", "tipo", "item", "lote", "origem", "destino", "quantidade", "unidade", "variacao", "saldo_apos", "motivo", "observacao", "responsavel"];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = rows.map((m) =>
      [
        new Date(m.createdAt).toLocaleString("pt-BR"),
        MOVEMENT_LABEL[m.type].label,
        m.itemName,
        m.lotCode,
        m.fromLocation,
        m.toLocation,
        String(m.quantity).replace(".", ","),
        m.baseUnit,
        String(m.delta).replace(".", ","),
        m.balanceAfter == null ? "" : String(m.balanceAfter).replace(".", ","),
        m.reason,
        m.notes,
        m.userName,
      ]
        .map(esc)
        .join(";"),
    );
    const blob = new Blob(["﻿" + [header.join(";"), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `movimentacoes-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div>
      <PageHeader
        title="Movimentações"
        subtitle="Trilha completa e imutável: cada entrada, retirada, transferência, perda, abertura, contagem e ajuste, com responsável e horário."
        actions={
          <Button variant="outline" icon={<Download className="size-4" />} onClick={exportCsv} disabled={!rows.length}>
            Exportar CSV
          </Button>
        }
      />
      <div className="mb-5 space-y-3">
        <div className="flex flex-wrap gap-2">
          <label className="relative min-w-60 flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Item, lote ou motivo" className="pl-11" />
          </label>
          <Select value={search.local ?? ""} onChange={(e) => setFilter({ local: e.target.value || undefined })} className="w-auto min-w-44">
            <option value="">Todos os locais</option>
            {(locations.data ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {locationLabel(locations.data, l.id)}
              </option>
            ))}
          </Select>
          <Select value={search.pessoa ?? ""} onChange={(e) => setFilter({ pessoa: e.target.value || undefined })} className="w-auto min-w-40">
            <option value="">Todas as pessoas</option>
            {(members.data?.members ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0">
          {PERIODS.map((p) => (
            <Chip key={p.key} active={period === p.key} onClick={() => setPeriod(p.key)}>
              {p.label}
            </Chip>
          ))}
          <span className="mx-1 w-px shrink-0 bg-line" />
          <Chip active={!search.tipo} tone="lime" onClick={() => setFilter({ tipo: undefined })}>
            Todos os tipos
          </Chip>
          {MOVEMENT_TYPES.map((t) => (
            <Chip key={t} active={search.tipo === t} tone="lime" onClick={() => setFilter({ tipo: search.tipo === t ? undefined : t })}>
              {MOVEMENT_LABEL[t].label}
            </Chip>
          ))}
        </div>
      </div>
      {list.isLoading ? (
        <PageSkeleton />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : rows.length ? (
        <div className="space-y-5">
          {[...groups.entries()].map(([k, ms]) => (
            <section key={k}>
              <div className="mb-1 flex items-baseline justify-between">
                <h2 className="font-display text-lg font-semibold">{k}</h2>
                <span className="text-sm text-muted">{plural(ms.length, "registro", "registros")}</span>
              </div>
              <Card className="px-4">
                <div className="divide-y divide-line">
                  {ms.map((m) => (
                    <MovementRow key={m.id} m={m} eid={eid} showTime />
                  ))}
                </div>
              </Card>
            </section>
          ))}
          {rows.length >= 500 && <p className="text-center text-sm text-muted">Mostrando as 500 mais recentes. Use os filtros para ver períodos específicos.</p>}
        </div>
      ) : (
        <EmptyState title="Nenhuma movimentação neste filtro">Ajuste o período ou os filtros.</EmptyState>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ escanear / buscar

export function ScanPage() {
  const { eid } = useEst();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const results = useQuery({
    queryKey: [...keys.est(eid), "search", q],
    queryFn: () => api.get<SearchResult>(`/e/${eid}/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length >= 1,
    placeholderData: (prev) => prev,
  });

  const onScan = async (text: string) => {
    setError(null);
    const m = text.match(/\/q\/([A-Za-z0-9_-]{8,64})/) ?? text.match(/^([A-Za-z0-9_-]{8,64})$/);
    if (!m) {
      setError("Este QR não é do Mapa de Cozinha.");
      vibrate([40, 40, 40]);
      return;
    }
    setResolving(true);
    try {
      const r = await api.get<{ kind: "location" | "lot"; id: string; establishmentId: string }>(`/qr/${m[1]}`);
      if (r.kind === "location") navigate({ to: "/e/$eid/locais/$locId", params: { eid: r.establishmentId, locId: r.id }, search: { qr: 1 } });
      else navigate({ to: "/e/$eid/lotes/$lotId", params: { eid: r.establishmentId, lotId: r.id } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setResolving(false);
    }
  };

  const r = results.data;
  const empty = r && !r.locations.length && !r.items.length && !r.lots.length;

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Escanear" subtitle="Aponte a câmera para o QR do equipamento ou do lote. Sem câmera? Busque pelo nome ou código." />
      <Scanner onResult={onScan} paused={resolving} />
      {error && <div className="mt-3 rounded-2xl bg-expired-soft p-3.5 text-sm font-semibold text-expired-ink animate-pop">{error}</div>}
      <div className="mt-6">
        <label className="relative block">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, código do local (GEL-01) ou do lote (L0012)" className="h-14 pl-11 text-lg" />
        </label>
        {r && q && (
          <div className="mt-3 space-y-4 animate-fade">
            {r.locations.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-bold tracking-wide text-muted uppercase">Locais</div>
                <div className="space-y-1.5">
                  {r.locations.map((l) => (
                    <Link key={l.id} to="/e/$eid/locais/$locId" params={{ eid, locId: l.id }} className="flex items-center gap-3 rounded-2xl border border-line bg-card p-3 hover:border-ink-5">
                      <EquipmentBadge type={l.type} size="sm" />
                      <span className="flex-1 font-semibold">{l.parentName ? `${l.parentName} › ${l.name}` : l.name}</span>
                      <span className="font-mono text-sm text-muted">{l.code}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
            {r.items.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-bold tracking-wide text-muted uppercase">Ingredientes</div>
                <div className="space-y-1.5">
                  {r.items.map((i) => (
                    <Link key={i.id} to="/e/$eid/estoque/$itemId" params={{ eid, itemId: i.id }} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-card p-3 hover:border-ink-5">
                      <span className="font-semibold">{i.name}</span>
                      <span className="text-sm text-muted">{i.category}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
            {r.lots.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-bold tracking-wide text-muted uppercase">Lotes</div>
                <div className="space-y-1.5">
                  {r.lots.map((l) => (
                    <Link key={l.id} to="/e/$eid/lotes/$lotId" params={{ eid, lotId: l.id }} className="flex items-center gap-3 rounded-2xl border border-line bg-card p-3 hover:border-ink-5">
                      <span className="font-mono font-bold">{l.code}</span>
                      <span className="flex-1 truncate">{l.itemName}</span>
                      <span className="text-sm text-muted">{l.expiresAt ? `vence ${day(l.expiresAt)}` : ""}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
            {empty && <p className="py-4 text-center text-muted">Nada encontrado para “{q}”.</p>}
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ contagem

export function CountPage() {
  const { eid, can } = useEst();
  const search = useSearch({ strict: false }) as { local?: string; area?: string };
  const areas = useAreas(eid);
  const locations = useLocations(eid);
  const qc = useQueryClient();
  const scope = search.local ? { locationId: search.local } : search.area ? { areaId: search.area } : null;
  const sheet = useQuery({
    queryKey: [...keys.est(eid), "countsheet", scope?.locationId ?? scope?.areaId],
    queryFn: () => api.get<CountSheetLine[]>(`/e/${eid}/counts/sheet?${new URLSearchParams(search.local ? { locationId: search.local } : { areaId: search.area ?? "" }).toString()}`),
    enabled: !!scope,
  });
  const history = useQuery({
    queryKey: [...keys.est(eid), "counts"],
    queryFn: () => api.get<Array<{ id: string; createdAt: string; userName: string; scope: string; lines: number; matches: number; applied: number; pending: number }>>(`/e/${eid}/counts`),
  });
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [showExpected, setShowExpected] = useState(false);
  const [review, setReview] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState(newRequestId);
  const [result, setResult] = useState<{ counted: number; matches: number; applied: number; pending: number } | null>(null);

  useEffect(() => {
    setCounted({});
    setResult(null);
    setRequestId(newRequestId());
  }, [search.local, search.area]);

  const lines = sheet.data ?? [];
  const keyOf = (l: CountSheetLine) => `${l.lotId}:${l.locationId}`;
  const filled = lines.filter((l) => counted[keyOf(l)] !== undefined && counted[keyOf(l)] !== "");
  const divergent = filled.filter((l) => Math.abs(Number(counted[keyOf(l)]!.replace(",", ".")) - l.expected) > 0.0005);
  const canApply = can("count.apply");

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ counted: number; matches: number; applied: number; pending: number }>(`/e/${eid}/counts`, {
        clientRequestId: requestId,
        areaId: search.area ?? null,
        locationId: search.local ?? null,
        lines: filled.map((l) => ({ lotId: l.lotId, locationId: l.locationId, counted: Number(counted[keyOf(l)]!.replace(",", ".")) })),
        applyDivergences: canApply && divergent.length > 0,
        reason: reason || null,
      });
      vibrate([10, 40, 18]);
      setResult(r);
      setReview(false);
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!scope) {
    const equipment = (locations.data ?? []).filter((l) => !l.parentId);
    return (
      <div>
        <PageHeader title="Contagem rápida" subtitle="Escolha uma área ou um equipamento e confira o que existe de verdade. Leva poucos minutos." />
        <div className="grid *:min-w-0 gap-6 lg:grid-cols-[1.3fr_1fr]">
          <div className="space-y-5">
            {(areas.data ?? []).length > 0 && (
              <section>
                <h2 className="mb-2 font-display text-lg font-semibold">Por área</h2>
                <div className="grid gap-2 sm:grid-cols-2">
                  {areas.data!.map((a) => (
                    <Link key={a.id} to="/e/$eid/contagem" params={{ eid }} search={{ area: a.id }} className="flex items-center gap-3 rounded-2xl border border-line bg-card p-4 hover:border-ink-5">
                      <span className="size-3 rounded-full" style={{ background: a.color }} />
                      <span className="flex-1 font-semibold">{a.name}</span>
                      <span className="text-sm text-muted">{plural(a.equipmentCount, "equipamento", "equipamentos")}</span>
                    </Link>
                  ))}
                </div>
              </section>
            )}
            <section>
              <h2 className="mb-2 font-display text-lg font-semibold">Por equipamento</h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {equipment.map((l) => (
                  <Link key={l.id} to="/e/$eid/contagem" params={{ eid }} search={{ local: l.id }} className="flex items-center gap-3 rounded-2xl border border-line bg-card p-3 hover:border-ink-5">
                    <EquipmentBadge type={l.type} size="sm" />
                    <span className="flex-1 truncate font-semibold">{l.name}</span>
                    <span className="text-sm text-muted">{plural(l.stats?.lotCount ?? 0, "lote", "lotes")}</span>
                  </Link>
                ))}
              </div>
            </section>
          </div>
          <Card className="h-fit p-4">
            <h2 className="mb-2 font-display text-lg font-semibold">Últimas contagens</h2>
            {history.data?.length ? (
              <div className="divide-y divide-line">
                {history.data.map((h) => (
                  <div key={h.id} className="py-2.5 text-sm">
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold">{h.scope}</span>
                      <span className="text-muted">{relative(h.createdAt)}</span>
                    </div>
                    <div className="text-muted">
                      {h.userName} · {plural(h.lines, "lote", "lotes")} · {h.matches} {h.matches === 1 ? "confere" : "conferem"}
                      {h.applied > 0 && ` · ${h.applied} ajustados`}
                      {h.pending > 0 && <span className="font-semibold text-diverge-ink"> · {plural(h.pending, "pendente", "pendentes")}</span>}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted">Nenhuma contagem ainda.</p>
            )}
          </Card>
        </div>
      </div>
    );
  }

  const title = search.local ? locationLabel(locations.data, search.local) : areas.data?.find((a) => a.id === search.area)?.name;
  const byEquipment = new Map<string, CountSheetLine[]>();
  for (const l of lines) byEquipment.set(l.equipmentName, [...(byEquipment.get(l.equipmentName) ?? []), l]);

  if (result) {
    return (
      <div className="mx-auto max-w-lg pt-6 text-center">
        <div className="mx-auto flex size-20 items-center justify-center rounded-full bg-lime animate-pop">
          <Check className="size-10" strokeWidth={3} />
        </div>
        <h1 className="mt-5 font-display text-3xl font-bold tracking-tight">Contagem registrada</h1>
        <p className="mt-2 text-muted">
          {plural(result.counted, "lote conferido", "lotes conferidos")} em {title}. {result.matches} {result.matches === 1 ? "bate" : "batem"} com o sistema.
        </p>
        {result.applied > 0 && <p className="mt-2 font-semibold text-ok-ink">{result.applied === 1 ? "1 divergência ajustada" : `${result.applied} divergências ajustadas`} com a sua justificativa.</p>}
        {result.pending > 0 && <p className="mt-2 font-semibold text-diverge-ink">{result.pending === 1 ? "1 divergência enviada" : `${result.pending} divergências enviadas`} para o gerente revisar.</p>}
        <div className="mt-6 flex justify-center gap-2">
          <Link to="/e/$eid/contagem" params={{ eid }}>
            <Button variant="outline">Contar outro local</Button>
          </Link>
          <Link to="/e/$eid" params={{ eid }}>
            <Button variant="dark">Voltar ao início</Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-28">
      <PageHeader
        eyebrow={
          <Link to="/e/$eid/contagem" params={{ eid }} className="hover:text-ink">
            ← Contagem
          </Link>
        }
        title={`Contar ${title ?? ""}`}
        subtitle="Digite o que você vê. Toque em “Confere” quando bater com o esperado."
        actions={
          <Chip active={showExpected} onClick={() => setShowExpected((v) => !v)}>
            {showExpected ? "Ocultar saldo do sistema" : "Mostrar saldo do sistema"}
          </Chip>
        }
      />
      {sheet.isLoading ? (
        <PageSkeleton />
      ) : !lines.length ? (
        <EmptyState icon={<ClipboardCheck className="size-6" />} title="Nada para contar aqui">
          Não há lotes com saldo neste local. Se encontrou algo, registre uma entrada.
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {[...byEquipment.entries()].map(([eqName, ls]) => (
            <section key={eqName}>
              <h2 className="mb-2 font-display text-lg font-semibold">{eqName}</h2>
              <Card className="divide-y divide-line">
                {ls.map((l) => {
                  const k = keyOf(l);
                  const v = counted[k];
                  const filledV = v !== undefined && v !== "";
                  const diff = filledV ? Number(v.replace(",", ".")) - l.expected : 0;
                  return (
                    <div key={k} className={cn("flex flex-wrap items-center gap-3 p-3.5 transition", filledV && (Math.abs(diff) < 0.0005 ? "bg-ok-soft/50" : "bg-diverge-soft/60"))}>
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold">{l.itemName}</div>
                        <div className="text-[13px] text-muted">
                          <span className="font-mono font-bold">{l.lotCode}</span>
                          {l.locationName !== l.equipmentName && ` · ${l.locationName}`}
                          {l.expiresAt && ` · vence ${day(l.expiresAt)}`}
                          {showExpected && <span className="font-semibold text-ink"> · sistema: {qty(l.expected, l.baseUnit)}</span>}
                        </div>
                        {filledV && Math.abs(diff) >= 0.0005 && (
                          <div className="mt-0.5 text-[13px] font-semibold text-diverge-ink">
                            Divergência de {diff > 0 ? "+" : ""}
                            {num(diff)} {unitShort(l.baseUnit)}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setCounted({ ...counted, [k]: String(l.expected).replace(".", ",") })}
                          className={cn(
                            "flex h-12 items-center gap-1 rounded-xl px-3 text-sm font-semibold transition active:scale-95",
                            filledV && Math.abs(diff) < 0.0005 ? "bg-ok text-white" : "bg-paper-2 text-ink",
                          )}
                        >
                          <Equal className="size-4" /> Confere
                        </button>
                        <div className="relative">
                          <Input
                            inputMode="decimal"
                            value={v ?? ""}
                            onChange={(e) => setCounted({ ...counted, [k]: e.target.value.replace(/[^\d,.]/g, "") })}
                            placeholder="0"
                            className="h-12 w-28 pr-10 text-right font-display text-lg font-bold"
                            aria-label={`Quantidade contada de ${l.itemName} ${l.lotCode}`}
                          />
                          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted">{unitShort(l.baseUnit)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </Card>
            </section>
          ))}
        </div>
      )}
      {lines.length > 0 && (
        <div className="fixed inset-x-0 bottom-[68px] z-30 border-t border-line bg-paper/95 px-4 py-3 backdrop-blur lg:bottom-0 lg:left-[272px] safe-bottom">
          <div className="mx-auto flex max-w-3xl items-center gap-3">
            <div className="flex-1 text-sm">
              <b>{filled.length}</b> de {lines.length} conferidos
              {divergent.length > 0 && <span className="font-semibold text-diverge-ink"> · {plural(divergent.length, "divergência", "divergências")}</span>}
            </div>
            <Button size="lg" disabled={!filled.length} onClick={() => setReview(true)}>
              Concluir contagem
            </Button>
          </div>
        </div>
      )}
      <Sheet
        open={review}
        onClose={() => setReview(false)}
        title="Revisar contagem"
        footer={
          <Button size="lg" block loading={busy} onClick={submit} disabled={canApply && divergent.length > 0 && reason.trim().length < 3}>
            {divergent.length ? (canApply ? "Salvar e ajustar saldos" : "Enviar para o gerente revisar") : "Salvar contagem"}
          </Button>
        }
      >
        <div className="space-y-4">
          <p className="text-[15px] text-muted">
            {plural(filled.length, "lote conferido", "lotes conferidos")}, {filled.length - divergent.length} {filled.length - divergent.length === 1 ? "bate" : "batem"} com o sistema.
          </p>
          {divergent.length > 0 && (
            <>
              <div className="space-y-1.5">
                {divergent.map((l) => (
                  <div key={keyOf(l)} className="flex items-center justify-between rounded-xl bg-diverge-soft px-3 py-2 text-sm">
                    <span>
                      <b>{l.itemName}</b> <span className="font-mono">{l.lotCode}</span>
                    </span>
                    <span className="font-semibold text-diverge-ink">
                      {num(l.expected)} → {counted[keyOf(l)]} {unitShort(l.baseUnit)}
                    </span>
                  </div>
                ))}
              </div>
              {canApply ? (
                <Field label="Justificativa do ajuste" hint="Fica registrada na trilha de movimentações.">
                  {(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: retirada do turno da noite não registrada" />}
                </Field>
              ) : (
                <p className="rounded-xl bg-paper-2 p-3 text-sm">As divergências não alteram o saldo agora: ficam pendentes para um gerente aplicar ou descartar.</p>
              )}
            </>
          )}
        </div>
      </Sheet>
    </div>
  );
}

// ------------------------------------------------------------------ alertas

type Tab = "expired" | "soon" | "low" | "diverge";

export function AlertsPage() {
  const { eid, est, can } = useEst();
  const search = useSearch({ strict: false }) as { aba?: Tab };
  const navigate = useNavigate();
  const alerts = useAlerts(eid);
  const [resolve, setResolve] = useState<Divergence | null>(null);
  const tab: Tab = search.aba ?? "expired";
  if (alerts.isLoading) return <PageSkeleton />;
  if (alerts.error || !alerts.data) return <ErrorState error={alerts.error} onRetry={() => alerts.refetch()} />;
  const a = alerts.data;
  const tabs: Array<{ key: Tab; label: string; count: number; icon: React.ReactNode; tone: string }> = [
    { key: "expired", label: "Vencidos", count: a.expired.length, icon: <AlertTriangle className="size-4" />, tone: "bg-expired text-white" },
    { key: "soon", label: "Vencendo", count: a.soon.length, icon: <CalendarClock className="size-4" />, tone: "bg-soon text-ink" },
    { key: "low", label: "Abaixo do mínimo", count: a.low.length, icon: <PackageMinus className="size-4" />, tone: "bg-low text-white" },
    { key: "diverge", label: "Divergências", count: a.divergences.length, icon: <Scale className="size-4" />, tone: "bg-diverge text-white" },
  ];
  return (
    <div>
      <PageHeader title="Alertas" subtitle={`Vencendo = validade nos próximos ${est.expiryWarningDays} dias. Toque em um item para abrir o lote ou o local.`} />
      <div className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => navigate({ to: "/e/$eid/alertas", params: { eid }, search: { aba: t.key }, replace: true })}
            className={cn(
              "flex h-11 shrink-0 items-center gap-2 rounded-2xl border px-4 text-sm font-semibold transition",
              tab === t.key ? "border-ink bg-ink text-paper" : "border-line-strong bg-card",
            )}
          >
            {t.icon}
            {t.label}
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-bold", t.count ? t.tone : "bg-paper-2 text-muted")}>{t.count}</span>
          </button>
        ))}
      </div>
      {tab === "expired" &&
        (a.expired.length ? (
          <Card className="p-2">
            <p className="px-2 pt-1 pb-2 text-sm text-expired-ink">Retire do uso e registre a perda com o motivo “Vencido”.</p>
            {a.expired.map((s) => (
              <LotRow key={`${s.lotId}-${s.locationId}`} s={s} eid={eid} />
            ))}
          </Card>
        ) : (
          <EmptyState title="Nenhum lote vencido">Tudo dentro da validade.</EmptyState>
        ))}
      {tab === "soon" &&
        (a.soon.length ? (
          <Card className="p-2">
            {a.soon.map((s) => (
              <LotRow key={`${s.lotId}-${s.locationId}`} s={s} eid={eid} />
            ))}
          </Card>
        ) : (
          <EmptyState title="Nada vencendo">Nenhum lote vence nos próximos {est.expiryWarningDays} dias.</EmptyState>
        ))}
      {tab === "low" &&
        (a.low.length ? (
          <div className="grid gap-2.5 lg:grid-cols-2">
            {a.low.map((i) => (
              <ItemRow key={i.id} item={{ ...i, units: [], locationIds: [] }} eid={eid} />
            ))}
          </div>
        ) : (
          <EmptyState title="Estoque em dia">Nenhum ingrediente abaixo do mínimo definido.</EmptyState>
        ))}
      {tab === "diverge" &&
        (a.divergences.length ? (
          <div className="space-y-2.5">
            {a.divergences.map((d) => (
              <Card key={d.id} className="flex flex-wrap items-center gap-4 p-4">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {d.itemName} <span className="font-mono text-sm text-muted">{d.lotCode}</span>
                  </div>
                  <div className="text-sm text-muted">
                    {d.locationName} · contado por {d.countedBy} {relative(d.createdAt)}
                  </div>
                </div>
                <div className="text-right">
                  <StatusPill kind="diverge">
                    sistema {num(d.expected)} → contado {num(d.counted)} {unitShort(d.baseUnit)}
                  </StatusPill>
                </div>
                {can("count.apply") && (
                  <Button variant="dark" size="sm" onClick={() => setResolve(d)}>
                    Resolver
                  </Button>
                )}
              </Card>
            ))}
          </div>
        ) : (
          <EmptyState title="Sem divergências pendentes">As contagens recentes batem com o sistema.</EmptyState>
        ))}
      {resolve && <ResolveSheet d={resolve} onClose={() => setResolve(null)} />}
    </div>
  );
}

function ResolveSheet({ d, onClose }: { d: Divergence; onClose: () => void }) {
  const { eid } = useEst();
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"apply" | "dismiss" | null>(null);
  const act = async (action: "apply" | "dismiss") => {
    setBusy(action);
    try {
      await api.post(`/e/${eid}/divergences/${d.id}/resolve`, { action, reason });
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
      toast.success(action === "apply" ? "Saldo ajustado e registrado na trilha" : "Divergência descartada");
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  const diff = d.counted - d.expected;
  return (
    <Sheet open onClose={onClose} title="Resolver divergência">
      <div className="space-y-4">
        <div className="rounded-2xl bg-diverge-soft p-4 text-diverge-ink">
          <div className="font-semibold">
            {d.itemName} · {d.lotCode}
          </div>
          <div className="text-sm">{d.locationName}</div>
          <div className="mt-2 font-display text-2xl font-bold">
            {num(d.expected)} → {num(d.counted)} {unitShort(d.baseUnit)}{" "}
            <span className="text-base">
              ({diff > 0 ? "+" : ""}
              {num(diff)})
            </span>
          </div>
        </div>
        <p className="text-sm text-muted">
          Aplicar soma a diferença contada ao saldo atual do lote (o estoque pode ter mudado depois da contagem). Descartar mantém o saldo, por exemplo quando uma recontagem confirmou o sistema.
        </p>
        <Field label="Justificativa">{(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => act("dismiss")} loading={busy === "dismiss"} disabled={reason.trim().length < 3}>
            Descartar
          </Button>
          <Button variant="dark" onClick={() => act("apply")} loading={busy === "apply"} disabled={reason.trim().length < 3}>
            Aplicar ajuste
          </Button>
        </div>
      </div>
    </Sheet>
  );
}

