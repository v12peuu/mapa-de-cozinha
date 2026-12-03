import { createContext, useContext, type ReactNode } from "react";
import { can as canDo, type Permission } from "@shared/domain";
import type { Establishment } from "./types";

interface EstContext {
  eid: string;
  est: Establishment;
  can: (p: Permission) => boolean;
}

const Ctx = createContext<EstContext | null>(null);

export function EstProvider({ est, children }: { est: Establishment; children: ReactNode }) {
  return <Ctx.Provider value={{ eid: est.id, est, can: (p) => canDo(est.role, p) }}>{children}</Ctx.Provider>;
}

export function useEst(): EstContext {
  const v = useContext(Ctx);
  if (!v) throw new Error("useEst fora do estabelecimento");
  return v;
}
