import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { MOVEMENT_LABEL } from "@shared/domain";
import { TYPE_UI } from "@/features/movements/MovementSheet";
import { StatusPill } from "./ui";
import { expiryKind, expiryText, num, qty, relative, time, unitShort } from "@/lib/format";
import type { Item, Movement, StockLine } from "@/lib/types";
import { cn } from "@/lib/utils";

export function MovementRow({ m, eid, showTime }: { m: Movement; eid: string; showTime?: boolean }) {
  const ui = TYPE_UI[m.type];
  const sign = m.delta > 0 ? "+" : m.delta < 0 ? "−" : "";
  const where =
    m.type === "transfer" ? (
      <>
        {m.fromLocation} <ArrowRight className="inline size-3" /> {m.toLocation}
      </>
    ) : (
      (m.toLocation ?? m.fromLocation)
    );
  const shown =
    m.inputQuantity != null && m.inputUnit && m.inputUnit !== m.baseUnit && m.type !== "adjustment" && m.type !== "count"
      ? `${num(m.inputQuantity)} ${unitShort(m.inputUnit)}`
      : null;
  return (
    <div className="flex gap-3 py-3">
      <span className={cn("mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl [&>svg]:size-5", ui.tone)}>{ui.icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold">{MOVEMENT_LABEL[m.type].label}</span>
          <Link to="/e/$eid/estoque/$itemId" params={{ eid, itemId: m.itemId }} className="truncate font-semibold text-ink hover:underline">
            {m.itemName}
          </Link>
          {m.lotCode && m.lotId && (
            <Link to="/e/$eid/lotes/$lotId" params={{ eid, lotId: m.lotId }} className="font-mono text-[12px] font-bold text-muted hover:text-ink">
              {m.lotCode}
              {m.toLotCode && m.toLotCode !== m.lotCode && ` → ${m.toLotCode}`}
            </Link>
          )}
        </div>
        <div className="truncate text-[13px] text-muted">{where}</div>
        {(m.reason || m.notes) && (
          <div className="mt-1 line-clamp-2 text-[13px] text-ink-5">
            {m.reason && <span className="font-medium">{m.reason}</span>}
            {m.reason && m.notes && " · "}
            {m.notes}
          </div>
        )}
        <div className="mt-0.5 text-[12px] text-faint">
          {m.userName} · {showTime ? time(m.createdAt) : relative(m.createdAt)}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div
          className={cn(
            "font-display text-[17px] font-bold tabular",
            m.delta > 0 ? "text-ok-ink" : m.delta < 0 ? (m.type === "loss" ? "text-expired-ink" : "text-ink") : "text-ink",
          )}
        >
          {sign}
          {qty(m.quantity, m.baseUnit)}
        </div>
        {shown && <div className="text-[12px] text-muted">{shown}</div>}
        {m.balanceAfter != null && <div className="text-[12px] text-faint">saldo {num(m.balanceAfter)}</div>}
      </div>
    </div>
  );
}

export function LotRow({ s, eid, showLocation = true, showItem = true }: { s: StockLine; eid: string; showLocation?: boolean; showItem?: boolean }) {
  const kind = expiryKind(s.status);
  return (
    <Link
      to="/e/$eid/lotes/$lotId"
      params={{ eid, lotId: s.lotId }}
      className="flex items-center gap-3 rounded-2xl px-2 py-2.5 transition hover:bg-paper-2/60"
    >
      <span className={cn("h-10 w-1.5 shrink-0 rounded-full", kind === "expired" ? "bg-expired" : kind === "soon" ? "bg-soon" : "bg-line")} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {showItem && <span className="truncate font-semibold">{s.itemName}</span>}
          <span className="font-mono text-[12px] font-bold text-muted">{s.lotCode}</span>
          {s.openedAt && <span className="rounded bg-soon-soft px-1.5 text-[11px] font-bold text-soon-ink">aberto</span>}
        </div>
        {/* A validade nunca é cortada: em tela estreita, o nome do local é que encolhe. */}
        <div className="flex min-w-0 text-[13px] text-muted">
          {showLocation && (
            <span className="truncate">
              {s.equipmentName !== s.locationName ? `${s.equipmentName} › ${s.locationName}` : s.locationName}
            </span>
          )}
          {showLocation && <span className="shrink-0 whitespace-pre"> · </span>}
          <span className={cn("shrink-0", kind === "expired" ? "font-semibold text-expired-ink" : kind === "soon" ? "font-semibold text-soon-ink" : "")}>
            {expiryText(s.daysLeft, s.expiresAt)}
          </span>
        </div>
      </div>
      <div className="font-display text-[17px] font-bold tabular">{qty(s.quantity, s.baseUnit)}</div>
    </Link>
  );
}

export function ItemRow({ item, eid }: { item: Item; eid: string }) {
  const pct = item.minQty ? Math.min(100, (item.total / item.minQty) * 100) : null;
  return (
    <Link
      to="/e/$eid/estoque/$itemId"
      params={{ eid, itemId: item.id }}
      className="group flex items-center gap-3 rounded-2xl border border-line bg-card p-3.5 transition hover:border-ink-5 hover:shadow-card"
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[16px] font-semibold">{item.name}</span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
          <span>{item.category}</span>
          {item.locationCount > 0 && <span>· {item.locationCount} {item.locationCount === 1 ? "local" : "locais"}</span>}
          {item.expired > 0 && <StatusPill kind="expired">{item.expired} vencido{item.expired > 1 ? "s" : ""}</StatusPill>}
          {item.soon > 0 && <StatusPill kind="soon">{item.soon} vencendo</StatusPill>}
          {item.low && <StatusPill kind="low" />}
        </div>
        {pct != null && (
          <div className="mt-2 h-1.5 w-full max-w-56 overflow-hidden rounded-full bg-paper-2">
            <div className={cn("h-full rounded-full", item.low ? "bg-low" : "bg-ok")} style={{ width: `${Math.max(pct, 3)}%` }} />
          </div>
        )}
      </div>
      <div className="text-right">
        <div className={cn("font-display text-xl font-bold tabular", item.total === 0 && "text-faint")}>{qty(item.total, item.baseUnit)}</div>
        {item.minQty != null && <div className="text-[12px] text-muted">mín. {qty(item.minQty, item.baseUnit)}</div>}
      </div>
    </Link>
  );
}
