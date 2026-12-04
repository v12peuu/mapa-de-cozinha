import { UNIT_LABEL, type Unit } from "@shared/domain";
import type { ExpiryStatus } from "./types";

const nf = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

export function num(n: number): string {
  return nf.format(Math.round(n * 1000) / 1000);
}

export function unitShort(unit: string): string {
  return UNIT_LABEL[unit as Unit]?.short ?? unit;
}

export function qty(n: number, unit: string): string {
  return `${num(n)} ${unitShort(unit)}`;
}

/** "1 lote", "3 lotes", "0 lotes". */
export function plural(n: number, one: string, many: string): string {
  return `${num(n)} ${n === 1 ? one : many}`;
}

export function unitName(unit: string, n = 2): string {
  const u = UNIT_LABEL[unit as Unit];
  if (!u) return unit;
  return n === 1 ? u.one : u.many;
}

const dateFmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" });
const dateFull = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
const timeFmt = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "long" });

/** Datas de calendário (YYYY-MM-DD) sem deslocamento de fuso. */
export function day(date: string | null | undefined): string {
  if (!date) return "—";
  const d = new Date(`${date}T12:00:00Z`);
  const label = dateFmt.format(d).replace(".", "");
  // Mostra o ano quando a data não é do ano corrente, para não confundir validades longas.
  return d.getUTCFullYear() === new Date().getFullYear() ? label : `${label} de ${d.getUTCFullYear()}`;
}

export function dayFull(date: string | null | undefined): string {
  if (!date) return "—";
  return dateFull.format(new Date(`${date}T12:00:00Z`));
}

export function time(iso: string): string {
  return timeFmt.format(new Date(iso));
}

export function longDay(d = new Date()): string {
  const s = dayFmt.format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function relative(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 45) return "agora";
  if (diff < 3600) return `há ${Math.round(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.round(diff / 3600)} h`;
  if (diff < 86400 * 2) return `ontem, ${time(iso)}`;
  if (diff < 86400 * 7) return `há ${Math.round(diff / 86400)} dias`;
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short" }).format(new Date(iso));
}

export function dayKey(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Hoje";
  if (d.toDateString() === yesterday.toDateString()) return "Ontem";
  return longDay(d);
}

export function expiryText(daysLeft: number | null, expiresAt: string | null): string {
  if (!expiresAt || daysLeft == null) return "Sem validade";
  if (daysLeft < -1) return `Venceu há ${-daysLeft} dias`;
  if (daysLeft === -1) return "Venceu ontem";
  if (daysLeft === 0) return "Vence hoje";
  if (daysLeft === 1) return "Vence amanhã";
  if (daysLeft <= 30) return `Vence em ${daysLeft} dias`;
  return `Vence ${day(expiresAt)}`;
}

export function addDaysISO(base: string, days: number): string {
  const d = new Date(`${base}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((new Date(`${to}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime()) / 86400000);
}

export type AlertKind = "expired" | "soon" | "low" | "diverge" | "ok";

export const ALERT_META: Record<AlertKind, { label: string; short: string; text: string; bg: string; dot: string; hex: string }> = {
  expired: {
    label: "Vencidos",
    short: "Vencido",
    text: "text-expired-ink",
    bg: "bg-expired-soft",
    dot: "bg-expired",
    hex: "#e5484d",
  },
  soon: {
    label: "Vencendo",
    short: "Vence logo",
    text: "text-soon-ink",
    bg: "bg-soon-soft",
    dot: "bg-soon",
    hex: "#f5a524",
  },
  low: {
    label: "Abaixo do mínimo",
    short: "Estoque baixo",
    text: "text-low-ink",
    bg: "bg-low-soft",
    dot: "bg-low",
    hex: "#3b82f6",
  },
  diverge: {
    label: "Divergências",
    short: "Divergência",
    text: "text-diverge-ink",
    bg: "bg-diverge-soft",
    dot: "bg-diverge",
    hex: "#8b5cf6",
  },
  ok: { label: "Em dia", short: "Em dia", text: "text-ok-ink", bg: "bg-ok-soft", dot: "bg-ok", hex: "#1fa971" },
};

export function expiryKind(status: ExpiryStatus): AlertKind | null {
  if (status === "expired") return "expired";
  if (status === "soon") return "soon";
  return null;
}

/** Alerta mais grave de um local: vencido > divergência > vencendo > baixo. */
export function worstAlert(stats?: { expired: number; soon: number; low: number; divergences: number } | null): AlertKind | null {
  if (!stats) return null;
  if (stats.expired) return "expired";
  if (stats.divergences) return "diverge";
  if (stats.soon) return "soon";
  if (stats.low) return "low";
  return null;
}

export function alertCount(stats?: { expired: number; soon: number; low: number; divergences: number } | null): number {
  if (!stats) return 0;
  return stats.expired + stats.soon + stats.low + stats.divergences;
}
