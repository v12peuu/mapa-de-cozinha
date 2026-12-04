import { Component, Suspense, lazy, useRef, useState, type ReactNode } from "react";
import { Box, LayoutGrid, List, Loader2, RotateCcw, RotateCw, Scan, Tags } from "lucide-react";
import { Segmented } from "@/components/ui";
import { EquipmentBadge } from "@/components/brand";
import { ALERT_META, alertCount, worstAlert, plural } from "@/lib/format";
import type { Area } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Plan2D } from "./Plan2D";
import { hasWebGL, type MapEquipment, type Placement } from "./layout";
import type { SceneHandle } from "./Scene3D";

const Scene3D = lazy(() => import("./Scene3D"));

export type MapView = "3d" | "2d" | "list";

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: unknown) {
    console.warn("Mapa 3D indisponível, usando a planta 2D.", err);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function loadView(): MapView {
  try {
    const v = localStorage.getItem("mapa:view");
    if (v === "3d" || v === "2d" || v === "list") return v;
  } catch {
    /* sem armazenamento */
  }
  return "3d";
}

export function KitchenMap({
  equipment,
  areas,
  cols,
  rows,
  selectedId,
  onSelect,
  editable,
  onMove,
  className,
  compact,
  dimIds,
  toolbarExtra,
  defaultView,
}: {
  equipment: MapEquipment[];
  areas: Area[];
  cols: number;
  rows: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  editable?: boolean;
  onMove?: (id: string, p: Placement) => void;
  className?: string;
  compact?: boolean;
  dimIds?: Set<string> | null;
  toolbarExtra?: ReactNode;
  defaultView?: MapView;
}) {
  const webgl = hasWebGL();
  const [view, setViewState] = useState<MapView>(() => {
    const v = defaultView ?? loadView();
    return v === "3d" && !webgl ? "2d" : v;
  });
  const setView = (v: MapView) => {
    setViewState(v);
    try {
      localStorage.setItem("mapa:view", v);
    } catch {
      /* ignore */
    }
  };
  // Em telas pequenas os nomes se sobrepõem: começa só com os alertas visíveis.
  const [labels, setLabels] = useState(() => !compact && window.matchMedia("(min-width: 768px)").matches);
  const scene = useRef<SceneHandle>(null);

  const plan = (
    <Plan2D
      equipment={equipment}
      areas={areas}
      cols={cols}
      rows={rows}
      selectedId={selectedId}
      onSelect={onSelect}
      editable={editable}
      onMove={onMove}
      dimIds={dimIds}
    />
  );

  return (
    <div className={cn("relative flex flex-col overflow-hidden rounded-3xl bg-ink", className)}>
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-center gap-2 p-3 *:pointer-events-auto">
        <Segmented
          dark
          value={view}
          onChange={setView}
          options={[
            { value: "3d" as MapView, label: "3D", icon: <Box className="size-4" /> },
            { value: "2d" as MapView, label: "Planta", icon: <LayoutGrid className="size-4" /> },
            ...(editable ? [] : [{ value: "list" as MapView, label: "Lista", icon: <List className="size-4" /> }]),
          ]}
        />
        {toolbarExtra}
        {view === "3d" && webgl && (
          <div className="ml-auto flex gap-1 rounded-2xl bg-ink-3/90 p-1 text-paper backdrop-blur">
            <ToolButton label="Girar para a esquerda" onClick={() => scene.current?.rotate(-1)}>
              <RotateCcw className="size-4" />
            </ToolButton>
            <ToolButton label="Girar para a direita" onClick={() => scene.current?.rotate(1)}>
              <RotateCw className="size-4" />
            </ToolButton>
            <ToolButton label="Centralizar" onClick={() => scene.current?.reset()}>
              <Scan className="size-4" />
            </ToolButton>
            <ToolButton label={labels ? "Esconder nomes" : "Mostrar nomes"} active={labels} onClick={() => setLabels((v) => !v)}>
              <Tags className="size-4" />
            </ToolButton>
          </div>
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        {view === "3d" &&
          (webgl ? (
            <SceneBoundary fallback={<div className="h-full pt-16">{plan}</div>}>
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center gap-2 text-sm text-smoke">
                    <Loader2 className="size-4 animate-spin" /> Montando a cozinha em 3D…
                  </div>
                }
              >
                <div className="absolute inset-0">
                  <Scene3D
                    ref={scene}
                    equipment={equipment}
                    areas={areas}
                    cols={cols}
                    rows={rows}
                    selectedId={selectedId}
                    onSelect={onSelect}
                    editable={editable}
                    onMove={onMove}
                    showLabels={labels}
                    dimIds={dimIds}
                    compact={compact}
                  />
                </div>
              </Suspense>
            </SceneBoundary>
          ) : (
            <div className="h-full pt-16">{plan}</div>
          ))}
        {view === "2d" && <div className="h-full pt-16">{plan}</div>}
        {view === "list" && (
          <div className="h-full overflow-y-auto px-3 pt-17 pb-3">
            <EquipmentList equipment={equipment} areas={areas} selectedId={selectedId} onSelect={onSelect} />
          </div>
        )}
      </div>

      {!compact && !editable && view !== "list" && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 hidden flex-wrap gap-1.5 sm:flex">
          {(["expired", "diverge", "soon", "low"] as const).map((k) => (
            <span key={k} className="flex items-center gap-1.5 rounded-full bg-ink/85 px-2.5 py-1 text-[11px] font-semibold text-paper">
              <span className="size-2 rounded-full" style={{ background: ALERT_META[k].hex }} />
              {ALERT_META[k].label}
            </span>
          ))}
        </div>
      )}
      {editable && view !== "list" && (
        <div
          className={cn(
            "pointer-events-none absolute bottom-3 z-10 rounded-full bg-ink/85 px-3 py-1.5 text-[12px] font-semibold text-lime",
            view === "3d" && webgl ? "right-3" : "left-3",
          )}
        >
          Arraste para mover · encaixa na grade
        </div>
      )}
    </div>
  );
}

function ToolButton({ label, onClick, children, active }: { label: string; onClick: () => void; children: ReactNode; active?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "flex size-9 items-center justify-center rounded-xl transition hover:bg-ink-4 active:scale-90",
        active && "text-lime",
      )}
    >
      {children}
    </button>
  );
}

export function EquipmentList({
  equipment,
  areas,
  selectedId,
  onSelect,
}: {
  equipment: MapEquipment[];
  areas: Area[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const groups = [...areas.map((a) => ({ id: a.id as string | null, name: a.name, color: a.color })), { id: null, name: "Sem área", color: "#A9B4BE" }]
    .map((g) => ({ ...g, items: equipment.filter((e) => e.areaId === g.id) }))
    .filter((g) => g.items.length);
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.id ?? "none"}>
          <div className="mb-2 flex items-center gap-2 px-1 font-mono text-[11px] font-bold tracking-[0.12em] uppercase" style={{ color: g.color }}>
            <span className="size-2 rounded-full" style={{ background: g.color }} />
            {g.name}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {g.items.map((eq) => {
              const kind = worstAlert(eq.stats);
              const count = alertCount(eq.stats);
              return (
                <button
                  key={eq.id}
                  onClick={() => onSelect(eq.id)}
                  className={cn(
                    "flex items-center gap-3 rounded-2xl border p-3 text-left transition active:scale-[0.99]",
                    selectedId === eq.id ? "border-lime bg-ink-3 text-paper" : "border-ink-4 bg-ink-2 text-paper hover:border-ink-5",
                  )}
                >
                  <EquipmentBadge type={eq.type} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{eq.name}</div>
                    <div className="text-[12px] text-smoke">
                      {plural(eq.stats?.itemCount ?? 0, "item", "itens")} · {plural(eq.stats?.lotCount ?? 0, "lote", "lotes")}
                    </div>
                  </div>
                  {kind && (
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white"
                      style={{ background: ALERT_META[kind].hex }}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
