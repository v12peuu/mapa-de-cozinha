import { createContext, forwardRef, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { EQUIPMENT } from "@shared/domain";
import { ALERT_META, alertCount, worstAlert, plural } from "@/lib/format";
import type { Area } from "@/lib/types";
import { EquipmentModel, MODEL_HEIGHT } from "./Models";
import { areaZones, clampPlacement, footprint, isValidPlacement, worldCenter, type MapEquipment, type Placement } from "./layout";

export interface SceneProps {
  equipment: MapEquipment[];
  areas: Area[];
  cols: number;
  rows: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  editable?: boolean;
  onMove?: (id: string, p: Placement) => void;
  showLabels?: boolean;
  dimIds?: Set<string> | null;
  compact?: boolean;
}

export interface SceneHandle {
  reset: () => void;
  rotate: (dir: 1 | -1) => void;
}

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

const Scene3D = forwardRef<SceneHandle, SceneProps>(function Scene3D(props, ref) {
  const controls = useRef<OrbitControlsImpl | null>(null);
  useImperativeHandle(ref, () => ({
    reset: () => controls.current?.reset(),
    rotate: (dir) => {
      const c = controls.current;
      if (!c) return;
      const cam = c.object;
      const offset = cam.position.clone().sub(c.target);
      offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), (dir * Math.PI) / 4);
      cam.position.copy(c.target.clone().add(offset));
      c.update();
    },
  }));
  const labelHost = useRef<HTMLDivElement>(null!);
  useLabelDeclutter(labelHost);
  return (
    <div className="relative h-full w-full">
    <LabelHost.Provider value={labelHost}>
    <Canvas
      orthographic
      shadows="percentage"
      dpr={[1, 2]}
      camera={{ position: [16, 15, 16], zoom: 40, near: -200, far: 400 }}
      onPointerMissed={() => props.onSelect(null)}
      gl={{ antialias: true, preserveDrawingBuffer: false }}
      style={{ touchAction: "none" }}
    >
      <color attach="background" args={["#16191d"]} />
      <hemisphereLight args={["#fff6e8", "#1b1e22", 0.75]} />
      <ambientLight intensity={0.35} />
      <directionalLight
        position={[9, 16, 7]}
        intensity={1.5}
        castShadow
        shadow-mapSize={[1536, 1536]}
        shadow-camera-left={-20}
        shadow-camera-right={20}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-8, 6, -10]} intensity={0.35} color="#bcd7ff" />
      <SceneContent {...props} controls={controls} />
      <OrbitControls
        ref={controls as never}
        makeDefault
        enableDamping
        dampingFactor={0.12}
        minPolarAngle={0.2}
        maxPolarAngle={1.2}
        minZoom={12}
        maxZoom={220}
        screenSpacePanning
        touches={{ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }}
      />
    </Canvas>
    </LabelHost.Provider>
    {/* Os rótulos ficam numa camada própria fora do canvas: evita erro de desmontagem do Html do drei. */}
    <div ref={labelHost} className="pointer-events-none absolute inset-0 z-0 overflow-hidden" />
    </div>
  );
});

export default Scene3D;

const LabelHost = createContext<RefObject<HTMLDivElement> | undefined>(undefined);
const useLabelHost = () => useContext(LabelHost);

function FitCamera({ cols, rows, compact }: { cols: number; rows: number; compact?: boolean }) {
  const { camera, size, controls } = useThree();
  useEffect(() => {
    const ortho = camera as THREE.OrthographicCamera;
    const span = (cols + rows) * 0.74;
    ortho.zoom = Math.max(10, Math.min(size.width / span, (size.height * 1.55) / span) * (compact ? 0.98 : 0.9));
    ortho.updateProjectionMatrix();
    (controls as unknown as OrbitControlsImpl | null)?.saveState?.();
  }, [camera, size.width, size.height, cols, rows, compact, controls]);
  return null;
}

function SceneContent({
  equipment,
  areas,
  cols,
  rows,
  selectedId,
  onSelect,
  editable,
  onMove,
  showLabels = true,
  dimIds,
  compact,
  controls,
}: SceneProps & { controls: React.MutableRefObject<OrbitControlsImpl | null> }) {
  const [drag, setDrag] = useState<{ id: string; offset: [number, number]; placement: Placement; valid: boolean } | null>(null);
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), []);
  const hit = useMemo(() => new THREE.Vector3(), []);
  const zones = useMemo(() => areaZones(equipment, areas), [equipment, areas]);
  const labelPortal = useLabelHost();

  const placementFor = (e: MapEquipment): Placement => (drag?.id === e.id ? drag.placement : e);

  const begin = (e: ThreeEvent<PointerEvent>, eq: MapEquipment) => {
    if (!editable) return;
    e.stopPropagation();
    if (controls.current) controls.current.enabled = false;
    (e.target as unknown as Element).setPointerCapture?.(e.pointerId);
    if (!e.ray.intersectPlane(plane, hit)) return;
    const [cx, cz] = worldCenter(eq, cols, rows);
    setDrag({ id: eq.id, offset: [hit.x - cx, hit.z - cz], placement: eq, valid: true });
    onSelect(eq.id);
  };

  const move = (e: ThreeEvent<PointerEvent>, eq: MapEquipment) => {
    if (!drag || drag.id !== eq.id) return;
    e.stopPropagation();
    if (!e.ray.intersectPlane(plane, hit)) return;
    const f = footprint(drag.placement);
    const cx = hit.x - drag.offset[0];
    const cz = hit.z - drag.offset[1];
    const next = clampPlacement(
      { ...drag.placement, posX: Math.round(cx + cols / 2 - f.w / 2), posZ: Math.round(cz + rows / 2 - f.d / 2) },
      cols,
      rows,
    );
    if (next.posX !== drag.placement.posX || next.posZ !== drag.placement.posZ) {
      setDrag({ ...drag, placement: next, valid: isValidPlacement(eq.id, next, equipment, cols, rows) });
    }
  };

  const end = (e: ThreeEvent<PointerEvent>, eq: MapEquipment) => {
    if (!drag || drag.id !== eq.id) return;
    e.stopPropagation();
    (e.target as unknown as Element).releasePointerCapture?.(e.pointerId);
    if (controls.current) controls.current.enabled = true;
    const changed = drag.placement.posX !== eq.posX || drag.placement.posZ !== eq.posZ;
    if (drag.valid && changed) onMove?.(eq.id, drag.placement);
    setDrag(null);
  };

  return (
    <>
      <FitCamera cols={cols} rows={rows} compact={compact} />
      <Floor cols={cols} rows={rows} editable={editable} />
      {zones.map((z) => (
        <group key={z.id} position={[z.x + z.w / 2 - cols / 2, 0.004, z.z + z.d / 2 - rows / 2]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[z.w + 0.3, z.d + 0.3]} />
            <meshStandardMaterial color={z.color} transparent opacity={0.13} />
          </mesh>
          <lineSegments rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.003, 0]}>
            <edgesGeometry args={[new THREE.PlaneGeometry(z.w + 0.3, z.d + 0.3)]} />
            <lineBasicMaterial color={z.color} transparent opacity={0.65} />
          </lineSegments>
          {showLabels && !compact && (
            <Html portal={labelPortal} position={[-(z.w + 0.3) / 2, 0.02, (z.d + 0.3) / 2]} zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
              <div
                className="-translate-y-full rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-[0.12em] whitespace-nowrap uppercase"
                style={{ color: z.color, background: "rgba(20,22,25,0.75)" }}
              >
                {z.name}
              </div>
            </Html>
          )}
        </group>
      ))}
      {equipment.map((eq) => (
        <Equipment
          key={eq.id}
          eq={eq}
          placement={placementFor(eq)}
          cols={cols}
          rows={rows}
          selected={selectedId === eq.id}
          dragging={drag?.id === eq.id}
          invalid={drag?.id === eq.id && !drag.valid}
          dimmed={!!dimIds && !dimIds.has(eq.id)}
          editable={editable}
          showLabel={showLabels}
          compact={compact}
          onSelect={onSelect}
          onDown={begin}
          onMove={move}
          onUp={end}
        />
      ))}
    </>
  );
}

function Floor({ cols, rows, editable }: { cols: number; rows: number; editable?: boolean }) {
  const grid = useMemo(() => {
    const pts: number[] = [];
    for (let x = 0; x <= cols; x++) pts.push(x - cols / 2, 0, -rows / 2, x - cols / 2, 0, rows / 2);
    for (let z = 0; z <= rows; z++) pts.push(-cols / 2, 0, z - rows / 2, cols / 2, 0, z - rows / 2);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [cols, rows]);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.06, 0]} receiveShadow>
        <boxGeometry args={[cols + 0.6, rows + 0.6, 0.1]} />
        <meshStandardMaterial color="#24282e" roughness={0.9} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]} receiveShadow>
        <planeGeometry args={[cols, rows]} />
        <meshStandardMaterial color="#2b3037" roughness={0.85} />
      </mesh>
      <lineSegments geometry={grid} position={[0, 0.003, 0]}>
        <lineBasicMaterial color={editable ? "#c6f432" : "#3d434c"} transparent opacity={editable ? 0.35 : 0.9} />
      </lineSegments>
    </group>
  );
}

function Equipment({
  eq,
  placement,
  cols,
  rows,
  selected,
  dragging,
  invalid,
  dimmed,
  editable,
  showLabel,
  compact,
  onSelect,
  onDown,
  onMove,
  onUp,
}: {
  eq: MapEquipment;
  placement: Placement;
  cols: number;
  rows: number;
  selected: boolean;
  dragging: boolean;
  invalid: boolean;
  dimmed: boolean;
  editable?: boolean;
  showLabel: boolean;
  compact?: boolean;
  onSelect: (id: string) => void;
  onDown: (e: ThreeEvent<PointerEvent>, eq: MapEquipment) => void;
  onMove: (e: ThreeEvent<PointerEvent>, eq: MapEquipment) => void;
  onUp: (e: ThreeEvent<PointerEvent>, eq: MapEquipment) => void;
}) {
  const group = useRef<THREE.Group>(null);
  const ring = useRef<THREE.Mesh>(null);
  const openRef = useRef(0);
  const labelPortal = useLabelHost();
  const [hover, setHover] = useState(false);
  const [cx, cz] = worldCenter(placement, cols, rows);
  const f = footprint(placement);
  const tint = EQUIPMENT[eq.type as keyof typeof EQUIPMENT]?.tint ?? "#b7afa3";
  const kind = worstAlert(eq.stats);
  const count = alertCount(eq.stats);
  const height = MODEL_HEIGHT[eq.type] ?? 1;
  const seed = useMemo(() => hash(eq.id), [eq.id]);

  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    const k = 1 - Math.pow(0.0001, dt);
    g.position.x += (cx - g.position.x) * k;
    g.position.z += (cz - g.position.z) * k;
    const lift = dragging ? 0.35 : selected ? 0.08 : hover ? 0.04 : 0;
    g.position.y += (lift - g.position.y) * k;
    openRef.current += ((selected && !dragging ? 1 : 0) - openRef.current) * Math.min(1, dt * 6);
    if (ring.current) {
      const t = (performance.now() / 1400) % 1;
      ring.current.scale.setScalar(1 + t * 0.45);
      (ring.current.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - t);
    }
  });

  useEffect(() => {
    if (group.current) group.current.position.set(cx, 0, cz);
    // posição inicial sem animação
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const padColor = invalid ? "#e5484d" : selected || dragging ? "#c6f432" : hover ? "#5a616b" : "#3a4048";

  return (
    <group
      ref={group}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHover(true);
        document.body.style.cursor = editable ? "grab" : "pointer";
      }}
      onPointerOut={() => {
        setHover(false);
        document.body.style.cursor = "";
      }}
      onPointerDown={(e) => onDown(e, eq)}
      onPointerMove={(e) => onMove(e, eq)}
      onPointerUp={(e) => onUp(e, eq)}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(eq.id);
      }}
    >
      {/* base no piso */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}>
        <planeGeometry args={[f.w - 0.06, f.d - 0.06]} />
        <meshBasicMaterial color={padColor} transparent opacity={selected || dragging || invalid ? 0.9 : 0.75} />
      </mesh>
      {kind && !dragging && (
        <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
          <ringGeometry args={[Math.max(f.w, f.d) * 0.52, Math.max(f.w, f.d) * 0.58, 48]} />
          <meshBasicMaterial color={ALERT_META[kind].hex} transparent opacity={0.5} />
        </mesh>
      )}
      <group rotation={[0, (-placement.rot * Math.PI) / 2, 0]} scale={dimmed ? 0.96 : 1}>
        <EquipmentModel type={eq.type} w={placement.sizeW} d={placement.sizeD} tint={tint} openRef={openRef} seed={seed} />
      </group>
      {!(showLabel || selected || hover) && count > 0 && (
        <Html portal={labelPortal} position={[0, height + 0.3, 0]} center zIndexRange={[30, 10]} style={{ pointerEvents: editable ? "none" : "auto" }}>
          <button
            onClick={() => onSelect(eq.id)}
            aria-label={`${eq.name}: ${plural(count, "alerta", "alertas")}`}
            className={["flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-white shadow-lg ring-2 ring-ink", dimmed ? "opacity-40" : ""].join(" ")}
            style={{ background: ALERT_META[kind!].hex }}
          >
            {count}
          </button>
        </Html>
      )}
      {(showLabel || selected || hover) && (
        <Html portal={labelPortal} position={[0, height + 0.3, 0]} center zIndexRange={[30, 10]} style={{ pointerEvents: editable ? "none" : "auto" }}>
          <button
            onClick={() => onSelect(eq.id)}
            data-label-prio={selected || hover ? 3 : count ? 2 : 1}
            className={[
              "flex items-center gap-1.5 rounded-full py-1 pr-1 pl-2.5 text-[12px] font-semibold whitespace-nowrap shadow-lg transition",
              selected ? "bg-lime text-ink" : "bg-ink/90 text-paper ring-1 ring-white/10",
              dimmed ? "opacity-40" : "",
              compact && !selected ? "max-w-[120px]" : "",
            ].join(" ")}
          >
            {kind && <span className="size-2 shrink-0 rounded-full" style={{ background: ALERT_META[kind].hex }} />}
            <span className="truncate">{eq.name}</span>
            <span
              className={[
                "min-w-5 rounded-full px-1.5 text-center text-[11px] font-bold tabular-nums",
                count ? "text-white" : selected ? "bg-ink/15 text-ink" : "bg-white/12 text-smoke",
              ].join(" ")}
              style={count ? { background: ALERT_META[kind!].hex } : undefined}
              title={count ? plural(count, "alerta", "alertas") : plural(eq.stats?.itemCount ?? 0, "item", "itens")}
            >
              {count ? `!${count}` : (eq.stats?.itemCount ?? 0)}
            </span>
          </button>
        </Html>
      )}
    </group>
  );
}


/**
 * Esconde rótulos com nome que ficariam por cima de outro (as bolinhas de alerta nunca somem). Fica o mais importante
 * (selecionado ou sob o mouse, depois os com alerta) e, no empate, o mais perto da câmera.
 * Girar ou aproximar o mapa revela os escondidos; passar o mouse mostra o nome.
 */
function useLabelDeclutter(host: RefObject<HTMLDivElement>) {
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (t - last < 120) return;
      last = t;
      const root = host.current;
      if (!root) return;
      const labels = [...root.querySelectorAll<HTMLElement>("[data-label-prio]")].map((el) => {
        let wrap: HTMLElement = el;
        while (wrap.parentElement && wrap.parentElement !== root) wrap = wrap.parentElement;
        return { el, prio: Number(el.dataset.labelPrio) || 0, z: Number(wrap.style.zIndex) || 0, r: el.getBoundingClientRect() };
      });
      labels.sort((a, b) => b.prio - a.prio || b.z - a.z);
      const kept: DOMRect[] = [];
      for (const l of labels) {
        const hit = kept.some((k) => l.r.left < k.right + 4 && l.r.right > k.left - 4 && l.r.top < k.bottom + 2 && l.r.bottom > k.top - 2);
        const v = hit ? "hidden" : "";
        if (l.el.style.visibility !== v) l.el.style.visibility = v;
        if (!hit) kept.push(l.r);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [host]);
}
