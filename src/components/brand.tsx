import {
  Archive,
  Box,
  Boxes,
  ChefHat,
  Refrigerator,
  Rows3,
  Snowflake,
  Warehouse,
  type LucideProps,
} from "lucide-react";
import type { LocationType } from "@shared/domain";
import { EQUIPMENT } from "@shared/domain";
import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <path d="M32 9 53 21.2 32 33.4 11 21.2Z" fill="#C6F432" />
      <path d="M11 21.2 32 33.4v22L11 43.2Z" fill="#4A505A" />
      <path d="M53 21.2 32 33.4v22l21-12.2Z" fill="#363B43" />
      <path d="M32 15.5 42 21.3 32 27 22 21.3Z" fill="#141619" opacity="0.18" />
      <circle cx="32" cy="21.2" r="3.6" fill="#141619" />
    </svg>
  );
}

export function Logo({ className, dark = true }: { className?: string; dark?: boolean }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark className="size-9" />
      <div className="leading-none">
        <div className={cn("font-display text-[19px] font-bold tracking-[-0.03em]", dark ? "text-paper" : "text-ink")}>
          Mapa de Cozinha
        </div>
        <div className={cn("mt-1 whitespace-nowrap font-mono text-[9px] tracking-[0.12em] uppercase", dark ? "text-lime" : "text-lime-deep")}>
          estoque · lotes · validade
        </div>
      </div>
    </div>
  );
}

const ICONS: Record<LocationType, React.ComponentType<LucideProps>> = {
  dry_storage: Warehouse,
  shelf: Rows3,
  fridge: Refrigerator,
  freezer: Snowflake,
  drawer: Archive,
  counter: ChefHat,
  cold_room: Boxes,
  custom: Box,
  compartment: Rows3,
};

export function EquipmentIcon({ type, className, ...rest }: { type: string } & LucideProps) {
  const Icon = ICONS[type as LocationType] ?? Box;
  return <Icon className={className} {...rest} />;
}

export function EquipmentBadge({ type, className, size = "md" }: { type: string; className?: string; size?: "sm" | "md" | "lg" }) {
  const tint = type === "compartment" ? "#B7AFA3" : (EQUIPMENT[type as keyof typeof EQUIPMENT]?.tint ?? "#B7AFA3");
  const dims = size === "sm" ? "size-8 rounded-lg" : size === "lg" ? "size-14 rounded-2xl" : "size-11 rounded-xl";
  const icon = size === "sm" ? "size-4" : size === "lg" ? "size-7" : "size-5";
  return (
    <span
      className={cn("relative inline-flex shrink-0 items-center justify-center bg-ink text-paper", dims, className)}
      style={{ boxShadow: `inset 0 -3px 0 ${tint}` }}
    >
      <EquipmentIcon type={type} className={icon} strokeWidth={2} style={{ color: tint }} />
    </span>
  );
}
