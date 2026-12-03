import { useMemo, useRef, useState } from "react";
import { EQUIPMENT } from "@shared/domain";
import { EquipmentIcon } from "@/components/brand";
import { ALERT_META, alertCount, worstAlert } from "@/lib/format";
import type { Area } from "@/lib/types";
import { areaZones, clampPlacement, footprint, isValidPlacement, type MapEquipment, type Placement } from "./layout";

const CELL = 56;

export function Plan2D({
  equipment,
  areas,
  cols,
  rows,
  selectedId,
  onSelect,
  editable,
  onMove,
  dimIds,
}: {
  equipment: MapEquipment[];
  areas: Area[];
  cols: number;
  rows: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  editable?: boolean;
  onMove?: (id: string, p: Placement) => void;
  dimIds?: Set<string> | null;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dz: number; placement: Placement; valid: boolean; moved: boolean } | null>(
    null,
  );
  const zones = useMemo(() => areaZones(equipment, areas), [equipment, areas]);

  const toCell = (clientX: number, clientY: number) => {
    const el = svg.current!;
    const pt = el.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const p = pt.matrixTransform(el.getScreenCTM()!.inverse());
    return { x: p.x / CELL, z: p.y / CELL };
  };

  return (
    <div className="h-full w-full overflow-auto rounded-[inherit] bg-[#1b1e23] p-3 sm:p-5">
      <svg
        ref={svg}
        viewBox={`-8 -8 ${cols * CELL + 16} ${rows * CELL + 16}`}
        className="mx-auto block h-full max-h-full w-full touch-none select-none"
        style={{ minWidth: Math.min(cols * 38, 760) }}
        onPointerDown={(e) => {
          if (e.target === svg.current) onSelect(null);
        }}
        role="img"
        aria-label="Planta da cozinha"
      >
        <defs>
          <pattern id="cell" width={CELL} height={CELL} patternUnits="userSpaceOnUse">
            <path d={`M ${CELL} 0 L 0 0 0 ${CELL}`} fill="none" stroke={editable ? "rgba(198,244,50,0.25)" : "#363b43"} strokeWidth="1" />
          </pattern>
        </defs>
        <rect x={0} y={0} width={cols * CELL} height={rows * CELL} rx={10} fill="#262a30" />
        <rect x={0} y={0} width={cols * CELL} height={rows * CELL} rx={10} fill="url(#cell)" pointerEvents="none" />
        {zones.map((z) => (
          <g key={z.id} pointerEvents="none">
            <rect
              x={z.x * CELL - 6}
              y={z.z * CELL - 6}
              width={z.w * CELL + 12}
              height={z.d * CELL + 12}
              rx={12}
              fill={z.color}
              fillOpacity={0.1}
              stroke={z.color}
              strokeOpacity={0.6}
              strokeDasharray="6 5"
            />
            <text
              x={z.x * CELL}
              y={(z.z + z.d) * CELL + 2}
              dy={-8}
              fill={z.color}
              fontSize={11}
              fontWeight={700}
              letterSpacing="0.1em"
              fontFamily="JetBrains Mono Variable, monospace"
            >
              {z.name.toUpperCase()}
            </text>
          </g>
        ))}
        {equipment.map((eq) => {
          const p = drag?.id === eq.id ? drag.placement : eq;
          const f = footprint(p);
          const selected = selectedId === eq.id;
          const kind = worstAlert(eq.stats);
          const count = alertCount(eq.stats);
          const tint = EQUIPMENT[eq.type as keyof typeof EQUIPMENT]?.tint ?? "#b7afa3";
          const invalid = drag?.id === eq.id && !drag.valid;
          const dim = !!dimIds && !dimIds.has(eq.id);
          const x = f.x * CELL + 4;
          const y = f.z * CELL + 4;
          const w = f.w * CELL - 8;
          const h = f.d * CELL - 8;
          const small = w < 90;
          return (
            <g
              key={eq.id}
              className="cursor-pointer"
              opacity={dim ? 0.35 : 1}
              style={{ transition: drag?.id === eq.id ? "none" : "opacity 200ms" }}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (!editable) return;
                (e.target as Element).setPointerCapture(e.pointerId);
                const c = toCell(e.clientX, e.clientY);
                setDrag({ id: eq.id, dx: c.x - eq.posX, dz: c.z - eq.posZ, placement: eq, valid: true, moved: false });
              }}
              onPointerMove={(e) => {
                if (!drag || drag.id !== eq.id) return;
                const c = toCell(e.clientX, e.clientY);
                const next = clampPlacement({ ...drag.placement, posX: Math.round(c.x - drag.dx), posZ: Math.round(c.z - drag.dz) }, cols, rows);
                if (next.posX !== drag.placement.posX || next.posZ !== drag.placement.posZ) {
                  setDrag({ ...drag, placement: next, valid: isValidPlacement(eq.id, next, equipment, cols, rows), moved: true });
                }
              }}
              onPointerUp={() => {
                if (drag && drag.id === eq.id) {
                  const changed = drag.placement.posX !== eq.posX || drag.placement.posZ !== eq.posZ;
                  if (drag.valid && changed) onMove?.(eq.id, drag.placement);
                  setDrag(null);
                }
                onSelect(eq.id);
              }}
            >
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={10}
                fill={selected ? "#c6f432" : "#14161a"}
                stroke={invalid ? "#e5484d" : selected ? "#c6f432" : tint}
                strokeWidth={selected || invalid ? 3 : 1.5}
              />
              <rect x={x} y={y + h - 4} width={w} height={4} rx={2} fill={tint} opacity={selected ? 0 : 0.9} />
              <foreignObject x={x + 8} y={y + 8} width={Math.max(0, w - 16)} height={Math.max(0, h - 14)} pointerEvents="none">
                <div className={`flex h-full flex-col justify-between ${selected ? "text-ink" : "text-paper"}`}>
                  <div className="flex items-center gap-1.5">
                    <EquipmentIcon type={eq.type} className="size-4 shrink-0" style={{ color: selected ? "#141619" : tint }} />
                    {!small && <span className="font-mono text-[9px] font-bold opacity-60">{eq.code}</span>}
                  </div>
                  <div className={`leading-tight font-semibold ${small ? "text-[9px]" : "text-[11px]"} line-clamp-2`}>{eq.name}</div>
                </div>
              </foreignObject>
              {(count > 0 || (eq.stats?.itemCount ?? 0) > 0) && (
                <g pointerEvents="none">
                  <circle cx={x + w - 2} cy={y + 2} r={11} fill={kind ? ALERT_META[kind].hex : "#4a505a"} stroke="#1b1e23" strokeWidth={3} />
                  <text x={x + w - 2} y={y + 6} textAnchor="middle" fontSize={11} fontWeight={800} fill="#fff">
                    {count || eq.stats?.itemCount}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
