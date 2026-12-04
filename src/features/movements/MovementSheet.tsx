import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRightLeft,
  ArrowUpFromLine,
  ChevronDown,
  ClipboardCheck,
  PackageOpen,
  Search,
  SlidersHorizontal,
  Trash2,
  Loader2,
} from "lucide-react";
import {
  ADJUSTMENT_REASONS,
  LOSS_REASONS,
  METRIC,
  MOVEMENT_LABEL,
  MOVEMENT_PERMISSION,
  type MovementType,
  type Unit,
} from "@shared/domain";
import { Button, Chip, Field, Input, QtyStepper, Select, Sheet, StatusPill, Textarea, parseQty } from "@/components/ui";
import { EquipmentBadge } from "@/components/brand";
import { useEst } from "@/lib/est-context";
import { useAreas, useInvalidate, useItems, useLocations, useStock } from "@/lib/queries";
import { api, ApiError, errorMessage } from "@/lib/api";
import { addDaysISO, day, expiryKind, expiryText, num, qty as fmtQty, unitShort } from "@/lib/format";
import type { Item, Location, MovementResult, StockLine } from "@/lib/types";
import { cn, newRequestId, vibrate } from "@/lib/utils";

export interface MovementPreset {
  type?: MovementType;
  locationId?: string;
  itemId?: string;
  lotId?: string;
}

const Ctx = createContext<{ open: (p: MovementPreset) => void }>({ open: () => undefined });
export const useMovementSheet = () => useContext(Ctx);

export function MovementProvider({ children }: { children: ReactNode }) {
  const [preset, setPreset] = useState<MovementPreset | null>(null);
  const [nonce, setNonce] = useState(0);
  const open = useCallback((p: MovementPreset) => {
    setPreset(p);
    setNonce((n) => n + 1);
  }, []);
  return (
    <Ctx.Provider value={{ open }}>
      {children}
      {preset && <MovementFlow key={nonce} preset={preset} onClose={() => setPreset(null)} />}
    </Ctx.Provider>
  );
}

// ------------------------------------------------------------------ apresentação dos tipos

export const TYPE_UI: Record<MovementType, { icon: ReactNode; tone: string; hint: string }> = {
  entry: { icon: <ArrowDownToLine className="size-6" />, tone: "bg-lime text-ink", hint: "Chegou mercadoria" },
  withdrawal: { icon: <ArrowUpFromLine className="size-6" />, tone: "bg-ink text-lime", hint: "Usou na produção" },
  transfer: { icon: <ArrowRightLeft className="size-6" />, tone: "bg-ink text-paper", hint: "Mudou de lugar" },
  loss: { icon: <Trash2 className="size-6" />, tone: "bg-expired-soft text-expired-ink", hint: "Estragou ou venceu" },
  open: { icon: <PackageOpen className="size-6" />, tone: "bg-soon-soft text-soon-ink", hint: "Abriu embalagem" },
  count: { icon: <ClipboardCheck className="size-6" />, tone: "bg-low-soft text-low-ink", hint: "Conferir o que existe" },
  adjustment: { icon: <SlidersHorizontal className="size-6" />, tone: "bg-diverge-soft text-diverge-ink", hint: "Corrigir saldo" },
};

const OUT_TYPES: MovementType[] = ["withdrawal", "loss", "transfer", "open", "adjustment"];

// ------------------------------------------------------------------ utilidades

export function locationLabel(locations: Location[] | undefined, id: string | undefined | null): string {
  if (!id || !locations) return "";
  const l = locations.find((x) => x.id === id);
  if (!l) return "";
  if (l.parentId) {
    const p = locations.find((x) => x.id === l.parentId);
    return p ? `${p.name} › ${l.name}` : l.name;
  }
  return l.name;
}

function unitOptions(item: Item): Array<{ unit: string; factor: number }> {
  const out = [{ unit: item.baseUnit, factor: 1 }];
  for (const [unit, m] of Object.entries(METRIC)) {
    if (m!.base === item.baseUnit) out.push({ unit, factor: m!.factor });
  }
  const own = METRIC[item.baseUnit as Unit];
  if (own) out.push({ unit: own.base, factor: 1 / own.factor });
  for (const u of item.units) if (!out.some((o) => o.unit === u.unit)) out.push(u);
  return out;
}

/** Locais ordenados por área, com compartimentos logo abaixo do equipamento. */
export function useLocationTree() {
  const { eid } = useEst();
  const locations = useLocations(eid);
  const areas = useAreas(eid);
  return useMemo(() => {
    const all = locations.data ?? [];
    const equipment = all.filter((l) => !l.parentId);
    const groups = [
      ...(areas.data ?? []).map((a) => ({ id: a.id, name: a.name, color: a.color })),
      { id: null as string | null, name: "Sem área", color: "#A9B4BE" },
    ]
      .map((g) => ({
        ...g,
        items: equipment
          .filter((e) => e.areaId === g.id)
          .map((e) => ({ equipment: e, children: all.filter((c) => c.parentId === e.id) })),
      }))
      .filter((g) => g.items.length);
    return { all, groups, loading: locations.isLoading || areas.isLoading };
  }, [locations.data, areas.data, locations.isLoading, areas.isLoading]);
}

function LocationSelect({
  value,
  onChange,
  only,
  exclude,
  quantities,
  placeholder = "Escolha o local",
}: {
  value: string | undefined;
  onChange: (id: string) => void;
  only?: Set<string>;
  exclude?: string;
  quantities?: Map<string, string>;
  placeholder?: string;
}) {
  const tree = useLocationTree();
  return (
    <Select value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
      <option value="" disabled>
        {placeholder}
      </option>
      {tree.groups.map((g) => (
        <optgroup key={g.id ?? "none"} label={g.name}>
          {g.items.flatMap(({ equipment, children }) =>
            [equipment, ...children]
              .filter((l) => (!only || only.has(l.id)) && l.id !== exclude)
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.parentId ? `   ↳ ${l.name}` : l.name}
                  {quantities?.get(l.id) ? ` · ${quantities.get(l.id)}` : ""}
                </option>
              )),
          )}
        </optgroup>
      ))}
    </Select>
  );
}

// ------------------------------------------------------------------ fluxo

type Step = "type" | "item" | "form" | "done";

function MovementFlow({ preset, onClose }: { preset: MovementPreset; onClose: () => void }) {
  const { eid, est, can } = useEst();
  const navigate = useNavigate();
  const items = useItems(eid);
  const stock = useStock(eid);
  const tree = useLocationTree();
  const invalidate = useInvalidate(eid);

  const presetLot = preset.lotId ? stock.data?.find((s) => s.lotId === preset.lotId) : undefined;

  const [type, setType] = useState<MovementType | undefined>(preset.type);
  const [itemId, setItemId] = useState<string | undefined>(preset.itemId ?? presetLot?.itemId);
  const [locationId, setLocationId] = useState<string | undefined>(preset.locationId ?? presetLot?.locationId);
  const [toLocationId, setToLocationId] = useState<string | undefined>();
  const [lotId, setLotId] = useState<string | undefined>(preset.lotId);
  const [step, setStep] = useState<Step>(() => (!preset.type ? "type" : preset.itemId || preset.lotId ? "form" : "item"));
  const [result, setResult] = useState<MovementResult | null>(null);
  const [requestId, setRequestId] = useState(newRequestId);

  // Quando o lote vem do QR, o item e o local chegam depois que o estoque carrega.
  useEffect(() => {
    if (presetLot) {
      setItemId((v) => v ?? presetLot.itemId);
      setLocationId((v) => v ?? presetLot.locationId);
    }
  }, [presetLot]);

  const item = items.data?.find((i) => i.id === itemId);
  const allowedTypes = (Object.keys(MOVEMENT_LABEL) as MovementType[]).filter((t) => can(MOVEMENT_PERMISSION[t]));

  const chooseType = (t: MovementType) => {
    if (t === "count") {
      onClose();
      navigate({ to: "/e/$eid/contagem", params: { eid }, search: locationId ? { local: locationId } : {} });
      return;
    }
    setType(t);
    setStep(itemId ? "form" : "item");
  };

  const restart = () => {
    setResult(null);
    setRequestId(newRequestId());
    setItemId(preset.itemId);
    setLotId(undefined);
    setToLocationId(undefined);
    setType(undefined);
    setStep("type");
  };

  const title =
    step === "done" ? null : step === "type" ? (
      "O que você vai registrar?"
    ) : (
      <span className="flex items-center gap-2">
        {(step === "item" || (step === "form" && !preset.itemId && !preset.lotId)) && (
          <button
            aria-label="Voltar"
            onClick={() => setStep(step === "form" ? "item" : preset.type ? "item" : "type")}
            className="-ml-2 rounded-lg p-1.5 hover:bg-ink/5"
          >
            <ArrowLeft className="size-5" />
          </button>
        )}
        {type && MOVEMENT_LABEL[type].label}
      </span>
    );

  return (
    <Sheet open onClose={onClose} title={title ?? undefined} wide>
      {step === "type" && (
        <div className="space-y-3 pt-1">
          {locationId && (
            <ContextBar locationId={locationId} itemName={item?.name} locations={tree.all} />
          )}
          <div className="grid grid-cols-2 gap-2.5">
            {allowedTypes.map((t, i) => (
              <button
                key={t}
                onClick={() => chooseType(t)}
                style={{ animationDelay: `${i * 30}ms` }}
                className={cn(
                  "flex min-h-28 flex-col items-start justify-between rounded-2xl p-4 text-left transition animate-rise active:scale-[0.97]",
                  t === "entry" ? "col-span-2 min-h-24 flex-row items-center gap-4 sm:col-span-1 sm:flex-col sm:items-start" : "",
                  TYPE_UI[t].tone,
                )}
              >
                {TYPE_UI[t].icon}
                <span>
                  <span className="block font-display text-lg leading-tight font-semibold">{MOVEMENT_LABEL[t].label}</span>
                  <span className="block text-[13px] opacity-75">{TYPE_UI[t].hint}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {step === "item" && type && (
        <ItemPicker
          type={type}
          locationId={locationId}
          items={items.data ?? []}
          stock={stock.data ?? []}
          locations={tree.all}
          loading={items.isLoading || stock.isLoading || (!!locationId && tree.loading)}
          onPick={(id, lot) => {
            setItemId(id);
            if (lot) {
              setLotId(lot.lotId);
              setLocationId(lot.locationId);
            }
            setStep("form");
          }}
        />
      )}

      {step === "form" && type && item && (
        <MovementForm
          key={`${type}-${item.id}`}
          type={type}
          item={item}
          today={est.today}
          stock={(stock.data ?? []).filter((s) => s.itemId === item.id)}
          locations={tree.all}
          locationId={locationId}
          setLocationId={setLocationId}
          toLocationId={toLocationId}
          setToLocationId={setToLocationId}
          lotId={lotId}
          setLotId={setLotId}
          requestId={requestId}
          onDone={(r) => {
            vibrate([10, 40, 18]);
            setResult(r);
            setStep("done");
            invalidate();
          }}
        />
      )}
      {step === "form" && type && !item && <div className="py-10 text-center text-muted">Carregando…</div>}

      {step === "done" && result && (
        <Done
          result={result}
          onAnother={restart}
          onClose={onClose}
          eid={eid}
          locationId={type === "transfer" ? toLocationId : locationId}
        />
      )}
    </Sheet>
  );
}

function ContextBar({ locationId, itemName, locations }: { locationId: string; itemName?: string; locations: Location[] }) {
  const loc = locations.find((l) => l.id === locationId);
  if (!loc) return null;
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-paper-2/70 p-3">
      <EquipmentBadge type={loc.parentId ? "compartment" : loc.type} size="sm" />
      <div className="min-w-0 text-sm">
        <div className="text-muted">Local</div>
        <div className="truncate font-semibold">
          {locationLabel(locations, locationId)}
          {itemName && <span className="font-normal text-muted"> · {itemName}</span>}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ escolha do item

function ItemPicker({
  type,
  locationId,
  items,
  stock,
  locations,
  loading,
  onPick,
}: {
  type: MovementType;
  locationId?: string;
  items: Item[];
  stock: StockLine[];
  locations: Location[];
  loading?: boolean;
  onPick: (itemId: string, lot?: StockLine) => void;
}) {
  const { eid, can } = useEst();
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const isOut = OUT_TYPES.includes(type);
  const scopeIds = useMemo(() => {
    if (!locationId) return null;
    const loc = locations.find((l) => l.id === locationId);
    // No equipamento, considera também os compartimentos dele.
    return new Set([locationId, ...(loc && !loc.parentId ? locations.filter((l) => l.parentId === loc.id).map((l) => l.id) : [])]);
  }, [locationId, locations]);

  const inScope = stock.filter((s) => !scopeIds || scopeIds.has(s.locationId));
  const totals = new Map<string, number>();
  for (const s of inScope) totals.set(s.itemId, (totals.get(s.itemId) ?? 0) + s.quantity);

  const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const list = items
    .filter((i) => (isOut ? totals.has(i.id) : true))
    .filter((i) => !q || norm(`${i.name} ${i.category}`).includes(norm(q)))
    .sort((a, b) => Number(totals.has(b.id)) - Number(totals.has(a.id)) || a.name.localeCompare(b.name));

  if (creating) {
    return (
      <QuickItem
        eid={eid}
        initialName={q}
        onCancel={() => setCreating(false)}
        onCreated={(id) => {
          onPick(id);
        }}
      />
    );
  }

  return (
    <div className="space-y-3 pt-1">
      {locationId && <ContextBar locationId={locationId} locations={locations} />}
      <label className="relative block">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-faint" />
        <Input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={isOut ? "Buscar item neste local" : "Buscar ingrediente"}
          className="pl-11"
        />
      </label>
      <div className="space-y-1.5">
        {list.map((i) => {
          const total = totals.get(i.id);
          const lines = inScope.filter((s) => s.itemId === i.id);
          const worst = lines.find((l) => l.status === "expired") ?? lines.find((l) => l.status === "soon");
          return (
            <button
              key={i.id}
              onClick={() => onPick(i.id, isOut && lines.length === 1 && type !== "transfer" ? lines[0] : undefined)}
              className="flex w-full items-center gap-3 rounded-2xl border border-line bg-card p-3.5 text-left transition hover:border-ink-5 active:scale-[0.99]"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[16px] font-semibold">{i.name}</div>
                <div className="text-[13px] text-muted">{i.category}</div>
              </div>
              {worst && <StatusPill kind={expiryKind(worst.status)!}>{expiryText(worst.daysLeft, worst.expiresAt)}</StatusPill>}
              {total != null && (
                <div className="text-right font-display text-lg font-bold tabular">{fmtQty(total, i.baseUnit)}</div>
              )}
            </button>
          );
        })}
        {!list.length && loading && (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong p-6 text-[15px] text-muted">
            <Loader2 className="size-4 animate-spin" /> Carregando itens…
          </div>
        )}
        {!list.length && !loading && (
          <div className="rounded-2xl border border-dashed border-line-strong p-6 text-center text-[15px] text-muted">
            {isOut
              ? locationId
                ? "Nenhum item com saldo neste local."
                : "Nenhum item com saldo."
              : items.length
                ? "Nenhum ingrediente com esse nome."
                : "Nenhum ingrediente cadastrado ainda."}
          </div>
        )}
      </div>
      {!isOut && can("items.manage") && (
        <Button variant="outline" block onClick={() => setCreating(true)}>
          + Cadastrar {q ? `“${q}”` : "novo ingrediente"}
        </Button>
      )}
    </div>
  );
}

function QuickItem({
  eid,
  initialName,
  onCancel,
  onCreated,
}: {
  eid: string;
  initialName: string;
  onCancel: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState(initialName);
  const [unit, setUnit] = useState<string>("kg");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const invalidate = useInvalidate(eid);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ id: string }>(`/e/${eid}/items`, { name, baseUnit: unit, category: "Geral" });
      await invalidate();
      onCreated(r.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4 pt-1">
      <Field label="Nome do ingrediente" error={error}>
        {(id) => <Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <div>
        <div className="mb-2 text-sm font-semibold">Unidade principal</div>
        <div className="flex flex-wrap gap-2">
          {["kg", "g", "L", "ml", "un", "pct", "cx", "dz"].map((u) => (
            <Chip key={u} active={unit === u} onClick={() => setUnit(u)}>
              {unitShort(u)}
            </Chip>
          ))}
        </div>
        <p className="mt-2 text-[13px] text-muted">Categoria, mínimo e conversões podem ser completados depois em Estoque.</p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" block onClick={onCancel}>
          Voltar
        </Button>
        <Button block onClick={submit} loading={busy} disabled={!name.trim()}>
          Cadastrar e continuar
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ formulário

function MovementForm({
  type,
  item,
  today,
  stock,
  locations,
  locationId,
  setLocationId,
  toLocationId,
  setToLocationId,
  lotId,
  setLotId,
  requestId,
  onDone,
}: {
  type: MovementType;
  item: Item;
  today: string;
  stock: StockLine[];
  locations: Location[];
  locationId?: string;
  setLocationId: (v: string | undefined) => void;
  toLocationId?: string;
  setToLocationId: (v: string | undefined) => void;
  lotId?: string;
  setLotId: (v: string | undefined) => void;
  requestId: string;
  onDone: (r: MovementResult) => void;
}) {
  const { eid } = useEst();
  const units = unitOptions(item);
  const [unit, setUnit] = useState(item.baseUnit);
  const [qty, setQty] = useState(type === "entry" ? "" : "1");
  const [expiresMode, setExpiresMode] = useState<"default" | "custom" | "none" | number>(
    item.shelfLifeDays != null ? "default" : "custom",
  );
  const [expiresAt, setExpiresAt] = useState("");
  const [more, setMore] = useState(false);
  const [supplier, setSupplier] = useState("");
  const [supplierLot, setSupplierLot] = useState("");
  const [receivedAt, setReceivedAt] = useState(today);
  const [reason, setReason] = useState("");
  const [reasonText, setReasonText] = useState("");
  const [notes, setNotes] = useState("");
  const [openAll, setOpenAll] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; available?: number } | null>(null);

  const isOut = type !== "entry";
  const factor = units.find((u) => u.unit === unit)?.factor ?? 1;

  // Locais onde o item tem saldo (para saídas), com o total em cada um.
  const scopeOf = (id?: string) => {
    if (!id) return new Set<string>();
    const loc = locations.find((l) => l.id === id);
    if (loc && !loc.parentId) return new Set([id, ...locations.filter((l) => l.parentId === id).map((l) => l.id)]);
    return new Set([id]);
  };
  const qtyByLocation = new Map<string, number>();
  for (const s of stock) qtyByLocation.set(s.locationId, (qtyByLocation.get(s.locationId) ?? 0) + s.quantity);

  // Se o local escolhido é um equipamento cujo estoque está em compartimentos, pede o compartimento exato.
  const exactLocation = useMemo(() => {
    if (!isOut || !locationId) return locationId;
    if (qtyByLocation.has(locationId)) return locationId;
    const inside = [...scopeOf(locationId)].filter((id) => qtyByLocation.has(id));
    return inside.length === 1 ? inside[0] : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOut, locationId, stock]);

  useEffect(() => {
    if (isOut && exactLocation && exactLocation !== locationId) setLocationId(exactLocation);
    if (isOut && !locationId && qtyByLocation.size === 1) setLocationId([...qtyByLocation.keys()][0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exactLocation]);

  const lotsHere = stock
    .filter((s) => s.locationId === locationId)
    .sort((a, b) => (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999"));
  const needsLot = type === "open" || type === "adjustment";
  useEffect(() => {
    if (needsLot && !lotsHere.some((l) => l.lotId === lotId)) {
      const first = type === "open" ? (lotsHere.find((l) => !l.openedAt) ?? lotsHere[0]) : lotsHere[0];
      setLotId(first?.lotId);
    }
    if (!needsLot && lotId && !lotsHere.some((l) => l.lotId === lotId)) setLotId(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId, needsLot]);

  const lot = lotsHere.find((l) => l.lotId === lotId);
  // Retirada e transferência automáticas não usam lote vencido (o servidor aplica a mesma regra).
  const skipsExpired = type === "withdrawal" || type === "transfer";
  const expiredHere = skipsExpired ? lotsHere.filter((l) => l.status === "expired") : [];
  const usableLots = skipsExpired ? lotsHere.filter((l) => l.status !== "expired") : lotsHere;
  const availableBase = lot ? lot.quantity : usableLots.reduce((s, l) => s + l.quantity, 0);
  const available = Math.floor((availableBase / factor) * 1000) / 1000;
  const n = parseQty(qty);

  const defaultExpiry = item.shelfLifeDays != null ? addDaysISO(receivedAt || today, item.shelfLifeDays) : null;
  const expiry =
    expiresMode === "none"
      ? null
      : expiresMode === "default"
        ? defaultExpiry
        : expiresMode === "custom"
          ? expiresAt || undefined
          : addDaysISO(receivedAt || today, expiresMode);

  const openedExpiry =
    item.openedShelfLifeDays != null
      ? (() => {
          const after = addDaysISO(today, item.openedShelfLifeDays);
          return lot?.expiresAt && lot.expiresAt < after ? lot.expiresAt : after;
        })()
      : (lot?.expiresAt ?? null);

  const reasons = type === "loss" ? LOSS_REASONS : ADJUSTMENT_REASONS;
  const finalReason = reason === "Outro" || type === "adjustment" ? [reason !== "Outro" ? reason : "", reasonText].filter(Boolean).join(": ") : reason;

  let blocker: string | null = null;
  if (!locationId) blocker = type === "transfer" ? "Escolha a origem" : "Escolha o local";
  else if (type === "transfer" && !toLocationId) blocker = "Escolha o destino";
  else if (needsLot && !lot) blocker = "Escolha o lote";
  else if (type === "withdrawal" && lot?.status === "expired") blocker = "Lote vencido: registre como perda";
  else if (type === "adjustment" && (qty === "" || n < 0)) blocker = "Informe o saldo correto";
  else if (type !== "adjustment" && !(type === "open" && openAll) && n <= 0) blocker = "Informe a quantidade";
  else if (isOut && type !== "adjustment" && !(type === "open" && openAll) && n > available + 1e-9)
    blocker = `Só há ${num(available)} ${unitShort(unit)}`;
  else if (type === "entry" && expiresMode === "custom" && !expiresAt) blocker = "Informe a validade";
  else if (type === "loss" && !reason) blocker = "Escolha o motivo";
  else if (type === "adjustment" && finalReason.trim().length < 3) blocker = "Explique o motivo do ajuste";

  const submit = async () => {
    if (blocker) return;
    setBusy(true);
    setError(null);
    const common = { clientRequestId: requestId, notes: notes || null };
    let body: Record<string, unknown>;
    switch (type) {
      case "entry":
        body = {
          ...common,
          type,
          itemId: item.id,
          locationId,
          quantity: n,
          unit,
          expiresAt: expiry ?? null,
          receivedAt: receivedAt || undefined,
          supplier: supplier || null,
          supplierLot: supplierLot || null,
        };
        break;
      case "withdrawal":
      case "loss":
        body = { ...common, type, itemId: item.id, locationId, lotId: lotId ?? null, quantity: n, unit, reason: finalReason };
        break;
      case "transfer":
        body = { ...common, type, itemId: item.id, fromLocationId: locationId, toLocationId, lotId: lotId ?? null, quantity: n, unit };
        break;
      case "open":
        body = { ...common, type, lotId, locationId, ...(openAll ? {} : { quantity: n, unit }) };
        break;
      default:
        body = { ...common, type, lotId, locationId, newQuantity: n, unit, reason: finalReason };
    }
    try {
      const r = await api.post<MovementResult>(`/e/${eid}/movements`, body);
      onDone(r);
    } catch (e) {
      const details = e instanceof ApiError ? (e.details as { availableInUnit?: number } | undefined) : undefined;
      setError({ message: errorMessage(e), available: details?.availableInUnit });
      vibrate([30, 60, 30]);
    } finally {
      setBusy(false);
    }
  };

  const verb =
    type === "entry"
      ? `Registrar entrada${n > 0 ? ` de ${num(n)} ${unitShort(unit)}` : ""}`
      : type === "withdrawal"
        ? `Retirar${n > 0 ? ` ${num(n)} ${unitShort(unit)}` : ""}`
        : type === "transfer"
          ? `Transferir${n > 0 ? ` ${num(n)} ${unitShort(unit)}` : ""}`
          : type === "loss"
            ? `Registrar perda${n > 0 ? ` de ${num(n)} ${unitShort(unit)}` : ""}`
            : type === "open"
              ? "Marcar como aberto"
              : "Salvar ajuste";

  return (
    <div className="space-y-5 pt-1">
      {/* Item */}
      <div className="flex items-center gap-3 rounded-2xl bg-ink p-4 text-paper">
        <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl", TYPE_UI[type].tone)}>
          {TYPE_UI[type].icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-xl leading-tight font-semibold">{item.name}</div>
          <div className="text-[13px] text-smoke">
            {item.category} · total no restaurante {fmtQty(item.total, item.baseUnit)}
          </div>
        </div>
      </div>

      {/* Locais */}
      {type === "entry" ? (
        <Field label="Onde vai guardar?">
          {() => (
            <LocationSelect
              value={locationId}
              onChange={setLocationId}
              quantities={new Map([...qtyByLocation].map(([k, v]) => [k, `já tem ${fmtQty(v, item.baseUnit)}`]))}
            />
          )}
        </Field>
      ) : (
        <Field label={type === "transfer" ? "De onde sai?" : "De onde?"}>
          {() => (
            <LocationSelect
              value={locationId}
              onChange={(v) => {
                setLocationId(v);
                setLotId(undefined);
              }}
              only={new Set(qtyByLocation.keys())}
              quantities={new Map([...qtyByLocation].map(([k, v]) => [k, fmtQty(v, item.baseUnit)]))}
            />
          )}
        </Field>
      )}
      {type === "transfer" && (
        <Field label="Para onde vai?">
          {() => (
            <LocationSelect
              value={toLocationId}
              onChange={setToLocationId}
              exclude={locationId}
              placeholder="Escolha o destino"
              quantities={new Map([...qtyByLocation].map(([k, v]) => [k, `já tem ${fmtQty(v, item.baseUnit)}`]))}
            />
          )}
        </Field>
      )}

      {/* Lote */}
      {isOut && locationId && lotsHere.length > 0 && (
        <div>
          <div className="mb-2 flex items-baseline justify-between text-sm font-semibold">
            {needsLot ? "Qual lote?" : "Lote"}
            {!needsLot && <span className="text-xs font-normal text-muted">o que vence primeiro sai primeiro</span>}
          </div>
          <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 no-scrollbar">
            {!needsLot && (
              <LotChip
                active={!lotId}
                onClick={() => setLotId(undefined)}
                title="Automático"
                subtitle={`${fmtQty(usableLots.reduce((s, l) => s + l.quantity, 0), item.baseUnit)} ${skipsExpired ? "na validade" : "no local"}`}
              />
            )}
            {lotsHere.map((l) => (
              <LotChip
                key={l.lotId}
                active={lotId === l.lotId}
                onClick={() => setLotId(l.lotId)}
                title={l.lotCode}
                subtitle={`${fmtQty(l.quantity, item.baseUnit)} · ${l.expiresAt ? day(l.expiresAt) : "sem validade"}`}
                status={l.status}
                opened={!!l.openedAt}
              />
            ))}
          </div>
          {expiredHere.length > 0 && !lotId && (
            <p className="mt-2 rounded-xl bg-expired-soft px-3 py-2 text-[13px] font-medium text-expired-ink">
              {fmtQty(expiredHere.reduce((s, l) => s + l.quantity, 0), item.baseUnit)} vencido aqui não entra
              {type === "withdrawal" ? " na retirada. Registre como perda." : " na escolha automática."}
            </p>
          )}
        </div>
      )}

      {/* Quantidade */}
      {type === "open" ? (
        <div className="space-y-3">
          <div className="flex gap-2">
            <Chip active={openAll} onClick={() => setOpenAll(true)}>
              Abrir tudo deste lote
            </Chip>
            <Chip active={!openAll} onClick={() => setOpenAll(false)}>
              Abrir só uma parte
            </Chip>
          </div>
          {!openAll && renderQty()}
          <div className="rounded-2xl bg-soon-soft p-3.5 text-[14px] text-soon-ink">
            <b>Validade depois de aberto:</b> {openedExpiry ? dayLabel(openedExpiry, today) : "sem validade"}
            {item.openedShelfLifeDays != null && (
              <span className="opacity-80"> · regra: {item.openedShelfLifeDays} {item.openedShelfLifeDays === 1 ? "dia" : "dias"} depois de aberto</span>
            )}
            {!openAll && <div className="mt-1">A parte aberta ganha uma nova etiqueta e um QR próprio.</div>}
          </div>
        </div>
      ) : (
        renderQty()
      )}

      {/* Validade (entrada) */}
      {type === "entry" && (
        <div>
          <div className="mb-2 text-sm font-semibold">Validade</div>
          <div className="flex flex-wrap gap-2">
            {defaultExpiry && (
              <Chip active={expiresMode === "default"} onClick={() => setExpiresMode("default")}>
                {day(defaultExpiry)} <span className="font-normal opacity-70">padrão</span>
              </Chip>
            )}
            {[3, 7, 30].map((d) => (
              <Chip key={d} active={expiresMode === d} onClick={() => setExpiresMode(d)}>
                +{d} dias
              </Chip>
            ))}
            <Chip active={expiresMode === "custom"} onClick={() => setExpiresMode("custom")}>
              Outra data
            </Chip>
            <Chip active={expiresMode === "none"} onClick={() => setExpiresMode("none")}>
              Sem validade
            </Chip>
          </div>
          {expiresMode === "custom" && (
            <Input type="date" className="mt-2" value={expiresAt} min={receivedAt} onChange={(e) => setExpiresAt(e.target.value)} />
          )}
          {expiry && <p className="mt-2 text-[13px] text-muted">Validade: {dayLabel(expiry, today)}.</p>}
        </div>
      )}

      {/* Motivo */}
      {(type === "loss" || type === "adjustment") && (
        <div>
          <div className="mb-2 text-sm font-semibold">Motivo {type === "adjustment" && "(obrigatório)"}</div>
          <div className="flex flex-wrap gap-2">
            {reasons.map((r) => (
              <Chip key={r} active={reason === r} onClick={() => setReason(r)}>
                {r}
              </Chip>
            ))}
          </div>
          {(reason === "Outro" || type === "adjustment") && (
            <Textarea
              className="mt-2"
              placeholder={type === "adjustment" ? "Explique o que aconteceu" : "Descreva o motivo"}
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
            />
          )}
        </div>
      )}

      {/* Detalhes opcionais */}
      <div>
        <button
          onClick={() => setMore((v) => !v)}
          className="flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"
        >
          <ChevronDown className={cn("size-4 transition", more && "rotate-180")} />
          {type === "entry" ? "Fornecedor, data de entrada e observação" : "Adicionar observação"}
        </button>
        {more && (
          <div className="mt-3 space-y-3 animate-rise">
            {type === "entry" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Fornecedor" optional>
                    {(id) => <Input id={id} value={supplier} onChange={(e) => setSupplier(e.target.value)} />}
                  </Field>
                  <Field label="Lote do fornecedor" optional>
                    {(id) => <Input id={id} value={supplierLot} onChange={(e) => setSupplierLot(e.target.value)} />}
                  </Field>
                </div>
                <Field label="Data de entrada">
                  {(id) => <Input id={id} type="date" max={today} value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} />}
                </Field>
              </>
            )}
            <Field label="Observação" optional>
              {(id) => <Textarea id={id} value={notes} onChange={(e) => setNotes(e.target.value)} />}
            </Field>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-2xl border border-expired/30 bg-expired-soft p-4 text-[15px] font-medium text-expired-ink animate-pop">
          {error.message}
          {error.available != null && error.available > 0 && type !== "adjustment" && (
            <Button
              size="sm"
              variant="danger"
              className="mt-3"
              onClick={() => {
                setQty(String(error.available).replace(".", ","));
                setError(null);
              }}
            >
              Usar {num(error.available)} {unitShort(unit)}
            </Button>
          )}
        </div>
      )}

      <div className="sticky bottom-0 -mx-5 -mb-5 border-t border-line bg-card/95 px-5 pt-3 pb-5 backdrop-blur safe-bottom">
        <Button size="xl" block onClick={submit} loading={busy} disabled={!!blocker} variant={type === "loss" ? "danger" : "primary"}>
          {blocker ?? verb}
        </Button>
      </div>
    </div>
  );

  function renderQty() {
    return (
      <div>
        <div className="mb-2 flex items-baseline justify-between text-sm font-semibold">
          {type === "adjustment" ? "Saldo correto deste lote" : "Quantidade"}
          {isOut && locationId && (
            <span className="text-xs font-normal text-muted">
              {type === "adjustment" ? "hoje no sistema" : "disponível"}: <b className="text-ink">{num(available)} {unitShort(unit)}</b>
            </span>
          )}
        </div>
        <QtyStepper value={qty} onChange={setQty} unitLabel={unitShort(unit)} autoFocus={type === "entry"} />
        <div className="mt-2.5 flex flex-wrap gap-2">
          {units.length > 1 &&
            units.map((u) => (
              <Chip
                key={u.unit}
                tone="lime"
                active={unit === u.unit}
                onClick={() => setUnit(u.unit)}
                title={u.factor !== 1 ? `1 ${u.unit} = ${num(u.factor)} ${item.baseUnit}` : undefined}
              >
                {unitShort(u.unit)}
                {u.factor !== 1 && <span className="text-xs font-normal opacity-60">={num(u.factor)} {unitShort(item.baseUnit)}</span>}
              </Chip>
            ))}
          {isOut && type !== "adjustment" && available > 0 && (
            <Chip onClick={() => setQty(String(available).replace(".", ","))}>Tudo ({num(available)})</Chip>
          )}
          {!isOut &&
            [1, 5, 10].map((v) => (
              <Chip key={v} onClick={() => setQty(String(v))}>
                {v}
              </Chip>
            ))}
        </div>
      </div>
    );
  }
}

function dayLabel(date: string, today: string) {
  const diff = Math.round((new Date(`${date}T12:00:00Z`).getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 86400000);
  const rel =
    diff === 0 ? "hoje" : diff === 1 ? "amanhã" : diff === -1 ? "ontem" : diff < 0 ? `há ${-diff} dias` : `em ${diff} dias`;
  return `${day(date)} (${rel})`;
}

function LotChip({
  active,
  onClick,
  title,
  subtitle,
  status,
  opened,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  subtitle: string;
  status?: StockLine["status"];
  opened?: boolean;
}) {
  const kind = status ? expiryKind(status) : null;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative flex min-w-[132px] shrink-0 flex-col items-start rounded-2xl border-2 px-3.5 py-2.5 text-left transition active:scale-95",
        active ? "border-ink bg-ink text-paper" : "border-line bg-card",
      )}
    >
      <span className="flex items-center gap-1.5 font-mono text-[13px] font-bold">
        {title}
        {kind && <span className={cn("size-2 rounded-full", kind === "expired" ? "bg-expired" : "bg-soon")} />}
        {opened && <span className="rounded bg-soon px-1 text-[10px] text-ink">aberto</span>}
      </span>
      <span className={cn("text-[12px]", active ? "text-smoke" : "text-muted")}>{subtitle}</span>
    </button>
  );
}

// ------------------------------------------------------------------ confirmação

function Done({
  result,
  onAnother,
  onClose,
  eid,
  locationId,
}: {
  result: MovementResult;
  onAnother: () => void;
  onClose: () => void;
  eid: string;
  locationId?: string;
}) {
  return (
    <div className="flex flex-col items-center pt-6 pb-1 text-center">
      <div className="relative flex size-24 items-center justify-center rounded-full bg-lime animate-pop">
        <span className="absolute inset-0 rounded-full bg-lime animate-pulse-ring" />
        <svg viewBox="0 0 48 48" className="relative size-12">
          <path
            d="M12 25 L21 33 L37 15"
            fill="none"
            stroke="#141619"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="48"
            className="animate-check"
          />
        </svg>
      </div>
      <h3 className="mt-5 font-display text-2xl font-bold tracking-tight">{MOVEMENT_LABEL[result.type].past}</h3>
      <p className="mt-1 max-w-sm text-[15px] text-muted">{result.message}</p>

      <div className="mt-5 w-full rounded-3xl bg-ink p-5 text-left text-paper animate-rise">
        <div className="text-[13px] text-smoke">Saldo agora em {result.locationName}</div>
        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="font-display text-5xl font-bold tracking-tight text-lime tabular">{num(result.locationTotal)}</span>
          <span className="text-lg font-semibold">{unitShort(result.item.baseUnit)}</span>
          <span className="ml-auto text-right text-[13px] text-smoke">
            {result.item.name}
            <br />
            total: {fmtQty(result.itemTotal, result.item.baseUnit)}
          </span>
        </div>
        <div className="mt-4 space-y-1.5 border-t border-ink-4 pt-3">
          {result.lines.map((l) => (
            <Link
              key={l.lotId}
              to="/e/$eid/lotes/$lotId"
              params={{ eid, lotId: l.lotId }}
              onClick={onClose}
              className="flex items-center justify-between gap-3 rounded-xl px-2 py-1.5 text-sm hover:bg-ink-3"
            >
              <span className="font-mono font-bold text-lime">{l.lotCode}</span>
              <span className="text-smoke">{l.expiresAt ? `validade ${day(l.expiresAt)}` : "sem validade"}</span>
              <span className="font-semibold tabular">{fmtQty(l.quantity, result.item.baseUnit)}</span>
            </Link>
          ))}
        </div>
      </div>
      {result.replayed && <p className="mt-3 text-[13px] text-muted">Este registro já havia sido salvo; nada foi duplicado.</p>}

      <div className="mt-5 grid w-full grid-cols-2 gap-2">
        <Button variant="outline" size="lg" onClick={onAnother}>
          Registrar outra
        </Button>
        <Button variant="dark" size="lg" onClick={onClose}>
          Concluir
        </Button>
      </div>
      {locationId && (
        <Link
          to="/e/$eid/locais/$locId"
          params={{ eid, locId: locationId }}
          onClick={onClose}
          className="mt-3 text-sm font-semibold text-muted underline-offset-4 hover:underline"
        >
          Ver o local
        </Link>
      )}
    </div>
  );
}
