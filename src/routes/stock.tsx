import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDownToLine, ArrowUpFromLine, Archive, Pencil, Plus, Printer, Search, Trash2 } from "lucide-react";
import {
  Button,
  Card,
  Chip,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Kbd,
  PageHeader,
  PageSkeleton,
  SectionTitle,
  Select,
  StatusPill,
  Textarea,
} from "@/components/ui";
import { EquipmentBadge } from "@/components/brand";
import { ItemRow, LotRow, MovementRow } from "@/components/rows";
import { useEst } from "@/lib/est-context";
import { keys, useItem, useItems, useLot } from "@/lib/queries";
import { api, errorMessage } from "@/lib/api";
import { day, dayFull, expiryKind, expiryText, plural, qty, relative, unitShort } from "@/lib/format";
import { CATEGORY_SUGGESTIONS, UNITS, UNIT_LABEL, type Unit } from "@shared/domain";
import { useMovementSheet, useLocationTree } from "@/features/movements/MovementSheet";
import { QrCode } from "@/features/qr/QrCode";
import { cn } from "@/lib/utils";

type Filter = "all" | "attention" | "low" | "empty";

export function StockPage() {
  const { eid, can } = useEst();
  const items = useItems(eid);
  const movement = useMovementSheet();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  const list = useMemo(() => {
    const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    return (items.data ?? []).filter((i) => {
      if (q && !norm(`${i.name} ${i.category}`).includes(norm(q))) return false;
      if (cat && i.category !== cat) return false;
      if (filter === "attention" && !(i.expired || i.soon)) return false;
      if (filter === "low" && !i.low) return false;
      if (filter === "empty" && i.total > 0) return false;
      return true;
    });
  }, [items.data, q, cat, filter]);
  const categories = [...new Set((items.data ?? []).map((i) => i.category))].sort();

  if (items.isLoading) return <PageSkeleton />;
  if (items.error) return <ErrorState error={items.error} onRetry={() => items.refetch()} />;

  return (
    <div>
      <PageHeader
        title="Estoque"
        subtitle={`${items.data?.length ?? 0} ingredientes cadastrados`}
        actions={
          <>
            <Button variant="outline" icon={<ArrowDownToLine className="size-4" />} onClick={() => movement.open({ type: "entry" })}>
              Entrada
            </Button>
            {can("items.manage") && (
              <Link to="/e/$eid/estoque/novo" params={{ eid }}>
                <Button variant="dark" icon={<Plus className="size-4" />}>
                  Ingrediente
                </Button>
              </Link>
            )}
          </>
        }
      />
      <div className="sticky top-14 z-20 -mx-4 mb-4 space-y-3 bg-paper/95 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6 lg:static lg:mx-0 lg:bg-transparent lg:px-0 lg:py-0">
        <label className="relative block max-w-xl">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar ingrediente" className="pl-11" />
        </label>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0">
          {(
            [
              ["all", "Todos"],
              ["attention", "Vencendo ou vencidos"],
              ["low", "Abaixo do mínimo"],
              ["empty", "Sem estoque"],
            ] as Array<[Filter, string]>
          ).map(([v, l]) => (
            <Chip key={v} active={filter === v} onClick={() => setFilter(v)}>
              {l}
            </Chip>
          ))}
          <span className="mx-1 w-px shrink-0 bg-line" />
          {categories.map((c) => (
            <Chip key={c} active={cat === c} tone="lime" onClick={() => setCat(cat === c ? null : c)}>
              {c}
            </Chip>
          ))}
        </div>
      </div>
      {!items.data?.length ? (
        <EmptyState
          icon={<Plus className="size-6" />}
          title="Nenhum ingrediente ainda"
          action={
            can("items.manage") && (
              <Link to="/e/$eid/estoque/novo" params={{ eid }}>
                <Button>Cadastrar o primeiro</Button>
              </Link>
            )
          }
        >
          Cadastre os ingredientes que a cozinha usa. Depois registre as entradas com lote e validade.
        </EmptyState>
      ) : list.length ? (
        <div className="grid gap-2.5 lg:grid-cols-2">
          {list.map((i) => (
            <ItemRow key={i.id} item={i} eid={eid} />
          ))}
        </div>
      ) : (
        <EmptyState title="Nada encontrado">Tente outro nome ou limpe os filtros.</EmptyState>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ detalhe do item

export function ItemPage() {
  const { itemId } = useParams({ strict: false }) as { itemId: string };
  const { eid, can } = useEst();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const detail = useItem(eid, itemId);
  const tree = useLocationTree();
  const movement = useMovementSheet();
  const [archive, setArchive] = useState(false);

  if (detail.isLoading) return <PageSkeleton />;
  if (detail.error || !detail.data) return <ErrorState error={detail.error} onRetry={() => detail.refetch()} />;
  const { item, stock, movements } = detail.data;
  const byLoc = new Map<string, { name: string; type: string; total: number; equipmentId: string }>();
  for (const s of stock) {
    const key = s.locationId;
    const cur = byLoc.get(key) ?? {
      name: s.equipmentName !== s.locationName ? `${s.equipmentName} › ${s.locationName}` : s.locationName,
      type: s.equipmentType,
      total: 0,
      equipmentId: s.equipmentId,
    };
    cur.total += s.quantity;
    byLoc.set(key, cur);
  }
  const allowed = tree.all.filter((l) => item.locationIds.includes(l.id));
  const pct = item.minQty ? Math.min(100, (item.total / item.minQty) * 100) : null;

  return (
    <div>
      <PageHeader
        eyebrow={
          <Link to="/e/$eid/estoque" params={{ eid }} className="hover:text-ink">
            ← Estoque
          </Link>
        }
        title={item.name}
        subtitle={item.category}
        actions={
          <>
            {can("items.manage") && (
              <Link to="/e/$eid/estoque/$itemId/editar" params={{ eid, itemId }}>
                <Button variant="outline" icon={<Pencil className="size-4" />}>
                  Editar
                </Button>
              </Link>
            )}
            <Button variant="dark" icon={<ArrowUpFromLine className="size-4" />} onClick={() => movement.open({ type: "withdrawal", itemId })} disabled={!stock.length}>
              Retirar
            </Button>
            <Button icon={<ArrowDownToLine className="size-4" />} onClick={() => movement.open({ type: "entry", itemId })}>
              Entrada
            </Button>
          </>
        }
      />
      <div className="grid *:min-w-0 gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <div className="grid grid-cols-2 divide-x divide-line sm:grid-cols-3">
              <div className="p-4">
                <div className="text-[13px] font-semibold text-muted">Total no restaurante</div>
                <div className="mt-1 font-display text-4xl font-bold tracking-tight tabular">{qty(item.total, item.baseUnit)}</div>
              </div>
              <div className="p-4">
                <div className="text-[13px] font-semibold text-muted">Mínimo desejado</div>
                <div className={cn("mt-1 font-display text-4xl font-bold tracking-tight tabular", item.low && "text-low-ink")}>
                  {item.minQty != null ? qty(item.minQty, item.baseUnit) : "—"}
                </div>
                {pct != null && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper-2">
                    <div className={cn("h-full rounded-full", item.low ? "bg-low" : "bg-ok")} style={{ width: `${Math.max(3, pct)}%` }} />
                  </div>
                )}
              </div>
              <div className="col-span-2 border-t border-line p-4 sm:col-span-1 sm:border-t-0">
                <div className="text-[13px] font-semibold text-muted">Próxima validade</div>
                <div className="mt-1 font-display text-2xl font-bold tracking-tight">{item.nextExpiry ? day(item.nextExpiry) : "—"}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {item.expired > 0 && <StatusPill kind="expired">{plural(item.expired, "vencido", "vencidos")}</StatusPill>}
                  {item.soon > 0 && <StatusPill kind="soon">{item.soon} vencendo</StatusPill>}
                  {item.low && <StatusPill kind="low" />}
                </div>
              </div>
            </div>
          </Card>

          <section>
            <SectionTitle>Lotes, na ordem de uso</SectionTitle>
            {stock.length ? (
              <Card className="p-2">
                {stock.map((s) => (
                  <LotRow key={`${s.lotId}-${s.locationId}`} s={s} eid={eid} showItem={false} />
                ))}
              </Card>
            ) : (
              <EmptyState icon={<ArrowDownToLine className="size-6" />} title="Sem estoque" action={<Button onClick={() => movement.open({ type: "entry", itemId })}>Registrar entrada</Button>}>
                Nenhum lote deste ingrediente está guardado agora.
              </EmptyState>
            )}
          </section>

          <section>
            <SectionTitle>Histórico</SectionTitle>
            <Card className="px-4">
              {movements.length ? (
                <div className="divide-y divide-line">
                  {movements.map((m) => (
                    <MovementRow key={m.id} m={m} eid={eid} />
                  ))}
                </div>
              ) : (
                <p className="py-4 text-sm text-muted">Nenhuma movimentação.</p>
              )}
            </Card>
          </section>
        </div>

        <aside className="space-y-4">
          <Card className="p-4">
            <div className="mb-2 text-sm font-semibold">Onde está</div>
            {byLoc.size ? (
              <div className="space-y-1">
                {[...byLoc.entries()].map(([locId, v]) => (
                  <Link key={locId} to="/e/$eid/locais/$locId" params={{ eid, locId }} className="flex items-center gap-3 rounded-xl p-2 hover:bg-paper-2/60">
                    <EquipmentBadge type={v.type} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{v.name}</span>
                    <span className="font-display font-bold tabular">{qty(v.total, item.baseUnit)}</span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted">Nenhum local com saldo.</p>
            )}
          </Card>
          <Card className="space-y-3 p-4 text-[14px]">
            <Info label="Unidade principal" value={`${UNIT_LABEL[item.baseUnit as Unit]?.many ?? item.baseUnit} (${unitShort(item.baseUnit)})`} />
            {item.units.length > 0 && (
              <Info label="Embalagens" value={item.units.map((u) => `1 ${unitShort(u.unit)} = ${u.factor} ${unitShort(item.baseUnit)}`).join(" · ")} />
            )}
            <Info label="Validade padrão" value={item.shelfLifeDays != null ? `${item.shelfLifeDays} dias após a entrada` : "informada em cada entrada"} />
            <Info label="Depois de aberto" value={item.openedShelfLifeDays != null ? `${item.openedShelfLifeDays} dias` : "mantém a validade do lote"} />
            <Info label="Pode ficar em" value={allowed.length ? allowed.map((l) => l.name).join(", ") : "qualquer local"} />
            {item.notes && <Info label="Observações" value={item.notes} />}
          </Card>
          {can("items.manage") && (
            <Button variant="ghost" className="text-muted" icon={<Archive className="size-4" />} onClick={() => setArchive(true)}>
              Arquivar ingrediente
            </Button>
          )}
        </aside>
      </div>
      <ConfirmDialog
        open={archive}
        onClose={() => setArchive(false)}
        title={`Arquivar ${item.name}?`}
        confirmLabel="Arquivar"
        danger
        onConfirm={async () => {
          try {
            await api.del(`/e/${eid}/items/${item.id}`);
            await qc.invalidateQueries({ queryKey: keys.est(eid) });
            toast.success("Ingrediente arquivado");
            navigate({ to: "/e/$eid/estoque", params: { eid } });
          } catch (err) {
            toast.error(errorMessage(err));
            setArchive(false);
          }
        }}
      >
        Ele some das listas, mas o histórico continua guardado. Só é possível arquivar sem estoque.
      </ConfirmDialog>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[12px] font-semibold tracking-wide text-muted uppercase">{label}</div>
      <div className="mt-0.5">{value}</div>
    </div>
  );
}

// ------------------------------------------------------------------ formulário de ingrediente

export function ItemFormPage() {
  const { itemId } = useParams({ strict: false }) as { itemId?: string };
  const { eid } = useEst();
  const editing = !!itemId;
  const detail = useItem(eid, itemId ?? "");
  if (editing && detail.isLoading) return <PageSkeleton />;
  return <ItemForm key={itemId ?? "new"} initial={editing ? detail.data?.item : undefined} />;
}

function ItemForm({ initial }: { initial?: import("@/lib/types").Item }) {
  const { eid } = useEst();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const tree = useLocationTree();
  const [name, setName] = useState(initial?.name ?? "");
  const [category, setCategory] = useState(initial?.category ?? "");
  const [baseUnit, setBaseUnit] = useState<string>(initial?.baseUnit ?? "kg");
  const [minQty, setMinQty] = useState(initial?.minQty != null ? String(initial.minQty) : "");
  const [shelf, setShelf] = useState(initial?.shelfLifeDays != null ? String(initial.shelfLifeDays) : "");
  const [opened, setOpened] = useState(initial?.openedShelfLifeDays != null ? String(initial.openedShelfLifeDays) : "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [units, setUnits] = useState<Array<{ unit: string; factor: string }>>(
    initial?.units.map((u) => ({ unit: u.unit, factor: String(u.factor) })) ?? [],
  );
  const [locs, setLocs] = useState<string[]>(initial?.locationIds ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      name,
      category: category || "Geral",
      baseUnit,
      minQty: numOrNull(minQty),
      shelfLifeDays: numOrNull(shelf),
      openedShelfLifeDays: numOrNull(opened),
      notes: notes || null,
      units: units.filter((u) => u.factor).map((u) => ({ unit: u.unit, factor: Number(u.factor.replace(",", ".")) })),
      locationIds: locs,
    };
    try {
      if (initial) {
        await api.patch(`/e/${eid}/items/${initial.id}`, body);
        await qc.invalidateQueries({ queryKey: keys.est(eid) });
        toast.success("Ingrediente atualizado");
        navigate({ to: "/e/$eid/estoque/$itemId", params: { eid, itemId: initial.id } });
      } else {
        const r = await api.post<{ id: string }>(`/e/${eid}/items`, body);
        await qc.invalidateQueries({ queryKey: keys.est(eid) });
        toast.success("Ingrediente cadastrado");
        navigate({ to: "/e/$eid/estoque/$itemId", params: { eid, itemId: r.id } });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const packUnits = UNITS.filter((u) => u !== baseUnit && !units.some((x) => x.unit === u));

  return (
    <div className="max-w-2xl">
      <PageHeader
        eyebrow={
          <Link to="/e/$eid/estoque" params={{ eid }} className="hover:text-ink">
            ← Estoque
          </Link>
        }
        title={initial ? `Editar ${initial.name}` : "Novo ingrediente"}
      />
      <form onSubmit={submit} className="space-y-5">
        <Card className="space-y-4 p-5">
          <Field label="Nome">{(id) => <Input id={id} required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Peito de frango" />}</Field>
          <Field label="Categoria">
            {(id) => (
              <>
                <Input id={id} list="categorias" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Ex.: Aves" />
                <datalist id="categorias">
                  {CATEGORY_SUGGESTIONS.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <div>
            <div className="mb-2 text-sm font-semibold">Unidade principal</div>
            <div className="flex flex-wrap gap-2">
              {UNITS.map((u) => (
                <Chip key={u} active={baseUnit === u} onClick={() => setBaseUnit(u)} disabled={!!initial && initial.lotCount > 0 && initial.baseUnit !== u}>
                  {UNIT_LABEL[u].short}
                </Chip>
              ))}
            </div>
            <p className="mt-2 text-[13px] text-muted">É a unidade em que o saldo é guardado. kg↔g e L↔ml convertem automaticamente.</p>
          </div>
        </Card>

        <Card className="space-y-4 p-5">
          <div>
            <div className="text-sm font-semibold">Embalagens e conversões</div>
            <p className="text-[13px] text-muted">Permite registrar “2 caixas” e o sistema converte para {unitShort(baseUnit)}.</p>
          </div>
          {units.map((u, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="text-sm font-semibold">1</span>
              <Select
                value={u.unit}
                onChange={(e) => setUnits(units.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))}
                className="w-32"
              >
                {[u.unit, ...packUnits].map((p) => (
                  <option key={p} value={p}>
                    {UNIT_LABEL[p as Unit]?.one ?? p}
                  </option>
                ))}
              </Select>
              <span className="text-sm font-semibold">=</span>
              <Input
                inputMode="decimal"
                value={u.factor}
                onChange={(e) => setUnits(units.map((x, j) => (j === i ? { ...x, factor: e.target.value } : x)))}
                className="w-24 text-center"
                placeholder="12"
              />
              <span className="text-sm text-muted">{unitShort(baseUnit)}</span>
              <button type="button" onClick={() => setUnits(units.filter((_, j) => j !== i))} className="ml-auto rounded-lg p-2 text-faint hover:bg-expired-soft hover:text-expired-ink" aria-label="Remover conversão">
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          {packUnits.length > 0 && (
            <Button type="button" variant="soft" size="sm" icon={<Plus className="size-4" />} onClick={() => setUnits([...units, { unit: packUnits.includes("cx") ? "cx" : packUnits[0]!, factor: "" }])}>
              Adicionar embalagem
            </Button>
          )}
        </Card>

        <Card className="grid gap-4 p-5 sm:grid-cols-3">
          <Field label="Mínimo desejado" optional hint={`em ${unitShort(baseUnit)}`}>
            {(id) => <Input id={id} inputMode="decimal" value={minQty} onChange={(e) => setMinQty(e.target.value)} />}
          </Field>
          <Field label="Validade padrão" optional hint="dias após a entrada">
            {(id) => <Input id={id} inputMode="numeric" value={shelf} onChange={(e) => setShelf(e.target.value)} />}
          </Field>
          <Field label="Depois de aberto" optional hint="dias de validade">
            {(id) => <Input id={id} inputMode="numeric" value={opened} onChange={(e) => setOpened(e.target.value)} />}
          </Field>
        </Card>

        <Card className="p-5">
          <div className="text-sm font-semibold">Onde pode ser guardado</div>
          <p className="mb-3 text-[13px] text-muted">Opcional. Ajuda a mostrar no mapa onde está faltando.</p>
          <div className="flex flex-wrap gap-2">
            {tree.groups
              .flatMap((g) => g.items.flatMap(({ equipment, children }) => [equipment, ...children]))
              .map((l) => (
                <Chip key={l.id} active={locs.includes(l.id)} onClick={() => setLocs(locs.includes(l.id) ? locs.filter((x) => x !== l.id) : [...locs, l.id])}>
                {l.parentId ? `↳ ${l.name}` : l.name}
              </Chip>
            ))}
            {!tree.all.length && <span className="text-sm text-muted">Monte o mapa para escolher locais.</span>}
          </div>
        </Card>

        <Field label="Observações" optional>
          {(id) => <Textarea id={id} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </Field>

        {error && <p className="rounded-xl bg-expired-soft p-3 text-sm font-medium text-expired-ink">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" size="lg" loading={busy} disabled={!name.trim()}>
            {initial ? "Salvar alterações" : "Cadastrar ingrediente"}
          </Button>
          <Button type="button" size="lg" variant="outline" onClick={() => history.back()}>
            Cancelar
          </Button>
        </div>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------ lote

export function LotPage() {
  const { lotId } = useParams({ strict: false }) as { lotId: string };
  const { eid } = useEst();
  const detail = useLot(eid, lotId);
  const movement = useMovementSheet();
  if (detail.isLoading) return <PageSkeleton />;
  if (detail.error || !detail.data) return <ErrorState error={detail.error} onRetry={() => detail.refetch()} />;
  const { lot, balances, movements, children } = detail.data;
  const kind = expiryKind(lot.status);
  const total = balances.reduce((s, b) => s + b.quantity, 0);
  const main = balances[0];

  return (
    <div>
      <PageHeader
        eyebrow={
          <Link to="/e/$eid/estoque/$itemId" params={{ eid, itemId: lot.itemId }} className="hover:text-ink">
            ← {lot.itemName}
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-3">
            Lote <span className="font-mono text-[0.85em] text-lime-deep">{lot.code}</span>
          </span>
        }
        subtitle={`${lot.itemName} · ${lot.category}`}
        actions={
          main && (
            <>
              <Button variant="dark" icon={<ArrowUpFromLine className="size-4" />} onClick={() => movement.open({ type: "withdrawal", itemId: lot.itemId, lotId: lot.id, locationId: main.locationId })}>
                Retirar
              </Button>
              <Button variant="outline" onClick={() => movement.open({ itemId: lot.itemId, lotId: lot.id, locationId: main.locationId })}>
                Outras ações
              </Button>
            </>
          )
        }
      />
      <div className="grid *:min-w-0 gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <Card className={cn("p-5", kind === "expired" ? "border-expired/40 bg-expired-soft" : kind === "soon" ? "border-soon/40 bg-soon-soft" : "")}>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="text-[13px] font-semibold text-muted">Validade</div>
                <div className={cn("font-display text-3xl font-bold tracking-tight", kind === "expired" ? "text-expired-ink" : kind === "soon" ? "text-soon-ink" : "")}>
                  {lot.expiresAt ? dayFull(lot.expiresAt) : "Sem validade"}
                </div>
                <div className={cn("text-sm font-semibold", kind === "expired" ? "text-expired-ink" : kind === "soon" ? "text-soon-ink" : "text-muted")}>
                  {expiryText(lot.daysLeft, lot.expiresAt)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[13px] font-semibold text-muted">Saldo atual</div>
                <div className="font-display text-4xl font-bold tracking-tight tabular">{qty(total, lot.baseUnit)}</div>
                <div className="text-sm text-muted">de {qty(lot.receivedQtyBase, lot.baseUnit)} recebidos</div>
              </div>
            </div>
            {lot.openedAt && (
              <div className="mt-4 rounded-xl bg-soon/20 px-3 py-2 text-sm font-semibold text-soon-ink">
                Aberto {relative(lot.openedAt)}
                {lot.parentCode && (
                  <>
                    {" "}
                    · veio do lote{" "}
                    <Link to="/e/$eid/lotes/$lotId" params={{ eid, lotId: lot.parentLotId! }} className="font-mono underline">
                      {lot.parentCode}
                    </Link>
                  </>
                )}
              </div>
            )}
          </Card>

          <section>
            <SectionTitle>Onde está guardado</SectionTitle>
            {balances.length ? (
              <div className="grid gap-2">
                {balances.map((b) => (
                  <Link key={b.locationId} to="/e/$eid/locais/$locId" params={{ eid, locId: b.locationId }} className="flex items-center gap-3 rounded-2xl border border-line bg-card p-3 hover:border-ink-5">
                    <EquipmentBadge type={b.equipmentType} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold leading-snug">{b.locationName}</div>
                      <Kbd>{b.code}</Kbd>
                    </div>
                    <div className="font-display text-lg font-bold tabular">{qty(b.quantity, lot.baseUnit)}</div>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-line-strong p-4 text-sm text-muted">Este lote foi totalmente utilizado ou baixado.</p>
            )}
            {children.length > 0 && (
              <p className="mt-3 text-sm text-muted">
                Partes abertas:{" "}
                {children.map((c, i) => (
                  <span key={c.id}>
                    {i > 0 && ", "}
                    <Link to="/e/$eid/lotes/$lotId" params={{ eid, lotId: c.id }} className="font-mono font-bold text-ink underline">
                      {c.code}
                    </Link>
                  </span>
                ))}
              </p>
            )}
          </section>

          <section>
            <SectionTitle>Rastreabilidade</SectionTitle>
            <Card className="px-4">
              <div className="divide-y divide-line">
                {movements.map((m) => (
                  <MovementRow key={m.id} m={m} eid={eid} />
                ))}
              </div>
            </Card>
          </section>
        </div>
        <aside className="space-y-4">
          <Card className="flex items-center gap-4 p-4">
            <div className="w-28 shrink-0 rounded-xl border border-line bg-white p-1.5">
              <QrCode token={lot.qrToken} />
            </div>
            <div className="text-sm">
              <div className="font-semibold">QR do lote</div>
              <p className="text-muted">Para recipientes e porções. É diferente do QR do equipamento.</p>
              <Link to="/e/$eid/qrcodes" params={{ eid }} search={{ lotes: lot.id }} className="mt-2 inline-flex items-center gap-1 font-semibold text-lime-deep hover:underline">
                <Printer className="size-4" /> Imprimir etiqueta
              </Link>
            </div>
          </Card>
          <Card className="space-y-3 p-4 text-[14px]">
            <Info label="Recebido" value={`${qty(lot.receivedQty, lot.receivedUnit)} em ${dayFull(lot.receivedAt)}`} />
            {lot.supplier && <Info label="Fornecedor" value={lot.supplier} />}
            {lot.supplierLot && <Info label="Lote do fornecedor" value={lot.supplierLot} />}
            <Info label="Registrado por" value={`${lot.createdBy ?? "—"} · ${relative(lot.createdAt)}`} />
            {lot.notes && <Info label="Observações" value={lot.notes} />}
          </Card>
        </aside>
      </div>
    </div>
  );
}
