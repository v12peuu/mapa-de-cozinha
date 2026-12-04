import { plural } from "@/lib/format";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ExternalLink,
  Loader2,
  MousePointerClick,
  Pencil,
  Plus,
  QrCode,
  RotateCw,
  Trash2,
} from "lucide-react";
import { Button, Card, ConfirmDialog, Field, Input, PageHeader, PageSkeleton, Select, Sheet, StatusPill } from "@/components/ui";
import { EquipmentBadge } from "@/components/brand";
import { LotRow } from "@/components/rows";
import { useEst } from "@/lib/est-context";
import { keys, useAreas, useLocation, useLocations } from "@/lib/queries";
import { api, errorMessage } from "@/lib/api";
import { EQUIPMENT, EQUIPMENT_TYPES, locationTypeLabel, type EquipmentType } from "@shared/domain";
import { KitchenMap } from "@/features/map/KitchenMap";
import { isValidPlacement, toEquipment, type MapEquipment, type Placement } from "@/features/map/layout";
import { useMovementSheet } from "@/features/movements/MovementSheet";
import type { Location } from "@/lib/types";
import { cn } from "@/lib/utils";

function useIsDesktop() {
  const [v, setV] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const m = window.matchMedia("(min-width: 1024px)");
    const on = () => setV(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return v;
}

// ------------------------------------------------------------------ mapa (consulta)

export function MapPage() {
  const { eid, est, can } = useEst();
  const locations = useLocations(eid);
  const areas = useAreas(eid);
  const [selected, setSelected] = useState<string | null>(null);
  const desktop = useIsDesktop();
  const equipment = useMemo(() => toEquipment(locations.data ?? []), [locations.data]);

  if (locations.isLoading) return <PageSkeleton />;

  return (
    <div>
      <PageHeader
        title="Mapa da cozinha"
        subtitle="Toque em um equipamento para ver o que tem dentro, o que vence primeiro e registrar movimentações."
        actions={
          <>
            <Link to="/e/$eid/qrcodes" params={{ eid }}>
              <Button variant="outline" icon={<QrCode className="size-4" />}>
                QR Codes
              </Button>
            </Link>
            {can("map.manage") && (
              <Link to="/e/$eid/mapa/editar" params={{ eid }}>
                <Button variant="dark" icon={<Pencil className="size-4" />}>
                  Editar mapa
                </Button>
              </Link>
            )}
          </>
        }
      />
      {!equipment.length ? (
        <EmptyMap canEdit={can("map.manage")} eid={eid} />
      ) : (
        <div className="grid *:min-w-0 gap-4 lg:grid-cols-[1fr_380px]">
          <KitchenMap
            className="h-[calc(100dvh-260px)] min-h-[440px] lg:h-[calc(100dvh-200px)]"
            equipment={equipment}
            areas={areas.data ?? []}
            cols={est.mapCols}
            rows={est.mapRows}
            selectedId={selected}
            onSelect={setSelected}
          />
          {desktop ? (
            <Card className="h-[calc(100dvh-200px)] overflow-y-auto p-5">
              {selected ? (
                <EquipmentPanel id={selected} />
              ) : (
                <div className="flex h-full flex-col items-center justify-center text-center text-muted">
                  <MousePointerClick className="mb-3 size-8 text-faint" />
                  <div className="font-display text-lg font-semibold text-ink">Escolha um equipamento</div>
                  <p className="mt-1 max-w-60 text-sm">Gire com o mouse, aproxime com a roda e clique para abrir os detalhes.</p>
                </div>
              )}
            </Card>
          ) : (
            <Sheet open={!!selected} onClose={() => setSelected(null)} title="">
              {selected && <EquipmentPanel id={selected} />}
            </Sheet>
          )}
        </div>
      )}
    </div>
  );
}

function EmptyMap({ canEdit, eid }: { canEdit: boolean; eid: string }) {
  return (
    <div className="blueprint flex flex-col items-center rounded-3xl bg-ink px-6 py-16 text-center text-paper">
      <div className="font-display text-2xl font-semibold">A cozinha ainda está vazia</div>
      <p className="mt-2 max-w-md text-smoke">
        Adicione só o que existe no seu restaurante: geladeiras, freezers, prateleiras, bancadas ou locais personalizados.
      </p>
      {canEdit ? (
        <Link to="/e/$eid/mapa/editar" params={{ eid }} className="mt-6">
          <Button icon={<Plus className="size-4" />}>Adicionar equipamentos</Button>
        </Link>
      ) : (
        <p className="mt-6 text-sm text-smoke">Peça para um administrador montar o mapa.</p>
      )}
    </div>
  );
}

export function EquipmentPanel({ id }: { id: string }) {
  const { eid } = useEst();
  const detail = useLocation(eid, id);
  const movement = useMovementSheet();
  if (detail.isLoading || !detail.data)
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="size-5 animate-spin text-muted" />
      </div>
    );
  const { location, stock, stats } = detail.data;
  const items = new Map<string, { name: string; unit: string; total: number; worst: string }>();
  for (const s of stock) {
    const cur = items.get(s.itemId) ?? { name: s.itemName, unit: s.baseUnit, total: 0, worst: "ok" };
    cur.total += s.quantity;
    if (s.status === "expired" || (s.status === "soon" && cur.worst !== "expired")) cur.worst = s.status;
    items.set(s.itemId, cur);
  }
  const expiring = stock.filter((s) => s.status === "expired" || s.status === "soon").slice(0, 4);
  return (
    <div className="animate-fade">
      <div className="flex items-center gap-3">
        <EquipmentBadge type={location.type} size="lg" />
        <div className="min-w-0">
          <div className="truncate font-display text-2xl leading-tight font-bold tracking-tight">{location.name}</div>
          <div className="text-sm text-muted">
            {locationTypeLabel(location.type)} · <span className="font-mono">{location.code}</span>
            {location.areaName && <> · {location.areaName}</>}
          </div>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-1.5">
        <span className="rounded-full bg-paper-2 px-2.5 py-1 text-[12px] font-bold">{plural(stats?.itemCount ?? 0, "item", "itens")}</span>
        <span className="rounded-full bg-paper-2 px-2.5 py-1 text-[12px] font-bold">{plural(stats?.lotCount ?? 0, "lote", "lotes")}</span>
        {!!stats?.expired && <StatusPill kind="expired">{plural(stats.expired, "vencido", "vencidos")}</StatusPill>}
        {!!stats?.soon && <StatusPill kind="soon">{stats.soon} vencendo</StatusPill>}
        {!!stats?.low && <StatusPill kind="low">{stats.low} abaixo do mín.</StatusPill>}
        {!!stats?.divergences && <StatusPill kind="diverge">{plural(stats.divergences, "divergência", "divergências")}</StatusPill>}
      </div>
      {stock.length ? (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button variant="dark" icon={<ArrowUpFromLine className="size-4" />} onClick={() => movement.open({ type: "withdrawal", locationId: id })}>
            Retirar
          </Button>
          <Button icon={<ArrowDownToLine className="size-4" />} onClick={() => movement.open({ type: "entry", locationId: id })}>
            Entrada
          </Button>
        </div>
      ) : (
        // Local vazio: não há o que retirar, então a ação principal é dar entrada.
        <div className="mt-4 space-y-2">
          <Button block icon={<ArrowDownToLine className="size-4" />} onClick={() => movement.open({ type: "entry", locationId: id })}>
            Dar entrada aqui
          </Button>
          <p className="text-center text-[13px] text-muted">Nada guardado aqui ainda, então não há o que retirar.</p>
        </div>
      )}
      {expiring.length > 0 && (
        <div className="mt-5">
          <div className="mb-1 text-sm font-semibold">Vence primeiro aqui</div>
          <div className="-mx-2">
            {expiring.map((s) => (
              <LotRow key={`${s.lotId}-${s.locationId}`} s={s} eid={eid} showLocation={false} />
            ))}
          </div>
        </div>
      )}
      <div className="mt-5">
        <div className="mb-2 text-sm font-semibold">O que tem dentro</div>
        {items.size ? (
          <div className="divide-y divide-line rounded-2xl border border-line">
            {[...items.entries()].map(([itemId, v]) => (
              <Link
                key={itemId}
                to="/e/$eid/estoque/$itemId"
                params={{ eid, itemId }}
                className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-[15px] hover:bg-paper-2/50"
              >
                <span className="flex items-center gap-2 truncate font-medium">
                  {v.worst !== "ok" && (
                    <span className={cn("size-2 rounded-full", v.worst === "expired" ? "bg-expired" : "bg-soon")} />
                  )}
                  {v.name}
                </span>
                <span className="font-display font-bold tabular">
                  {Math.round(v.total * 1000) / 1000} {v.unit}
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed border-line-strong p-4 text-sm text-muted">Vazio. Registre uma entrada para começar.</p>
        )}
      </div>
      <Link to="/e/$eid/locais/$locId" params={{ eid, locId: id }} className="mt-5 block">
        <Button variant="outline" block icon={<ExternalLink className="size-4" />}>
          Abrir página do local
        </Button>
      </Link>
    </div>
  );
}

// ------------------------------------------------------------------ editor do mapa

export function MapEditorPage({ embedded }: { embedded?: boolean } = {}) {
  const { eid, est, can } = useEst();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const locations = useLocations(eid);
  const areas = useAreas(eid);
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState<EquipmentType | null>(null);
  const equipment = useMemo(() => toEquipment(locations.data ?? []), [locations.data]);

  useEffect(() => {
    if (!can("map.manage")) navigate({ to: "/e/$eid/mapa", params: { eid } });
  }, [can, eid, navigate]);

  const setLocal = (id: string, patch: Partial<Location>) => {
    qc.setQueryData<Location[]>([...keys.est(eid), "locations"], (old) => old?.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const move = async (id: string, p: Placement) => {
    const prev = locations.data?.find((l) => l.id === id);
    setLocal(id, p);
    setSaving(true);
    try {
      await api.patch(`/e/${eid}/locations/${id}`, { posX: p.posX, posZ: p.posZ, rot: p.rot, sizeW: p.sizeW, sizeD: p.sizeD });
    } catch (err) {
      if (prev) setLocal(id, prev);
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (locations.isLoading) return <PageSkeleton />;
  const sel = equipment.find((e) => e.id === selected) ?? null;

  return (
    <div>
      {embedded ? (
        <div className="mb-3 flex justify-end">
          <SaveState saving={saving} />
        </div>
      ) : (
        <PageHeader
          eyebrow={
            <Link to="/e/$eid/mapa" params={{ eid }} className="hover:text-ink">
              ← Mapa
            </Link>
          }
          title="Montar a cozinha"
          subtitle="Adicione os equipamentos que existem, arraste para posicionar e toque para renomear, girar ou mudar o tamanho."
          actions={<SaveState saving={saving} />}
        />
      )}
      <div className="grid *:min-w-0 gap-4 lg:grid-cols-[260px_1fr_320px]">
        <Card className="order-2 p-4 lg:order-1">
          <div className="mb-3 text-sm font-semibold">Biblioteca de equipamentos</div>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
            {EQUIPMENT_TYPES.map((t) => (
              <button
                key={t}
                onClick={() => setAdding(t)}
                className="flex items-center gap-3 rounded-2xl border border-line bg-card p-2.5 text-left transition hover:border-ink-5 active:scale-[0.98]"
              >
                <EquipmentBadge type={t} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{EQUIPMENT[t].label}</span>
                  <span className="block truncate text-[12px] text-muted">{EQUIPMENT[t].hint}</span>
                </span>
              </button>
            ))}
          </div>
          <MapSizeControl />
        </Card>

        <div className="order-1 lg:order-2">
          <KitchenMap
            editable
            className={embedded ? "h-[56dvh] min-h-[400px]" : "h-[60dvh] min-h-[420px] lg:h-[calc(100dvh-200px)]"}
            equipment={equipment}
            areas={areas.data ?? []}
            cols={est.mapCols}
            rows={est.mapRows}
            selectedId={selected}
            onSelect={setSelected}
            onMove={move}
          />
        </div>

        <Card className="order-3 p-4">
          {sel ? (
            <EquipmentEditor key={sel.id} eq={sel} equipment={equipment} onChange={(p) => move(sel.id, p)} onDeleted={() => setSelected(null)} />
          ) : (
            <div className="py-8 text-center text-sm text-muted">
              <MousePointerClick className="mx-auto mb-2 size-7 text-faint" />
              Toque em um equipamento para editar.
              <br />
              Arraste para mudar de lugar.
            </div>
          )}
        </Card>
      </div>
      {adding && <AddEquipmentSheet type={adding} onClose={() => setAdding(null)} onCreated={(id) => setSelected(id)} />}
    </div>
  );
}

function SaveState({ saving }: { saving: boolean }) {
  return (
    <span className={cn("flex items-center gap-2 text-sm font-semibold", saving ? "text-muted" : "text-ok-ink")}>
      {saving ? <Loader2 className="size-4 animate-spin" /> : <span className="size-2 rounded-full bg-ok" />}
      {saving ? "Salvando…" : "Tudo salvo"}
    </span>
  );
}

function MapSizeControl() {
  const { eid, est } = useEst();
  const qc = useQueryClient();
  const [cols, setCols] = useState(est.mapCols);
  const [rows, setRows] = useState(est.mapRows);
  const [busy, setBusy] = useState(false);
  const dirty = cols !== est.mapCols || rows !== est.mapRows;
  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="mb-2 text-sm font-semibold">Tamanho da planta</div>
      <div className="flex items-center gap-2">
        <Input type="number" min={6} max={40} value={cols} onChange={(e) => setCols(Number(e.target.value))} className="h-10 w-16 px-2 text-center" aria-label="Colunas" />
        <span className="text-muted">×</span>
        <Input type="number" min={4} max={40} value={rows} onChange={(e) => setRows(Number(e.target.value))} className="h-10 w-16 px-2 text-center" aria-label="Linhas" />
        <span className="text-[12px] text-muted">células</span>
      </div>
      {dirty && (
        <Button
          size="sm"
          className="mt-2"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.patch(`/e/${eid}`, { mapCols: cols, mapRows: rows });
              await qc.invalidateQueries({ queryKey: keys.est(eid) });
              toast.success("Tamanho atualizado");
            } catch (err) {
              toast.error(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          Aplicar tamanho
        </Button>
      )}
    </div>
  );
}

function AddEquipmentSheet({ type, onClose, onCreated }: { type: EquipmentType; onClose: () => void; onCreated: (id: string) => void }) {
  const { eid } = useEst();
  const areas = useAreas(eid);
  const locations = useLocations(eid);
  const qc = useQueryClient();
  const count = (locations.data ?? []).filter((l) => l.type === type).length;
  const [name, setName] = useState(count ? `${EQUIPMENT[type].label} ${count + 1}` : EQUIPMENT[type].label);
  const [areaId, setAreaId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<Location>(`/e/${eid}/locations`, { type, name, areaId: areaId || null });
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
      toast.success(`${r.name} adicionado ao mapa`);
      onCreated(r.id);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Adicionar ${EQUIPMENT[type].label.toLowerCase()}`}
      footer={
        <Button block size="lg" onClick={submit} loading={busy} disabled={!name.trim()}>
          Colocar no mapa
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-2xl bg-paper-2/70 p-3">
          <EquipmentBadge type={type} />
          <div className="text-sm text-muted">
            {EQUIPMENT[type].hint}
            {EQUIPMENT[type].temperature && <> · {EQUIPMENT[type].temperature}</>}
          </div>
        </div>
        <Field label="Nome" error={error}>
          {(id) => <Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Área" optional hint="Ex.: Cozinha fria, Estoque. Crie áreas em Ajustes.">
          {(id) => (
            <Select id={id} value={areaId} onChange={(e) => setAreaId(e.target.value)}>
              <option value="">Sem área</option>
              {areas.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <p className="text-[13px] text-muted">O equipamento entra no primeiro espaço livre. Depois é só arrastar.</p>
      </div>
    </Sheet>
  );
}

function EquipmentEditor({
  eq,
  equipment,
  onChange,
  onDeleted,
}: {
  eq: MapEquipment;
  equipment: MapEquipment[];
  onChange: (p: Placement) => void;
  onDeleted: () => void;
}) {
  const { eid, est } = useEst();
  const areas = useAreas(eid);
  const qc = useQueryClient();
  const [name, setName] = useState(eq.name);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const patch = async (body: Record<string, unknown>, ok?: string) => {
    try {
      await api.patch(`/e/${eid}/locations/${eq.id}`, body);
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
      if (ok) toast.success(ok);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const tryPlacement = (p: Placement) => {
    if (!isValidPlacement(eq.id, p, equipment, est.mapCols, est.mapRows)) {
      toast.error("Não cabe assim: encostaria em outro equipamento ou sairia do mapa.");
      return;
    }
    onChange(p);
  };

  return (
    <div className="space-y-4 animate-fade">
      <div className="flex items-center gap-3">
        <EquipmentBadge type={eq.type} />
        <div className="min-w-0">
          <div className="truncate font-display text-lg font-semibold">{eq.name}</div>
          <div className="font-mono text-[12px] text-muted">{eq.code}</div>
        </div>
      </div>
      <Field label="Nome">
        {(id) => (
          <div className="flex gap-2">
            <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />
            {name !== eq.name && name.trim() && (
              <Button onClick={() => patch({ name }, "Nome atualizado")} className="h-12">
                Salvar
              </Button>
            )}
          </div>
        )}
      </Field>
      <Field label="Área">
        {(id) => (
          <Select id={id} value={eq.areaId ?? ""} onChange={(e) => patch({ areaId: e.target.value || null }, "Área atualizada")}>
            <option value="">Sem área</option>
            {areas.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Tipo">
        {(id) => (
          <Select id={id} value={eq.type} onChange={(e) => patch({ type: e.target.value }, "Tipo atualizado")}>
            {EQUIPMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {EQUIPMENT[t].label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <div>
        <div className="mb-2 text-sm font-semibold">Tamanho e posição</div>
        <div className="grid grid-cols-3 gap-2">
          <SizeStepper label="Largura" value={eq.sizeW} onChange={(v) => tryPlacement({ ...eq, sizeW: v })} />
          <SizeStepper label="Fundo" value={eq.sizeD} onChange={(v) => tryPlacement({ ...eq, sizeD: v })} />
          <button
            onClick={() => tryPlacement({ ...eq, rot: (eq.rot + 1) % 4 })}
            className="flex flex-col items-center justify-center gap-1 rounded-2xl border border-line-strong py-2 text-[12px] font-semibold hover:border-ink-5 active:scale-95"
          >
            <RotateCw className="size-5" /> Girar
          </button>
        </div>
      </div>
      <Link to="/e/$eid/locais/$locId" params={{ eid, locId: eq.id }} className="block">
        <Button variant="outline" block>
          Prateleiras e compartimentos
        </Button>
      </Link>
      <Button variant="ghost" block className="text-expired-ink" icon={<Trash2 className="size-4" />} onClick={() => setConfirm(true)}>
        Remover do mapa
      </Button>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Remover ${eq.name}?`}
        confirmLabel="Remover"
        danger
        loading={busy}
        onConfirm={async () => {
          setBusy(true);
          try {
            await api.del(`/e/${eid}/locations/${eq.id}`);
            await qc.invalidateQueries({ queryKey: keys.est(eid) });
            toast.success("Equipamento removido. O histórico continua guardado.");
            setConfirm(false);
            onDeleted();
          } catch (err) {
            toast.error(errorMessage(err));
            setConfirm(false);
          } finally {
            setBusy(false);
          }
        }}
      >
        Só é possível remover locais vazios. As movimentações antigas continuam no histórico.
      </ConfirmDialog>
    </div>
  );
}

function SizeStepper({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="rounded-2xl border border-line-strong p-1.5 text-center">
      <div className="text-[11px] font-semibold text-muted">{label}</div>
      <div className="flex items-center justify-between">
        <button className="size-7 rounded-lg text-lg font-bold hover:bg-paper-2" onClick={() => value > 1 && onChange(value - 1)} aria-label={`Diminuir ${label}`}>
          −
        </button>
        <span className="font-display font-bold">{value}</span>
        <button className="size-7 rounded-lg text-lg font-bold hover:bg-paper-2" onClick={() => value < 8 && onChange(value + 1)} aria-label={`Aumentar ${label}`}>
          +
        </button>
      </div>
    </div>
  );
}
