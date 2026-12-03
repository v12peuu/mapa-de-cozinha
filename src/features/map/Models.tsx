// Modelos 3D estilizados, feitos só com primitivas (nada de arquivos pesados).
// Cada modelo ocupa w x d células, centrado na origem, com a frente voltada para +z.
import { useMemo, useRef, type MutableRefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { RoundedBox } from "@react-three/drei";
import type { Group, Mesh } from "three";

type OpenRef = MutableRefObject<number>;

const STEEL = "#cfd5db";
const STEEL_DARK = "#7d858f";
const WHITE = "#eef1f3";
const PALETTE = ["#f5a97f", "#f2d16b", "#7cc4e8", "#c6f432", "#e98ba5", "#b79cf5", "#e9e2d0", "#6fd3c1"];

export const MODEL_HEIGHT: Record<string, number> = {
  fridge: 2.0,
  freezer: 0.95,
  drawer: 0.95,
  counter: 0.95,
  shelf: 1.8,
  dry_storage: 2.0,
  cold_room: 2.35,
  custom: 1.05,
};

function rand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

function Mat({ color, metal = 0.15, rough = 0.6, emissive, intensity = 0 }: { color: string; metal?: number; rough?: number; emissive?: string; intensity?: number }) {
  return <meshStandardMaterial color={color} metalness={metal} roughness={rough} emissive={emissive ?? "#000000"} emissiveIntensity={intensity} />;
}

function Box({
  size,
  position,
  color,
  metal,
  rough,
  emissive,
  intensity,
  radius,
}: {
  size: [number, number, number];
  position: [number, number, number];
  color: string;
  metal?: number;
  rough?: number;
  emissive?: string;
  intensity?: number;
  radius?: number;
}) {
  if (radius) {
    return (
      <RoundedBox args={size} radius={radius} smoothness={3} position={position} castShadow receiveShadow>
        <Mat color={color} metal={metal} rough={rough} emissive={emissive} intensity={intensity} />
      </RoundedBox>
    );
  }
  return (
    <mesh position={position} castShadow receiveShadow>
      <boxGeometry args={size} />
      <Mat color={color} metal={metal} rough={rough} emissive={emissive} intensity={intensity} />
    </mesh>
  );
}

function useOpen(openRef: OpenRef, apply: (t: number) => void) {
  useFrame(() => apply(openRef.current));
}

// ------------------------------------------------------------------ geladeira

function Fridge({ w, d, tint, openRef }: { w: number; d: number; tint: string; openRef: OpenRef }) {
  const W = w * 0.84;
  const D = d * 0.78;
  const H = 1.95;
  const door = useRef<Group>(null);
  useOpen(openRef, (t) => {
    if (door.current) door.current.rotation.y = -t * 1.35;
  });
  return (
    <group>
      <Box size={[W, H, D]} position={[0, H / 2, -0.03]} color={WHITE} metal={0.25} rough={0.35} radius={0.06} />
      {/* interior aparece quando a porta abre */}
      <Box size={[W * 0.86, H * 0.86, 0.02]} position={[0, H / 2, D / 2 - 0.05]} color="#dff3ff" emissive="#bfe8ff" intensity={0.5} />
      {[0.45, 0.9, 1.35].map((y) => (
        <Box key={y} size={[W * 0.84, 0.025, 0.1]} position={[0, y, D / 2 - 0.08]} color={STEEL} metal={0.6} rough={0.3} />
      ))}
      <group ref={door} position={[-W / 2, 0, D / 2 - 0.02]}>
        <Box size={[W, H - 0.04, 0.06]} position={[W / 2, H / 2, 0.03]} color="#e4e8ec" metal={0.35} rough={0.3} radius={0.03} />
        <Box size={[0.05, 0.75, 0.06]} position={[W - 0.12, 1.15, 0.1]} color={STEEL_DARK} metal={0.8} rough={0.25} />
        <Box size={[W * 0.7, 0.04, 0.02]} position={[W / 2, H - 0.12, 0.07]} color={tint} emissive={tint} intensity={1.2} />
        <Box size={[0.22, 0.09, 0.02]} position={[W * 0.25, H - 0.3, 0.07]} color="#141619" emissive="#c6f432" intensity={0.35} />
      </group>
    </group>
  );
}

// ------------------------------------------------------------------ freezer horizontal

function Freezer({ w, d, tint, openRef }: { w: number; d: number; tint: string; openRef: OpenRef }) {
  const W = w * 0.9;
  const D = d * 0.8;
  const H = 0.82;
  const lid = useRef<Group>(null);
  useOpen(openRef, (t) => {
    if (lid.current) lid.current.rotation.x = -t * 1.1;
  });
  return (
    <group>
      <Box size={[W, H, D]} position={[0, H / 2, 0]} color="#e9eef7" metal={0.2} rough={0.4} radius={0.05} />
      <Box size={[W * 0.9, 0.02, D * 0.84]} position={[0, H + 0.001, 0]} color="#cfe6ff" emissive="#a9d4ff" intensity={0.6} />
      <Box size={[W * 0.96, 0.05, 0.02]} position={[0, 0.12, D / 2 + 0.01]} color={tint} emissive={tint} intensity={1.1} />
      <group ref={lid} position={[0, H, -D / 2]}>
        <Box size={[W + 0.02, 0.1, D + 0.02]} position={[0, 0.05, D / 2]} color="#dde5f2" metal={0.25} rough={0.35} radius={0.04} />
        <Box size={[W * 0.45, 0.05, 0.06]} position={[0, 0.03, D + 0.03]} color={STEEL_DARK} metal={0.8} rough={0.25} />
      </group>
    </group>
  );
}

// ------------------------------------------------------------------ bancada refrigerada com gavetas

function Drawer({ w, d, tint, openRef }: { w: number; d: number; tint: string; openRef: OpenRef }) {
  const W = w * 0.94;
  const D = d * 0.82;
  const H = 0.86;
  const cols = Math.max(2, Math.round(w * 1.5));
  const refs = useRef<Array<Mesh | null>>([]);
  useOpen(openRef, (t) => {
    refs.current.forEach((m, i) => {
      if (m) m.position.z = D / 2 + 0.02 + t * (i % 2 === 0 ? 0.32 : 0.18);
    });
  });
  const fw = W / cols - 0.05;
  return (
    <group>
      <Box size={[W, H, D]} position={[0, H / 2, 0]} color={STEEL} metal={0.55} rough={0.35} />
      <Box size={[W + 0.04, 0.05, D + 0.06]} position={[0, H + 0.025, 0]} color="#e3e7ea" metal={0.7} rough={0.25} />
      {Array.from({ length: cols * 2 }, (_, i) => {
        const col = Math.floor(i / 2);
        const row = i % 2;
        return (
          <mesh
            key={i}
            ref={(m) => {
              refs.current[i] = m;
            }}
            position={[-W / 2 + fw / 2 + 0.025 + col * (fw + 0.05), row === 0 ? 0.62 : 0.24, D / 2 + 0.02]}
            castShadow
          >
            <boxGeometry args={[fw, 0.32, 0.05]} />
            <Mat color="#e7ebee" metal={0.5} rough={0.3} />
          </mesh>
        );
      })}
      <Box size={[W * 0.96, 0.03, 0.02]} position={[0, 0.06, D / 2 + 0.03]} color={tint} emissive={tint} intensity={1} />
    </group>
  );
}

// ------------------------------------------------------------------ bancada

function Counter({ w, d, seed }: { w: number; d: number; seed: number }) {
  const W = w * 0.95;
  const D = d * 0.84;
  const r = useMemo(() => rand(seed), [seed]);
  const board = r() > 0.4;
  return (
    <group>
      <Box size={[W, 0.06, D]} position={[0, 0.9, 0]} color="#e1e6ea" metal={0.75} rough={0.22} />
      <Box size={[W * 0.96, 0.03, D * 0.9]} position={[0, 0.22, 0]} color={STEEL} metal={0.6} rough={0.35} />
      {[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].map(([x, z], i) => (
        <mesh key={i} position={[(x! * W) / 2 - x! * 0.06, 0.44, (z! * D) / 2 - z! * 0.06]} castShadow>
          <cylinderGeometry args={[0.03, 0.03, 0.88, 10]} />
          <Mat color={STEEL_DARK} metal={0.8} rough={0.3} />
        </mesh>
      ))}
      {board && <Box size={[0.55, 0.03, 0.36]} position={[-W / 4, 0.945, 0.02]} color="#d8b98a" rough={0.8} radius={0.01} />}
      <mesh position={[W / 4, 1.02, -0.02]} castShadow>
        <cylinderGeometry args={[0.16, 0.14, 0.2, 18]} />
        <Mat color="#b9c2cb" metal={0.85} rough={0.25} />
      </mesh>
    </group>
  );
}

// ------------------------------------------------------------------ prateleira e estoque seco

function Shelving({ w, d, seed, dry }: { w: number; d: number; seed: number; dry?: boolean }) {
  const W = w * 0.94;
  const D = d * 0.7;
  const H = dry ? 1.95 : 1.75;
  const levels = dry ? [0.12, 0.6, 1.08, 1.56] : [0.12, 0.6, 1.1, 1.6];
  const r = useMemo(() => rand(seed), [seed]);
  const goods = useMemo(() => {
    const out: Array<{ kind: "box" | "can" | "sack"; x: number; y: number; s: number; h: number; color: string }> = [];
    levels.forEach((y) => {
      let x = -W / 2 + 0.08;
      while (x < W / 2 - 0.2) {
        const kind = dry ? (r() > 0.55 ? "sack" : r() > 0.5 ? "can" : "box") : r() > 0.5 ? "can" : "box";
        const s = kind === "sack" ? 0.34 : kind === "can" ? 0.1 : 0.22 + r() * 0.1;
        const h = kind === "sack" ? 0.3 : kind === "can" ? 0.2 : 0.18 + r() * 0.18;
        if (r() > 0.2) out.push({ kind, x: x + s / 2, y: y + 0.02, s, h, color: kind === "sack" ? "#e6d3ae" : PALETTE[Math.floor(r() * PALETTE.length)]! });
        x += s + 0.05;
      }
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [W, dry, seed]);
  const post = dry ? "#a9895e" : STEEL_DARK;
  return (
    <group position={[0, 0, -d * 0.05]}>
      {[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].map(([x, z], i) => (
        <Box key={i} size={[0.05, H, 0.05]} position={[(x! * W) / 2, H / 2, (z! * D) / 2]} color={post} metal={dry ? 0.1 : 0.7} rough={0.4} />
      ))}
      {levels.map((y) => (
        <Box key={y} size={[W, 0.035, D]} position={[0, y, 0]} color={dry ? "#c8a774" : STEEL} metal={dry ? 0.05 : 0.6} rough={0.45} />
      ))}
      {goods.map((g, i) =>
        g.kind === "can" ? (
          <mesh key={i} position={[g.x, g.y + g.h / 2, 0.02]} castShadow>
            <cylinderGeometry args={[g.s / 2, g.s / 2, g.h, 12]} />
            <Mat color={g.color} metal={0.4} rough={0.4} />
          </mesh>
        ) : (
          <Box
            key={i}
            size={[g.s, g.h, Math.min(D * 0.8, g.kind === "sack" ? 0.3 : 0.26)]}
            position={[g.x, g.y + g.h / 2, 0]}
            color={g.color}
            rough={0.85}
            radius={g.kind === "sack" ? 0.08 : 0.015}
          />
        ),
      )}
    </group>
  );
}

// ------------------------------------------------------------------ câmara fria

function ColdRoom({ w, d, tint, openRef }: { w: number; d: number; tint: string; openRef: OpenRef }) {
  const W = w * 0.96;
  const D = d * 0.96;
  const H = 2.25;
  const door = useRef<Group>(null);
  useOpen(openRef, (t) => {
    if (door.current) door.current.rotation.y = -t * 1.2;
  });
  const dw = Math.min(0.95, W * 0.4);
  return (
    <group>
      <Box size={[W, H, D]} position={[0, H / 2, 0]} color="#dfe8ef" metal={0.2} rough={0.5} radius={0.05} />
      {Array.from({ length: Math.max(2, Math.round(w * 2)) }, (_, i) => (
        <Box
          key={i}
          size={[0.015, H * 0.96, 0.01]}
          position={[-W / 2 + (W / Math.max(2, Math.round(w * 2))) * (i + 0.5), H / 2, D / 2 + 0.005]}
          color="#c7d3dd"
        />
      ))}
      <Box size={[W + 0.01, 0.06, D + 0.01]} position={[0, H - 0.18, 0]} color={tint} emissive={tint} intensity={0.9} />
      <Box size={[W * 0.4, 0.3, D * 0.35]} position={[W * 0.2, H + 0.15, -D * 0.2]} color="#9aa5b1" metal={0.6} rough={0.35} radius={0.04} />
      <mesh position={[W * 0.2, H + 0.31, -D * 0.2]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.11, 20]} />
        <Mat color="#3a3f47" />
      </mesh>
      {/* interior iluminado */}
      <Box size={[dw * 0.94, 1.85, 0.02]} position={[-W / 2 + 0.25 + dw / 2, 0.97, D / 2 - 0.01]} color="#e2f4ff" emissive="#c3e9ff" intensity={0.8} />
      <group ref={door} position={[-W / 2 + 0.25, 0, D / 2 + 0.01]}>
        <Box size={[dw, 1.95, 0.08]} position={[dw / 2, 0.99, 0.04]} color="#cdd6de" metal={0.55} rough={0.3} radius={0.02} />
        <Box size={[0.06, 0.5, 0.06]} position={[dw - 0.1, 1.05, 0.12]} color={STEEL_DARK} metal={0.8} rough={0.25} />
        <Box size={[dw * 0.45, 0.28, 0.01]} position={[dw / 2, 1.55, 0.085]} color="#9fd3f5" emissive="#9fd3f5" intensity={0.35} />
      </group>
    </group>
  );
}

// ------------------------------------------------------------------ personalizado

function Custom({ w, d, tint }: { w: number; d: number; tint: string }) {
  const W = w * 0.86;
  const D = d * 0.8;
  return (
    <group>
      <Box size={[W, 0.95, D]} position={[0, 0.475, 0]} color={tint} rough={0.55} radius={0.08} />
      <Box size={[W * 0.6, 0.04, D * 0.5]} position={[0, 0.97, 0]} color="#ffffff" rough={0.5} radius={0.015} />
    </group>
  );
}

export function EquipmentModel({
  type,
  w,
  d,
  tint,
  openRef,
  seed,
}: {
  type: string;
  w: number;
  d: number;
  tint: string;
  openRef: OpenRef;
  seed: number;
}) {
  switch (type) {
    case "fridge":
      return <Fridge w={w} d={d} tint={tint} openRef={openRef} />;
    case "freezer":
      return <Freezer w={w} d={d} tint={tint} openRef={openRef} />;
    case "drawer":
      return <Drawer w={w} d={d} tint={tint} openRef={openRef} />;
    case "counter":
      return <Counter w={w} d={d} seed={seed} />;
    case "shelf":
      return <Shelving w={w} d={d} seed={seed} />;
    case "dry_storage":
      return <Shelving w={w} d={d} seed={seed} dry />;
    case "cold_room":
      return <ColdRoom w={w} d={d} tint={tint} openRef={openRef} />;
    default:
      return <Custom w={w} d={d} tint={tint} />;
  }
}
