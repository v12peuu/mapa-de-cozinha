import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type {
  Alerts,
  Area,
  Billing,
  Dashboard,
  Establishment,
  Invitation,
  Item,
  Location,
  LocationDetail,
  LotDetail,
  Me,
  Member,
  Movement,
  StockLine,
} from "./types";

export const keys = {
  me: ["me"] as const,
  est: (eid: string) => ["e", eid] as const,
};

export function useMe() {
  return useQuery({ queryKey: keys.me, queryFn: () => api.get<Me>("/auth/me"), staleTime: 60_000 });
}

export function useBilling() {
  return useQuery({ queryKey: ["billing"], queryFn: () => api.get<Billing>("/billing") });
}

const e = (eid: string, path: string) => `/e/${eid}${path}`;

export function useEstablishment(eid: string) {
  return useQuery({ queryKey: [...keys.est(eid), "info"], queryFn: () => api.get<Establishment>(e(eid, "")) });
}

export function useAreas(eid: string) {
  return useQuery({ queryKey: [...keys.est(eid), "areas"], queryFn: () => api.get<Area[]>(e(eid, "/areas")) });
}

export function useLocations(eid: string) {
  return useQuery({ queryKey: [...keys.est(eid), "locations"], queryFn: () => api.get<Location[]>(e(eid, "/locations")) });
}

export function useLocation(eid: string, id: string) {
  return useQuery({
    queryKey: [...keys.est(eid), "location", id],
    queryFn: () => api.get<LocationDetail>(e(eid, `/locations/${id}`)),
  });
}

export function useItems(eid: string) {
  return useQuery({ queryKey: [...keys.est(eid), "items"], queryFn: () => api.get<Item[]>(e(eid, "/items")) });
}

export function useItem(eid: string, id: string) {
  return useQuery({
    queryKey: [...keys.est(eid), "item", id],
    queryFn: () => api.get<{ item: Item; stock: StockLine[]; movements: Movement[] }>(e(eid, `/items/${id}`)),
  });
}

export function useLot(eid: string, id: string) {
  return useQuery({ queryKey: [...keys.est(eid), "lot", id], queryFn: () => api.get<LotDetail>(e(eid, `/lots/${id}`)) });
}

export function useStock(eid: string) {
  return useQuery({ queryKey: [...keys.est(eid), "stock"], queryFn: () => api.get<StockLine[]>(e(eid, "/stock")) });
}

export function useDashboard(eid: string) {
  return useQuery({
    queryKey: [...keys.est(eid), "dashboard"],
    queryFn: () => api.get<Dashboard>(e(eid, "/dashboard")),
    refetchInterval: 60_000,
  });
}

export function useAlerts(eid: string) {
  return useQuery({ queryKey: [...keys.est(eid), "alerts"], queryFn: () => api.get<Alerts>(e(eid, "/alerts")) });
}

export function useMovements(eid: string, params: Record<string, string | undefined>) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
  return useQuery({
    queryKey: [...keys.est(eid), "movements", qs],
    queryFn: () => api.get<Movement[]>(e(eid, `/movements${qs ? `?${qs}` : ""}`)),
  });
}

export function useMembers(eid: string) {
  return useQuery({
    queryKey: [...keys.est(eid), "members"],
    queryFn: () => api.get<{ members: Member[]; invitations: Invitation[] }>(e(eid, "/members")),
  });
}

/** Invalida tudo que depende do estoque do estabelecimento depois de uma escrita. */
export function useInvalidate(eid: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: keys.est(eid) });
}
