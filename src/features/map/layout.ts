import type { Area, Location, LocationStats } from "@/lib/types";

export interface Placement {
  posX: number;
  posZ: number;
  rot: number;
  sizeW: number;
  sizeD: number;
}

export interface MapEquipment extends Placement {
  id: string;
  type: string;
  name: string;
  code: string;
  areaId: string | null;
  stats?: LocationStats | null;
}

export function footprint(p: Placement) {
  const odd = p.rot % 2 === 1;
  return { x: p.posX, z: p.posZ, w: odd ? p.sizeD : p.sizeW, d: odd ? p.sizeW : p.sizeD };
}

export function overlaps(a: ReturnType<typeof footprint>, b: ReturnType<typeof footprint>) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.z < b.z + b.d && b.z < a.z + a.d;
}

export function isValidPlacement(id: string, p: Placement, all: MapEquipment[], cols: number, rows: number) {
  const f = footprint(p);
  if (f.x < 0 || f.z < 0 || f.x + f.w > cols || f.z + f.d > rows) return false;
  return !all.some((o) => o.id !== id && overlaps(footprint(o), f));
}

export function clampPlacement(p: Placement, cols: number, rows: number): Placement {
  const f = footprint(p);
  return {
    ...p,
    posX: Math.max(0, Math.min(cols - f.w, p.posX)),
    posZ: Math.max(0, Math.min(rows - f.d, p.posZ)),
  };
}

/** Centro do equipamento em coordenadas do mundo (mapa centralizado na origem). */
export function worldCenter(p: Placement, cols: number, rows: number): [number, number] {
  const f = footprint(p);
  return [f.x + f.w / 2 - cols / 2, f.z + f.d / 2 - rows / 2];
}

export function areaZones(equipment: MapEquipment[], areas: Area[]) {
  return areas
    .map((a) => {
      const own = equipment.filter((e) => e.areaId === a.id).map(footprint);
      if (!own.length) return null;
      const x0 = Math.min(...own.map((f) => f.x));
      const z0 = Math.min(...own.map((f) => f.z));
      const x1 = Math.max(...own.map((f) => f.x + f.w));
      const z1 = Math.max(...own.map((f) => f.z + f.d));
      return { id: a.id, name: a.name, color: a.color, x: x0, z: z0, w: x1 - x0, d: z1 - z0 };
    })
    .filter(Boolean) as Array<{ id: string; name: string; color: string; x: number; z: number; w: number; d: number }>;
}

export function toEquipment(locations: Location[]): MapEquipment[] {
  return locations
    .filter((l) => !l.parentId)
    .map((l) => ({
      id: l.id,
      type: l.type,
      name: l.name,
      code: l.code,
      areaId: l.areaId,
      posX: l.posX,
      posZ: l.posZ,
      rot: l.rot,
      sizeW: l.sizeW,
      sizeD: l.sizeD,
      stats: l.stats,
    }));
}

let webglCache: boolean | null = null;
export function hasWebGL(): boolean {
  if (webglCache != null) return webglCache;
  try {
    const canvas = document.createElement("canvas");
    webglCache = Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    webglCache = false;
  }
  return webglCache;
}
