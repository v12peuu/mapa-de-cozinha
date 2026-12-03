import { useMemo, useState } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Printer, QrCode as QrIcon } from "lucide-react";
import { Button, Card, Chip, EmptyState, PageHeader, PageSkeleton, Segmented } from "@/components/ui";
import { EquipmentBadge, LogoMark } from "@/components/brand";
import { useEst } from "@/lib/est-context";
import { useAreas, useLocations, useStock } from "@/lib/queries";
import { day, qty } from "@/lib/format";
import { locationTypeLabel } from "@shared/domain";
import { QrCode } from "@/features/qr/QrCode";
import { cn } from "@/lib/utils";
import type { Location } from "@/lib/types";

type Kind = "locais" | "lotes";
type LabelSize = "s" | "m" | "l";

const GRID: Record<LabelSize, string> = {
  s: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 print:grid-cols-4",
  m: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-3",
  l: "grid-cols-1 sm:grid-cols-2 print:grid-cols-2",
};

interface Label {
  key: string;
  token: string;
  title: string;
  subtitle: string;
  code: string;
  type?: Location["type"];
  color?: string | null;
  extra?: string;
}

export function QrCodesPage() {
  const { eid, est } = useEst();
  const search = useSearch({ strict: false }) as { ids?: string; lotes?: string };
  const navigate = useNavigate();
  const locations = useLocations(eid);
  const areas = useAreas(eid);
  const stock = useStock(eid);
  const [kind, setKind] = useState<Kind>(search.lotes ? "lotes" : "locais");
  const [size, setSize] = useState<LabelSize>("m");
  const [areaFilter, setAreaFilter] = useState<string | null>(null);

  const onlyIds = useMemo(() => (search.ids ? new Set(search.ids.split(",")) : null), [search.ids]);
  const onlyLots = useMemo(() => (search.lotes ? new Set(search.lotes.split(",")) : null), [search.lotes]);

  const locLabels = useMemo<Label[]>(() => {
    const all = locations.data ?? [];
    const byId = new Map(all.map((l) => [l.id, l]));
    const areaById = new Map((areas.data ?? []).map((a) => [a.id, a]));
    const ordered: Location[] = [];
    for (const eq of all.filter((l) => !l.parentId)) {
      ordered.push(eq);
      ordered.push(...all.filter((c) => c.parentId === eq.id));
    }
    return ordered
      .filter((l) => (onlyIds ? onlyIds.has(l.id) : true))
      .filter((l) => {
        if (!areaFilter) return true;
        const areaId = l.parentId ? byId.get(l.parentId)?.areaId : l.areaId;
        return areaId === areaFilter;
      })
      .map((l) => {
        const parent = l.parentId ? byId.get(l.parentId) : null;
        const area = areaById.get((parent ?? l).areaId ?? "");
        return {
          key: l.id,
          token: l.qrToken,
          title: l.name,
          subtitle: parent ? `${parent.name} · compartimento` : `${locationTypeLabel(l.type)}${area ? ` · ${area.name}` : ""}`,
          code: l.code,
          type: parent ? parent.type : l.type,
          color: area?.color,
        };
      });
  }, [locations.data, areas.data, onlyIds, areaFilter]);

  const lotLabels = useMemo<Label[]>(() => {
    const seen = new Map<string, Label>();
    for (const s of stock.data ?? []) {
      if (onlyLots && !onlyLots.has(s.lotId)) continue;
      const prev = seen.get(s.lotId);
      if (prev) {
        prev.extra = "Em mais de um local";
        continue;
      }
      seen.set(s.lotId, {
        key: s.lotId,
        token: s.lotQrToken,
        title: s.itemName,
        subtitle: s.expiresAt ? `Validade ${day(s.expiresAt)}` : "Sem validade",
        code: s.lotCode,
        extra: `${qty(s.quantity, s.baseUnit)} · ${s.locationName}`,
      });
    }
    return [...seen.values()];
  }, [stock.data, onlyLots]);

  if (locations.isLoading || stock.isLoading) return <PageSkeleton />;
  const labels = kind === "locais" ? locLabels : lotLabels;
  const filtered = !!(onlyIds || onlyLots);

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title="Etiquetas QR Code"
          subtitle="Imprima e cole nos equipamentos. O código do equipamento é fixo: trocar o que está dentro não muda a etiqueta. Só quem faz parte da equipe consegue abrir."
          actions={
            <Button variant="dark" icon={<Printer className="size-4" />} onClick={() => window.print()} disabled={!labels.length}>
              Imprimir {labels.length} {labels.length === 1 ? "etiqueta" : "etiquetas"}
            </Button>
          }
        />
        <Card className="mb-5 flex flex-col gap-4 p-4 lg:flex-row lg:items-center">
          <Segmented<Kind>
            value={kind}
            onChange={setKind}
            options={[
              { value: "locais", label: "Equipamentos" },
              { value: "lotes", label: "Lotes" },
            ]}
          />
          <Segmented<LabelSize>
            value={size}
            onChange={setSize}
            options={[
              { value: "s", label: "Pequena" },
              { value: "m", label: "Média" },
              { value: "l", label: "Grande" },
            ]}
          />
          {kind === "locais" && !onlyIds && (areas.data?.length ?? 0) > 0 && (
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 no-scrollbar">
              <Chip active={!areaFilter} onClick={() => setAreaFilter(null)}>
                Todas as áreas
              </Chip>
              {areas.data!.map((a) => (
                <Chip key={a.id} active={areaFilter === a.id} onClick={() => setAreaFilter(a.id)}>
                  <span className="size-2.5 rounded-full" style={{ background: a.color }} />
                  {a.name}
                </Chip>
              ))}
            </div>
          )}
          {filtered && (
            <button
              className="text-sm font-semibold text-muted underline-offset-2 hover:text-ink hover:underline lg:ml-auto"
              onClick={() => navigate({ to: "/e/$eid/qrcodes", params: { eid }, search: {} })}
            >
              Mostrar todas
            </button>
          )}
        </Card>
      </div>

      {labels.length ? (
        <div className={cn("grid gap-3 print:gap-2", GRID[size])}>
          {labels.map((l) => (
            <QrLabel key={l.key} label={l} size={size} estName={est.name} lot={kind === "lotes"} />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<QrIcon className="size-6" />}
          title={kind === "lotes" ? "Nenhum lote com saldo" : "Nenhum equipamento no mapa"}
          action={
            kind === "locais" ? (
              <Link to="/e/$eid/mapa/editar" params={{ eid }}>
                <Button>Montar o mapa</Button>
              </Link>
            ) : undefined
          }
        >
          {kind === "lotes"
            ? "As etiquetas de lote aparecem quando há entradas registradas."
            : "Adicione geladeiras, freezers e prateleiras para gerar as etiquetas."}
        </EmptyState>
      )}
    </div>
  );
}

function QrLabel({ label, size, estName, lot }: { label: Label; size: LabelSize; estName: string; lot: boolean }) {
  const big = size !== "s";
  return (
    <div className="flex break-inside-avoid flex-col overflow-hidden rounded-2xl border-2 border-ink bg-white text-ink print:rounded-xl">
      <div className="flex items-center gap-2 bg-ink px-3 py-2 text-paper print:[-webkit-print-color-adjust:exact] print:[print-color-adjust:exact]">
        <LogoMark className="size-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide uppercase">{estName}</span>
        {label.color && <span className="size-2.5 shrink-0 rounded-full" style={{ background: label.color }} />}
      </div>
      <div className={cn("flex gap-3 p-3", size === "l" ? "flex-row items-center" : "flex-col")}>
        <QrCode token={label.token} className={cn(size === "s" ? "w-full" : size === "m" ? "mx-auto w-40" : "w-44 shrink-0")} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {big && label.type && <EquipmentBadge type={label.type} size="sm" />}
            <div className={cn("min-w-0 font-display leading-tight font-bold tracking-tight", size === "s" ? "text-[15px]" : "text-xl")}>
              {label.title}
            </div>
          </div>
          <div className="mt-0.5 text-[12px] text-muted">{label.subtitle}</div>
          {label.extra && big && <div className="mt-0.5 text-[12px] text-muted">{label.extra}</div>}
          <div className="mt-2 inline-flex rounded-md bg-paper-2 px-2 py-0.5 font-mono text-[12px] font-semibold tracking-wider">
            {label.code}
          </div>
          {big && (
            <div className="mt-2 text-[11px] leading-snug text-faint">
              {lot ? "Escaneie para ver o lote, a validade e onde está." : "Escaneie para ver o que tem aqui e registrar entrada ou retirada."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
