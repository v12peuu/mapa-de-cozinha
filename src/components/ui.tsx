import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CalendarClock, Loader2, Minus, PackageMinus, Plus, Scale, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ALERT_META, type AlertKind } from "@/lib/format";

// ------------------------------------------------------------------ botões

type Variant = "primary" | "dark" | "outline" | "ghost" | "danger" | "soft";
type Size = "sm" | "md" | "lg" | "xl";

const VARIANT: Record<Variant, string> = {
  primary: "bg-lime text-ink hover:bg-lime-2 shadow-lime active:shadow-none",
  dark: "bg-ink text-paper hover:bg-ink-3",
  outline: "border border-line-strong bg-card text-ink hover:border-ink-5 hover:bg-paper-2/40",
  ghost: "text-ink hover:bg-ink/5",
  danger: "bg-expired text-white hover:bg-expired-ink",
  soft: "bg-paper-2 text-ink hover:bg-line",
};
const SIZE: Record<Size, string> = {
  sm: "h-9 px-3 text-sm rounded-xl gap-1.5",
  md: "h-11 px-4 text-[15px] rounded-xl gap-2",
  lg: "h-13 px-5 text-base rounded-2xl gap-2",
  xl: "h-16 px-6 text-lg rounded-2xl gap-2.5",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, icon, block, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        "relative inline-flex select-none items-center justify-center font-semibold tracking-[-0.01em] transition-all duration-150",
        "active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50",
        VARIANT[variant],
        SIZE[size],
        block && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-[1.1em] animate-spin" /> : icon}
      {children}
    </button>
  );
});

export function IconButton({
  label,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-10 items-center justify-center rounded-xl text-ink transition hover:bg-ink/5 active:scale-95",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

// ------------------------------------------------------------------ superfícies

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("rounded-2xl border border-line bg-card shadow-card", className)} {...rest}>
      {children}
    </div>
  );
}

export function SectionTitle({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("mb-3 flex items-end justify-between gap-3", className)}>
      <h2 className="font-display text-lg font-semibold tracking-tight">{children}</h2>
      {action}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("mb-5 flex flex-wrap items-end justify-between gap-4 animate-rise", className)}>
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-[13px] font-medium text-muted">{eyebrow}</div>}
        <h1 className="font-display text-[28px] leading-[1.05] font-bold tracking-[-0.03em] text-balance sm:text-[34px]">
          {title}
        </h1>
        {subtitle && <p className="mt-1.5 max-w-2xl text-[15px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

// ------------------------------------------------------------------ formulários

export function Field({
  label,
  hint,
  error,
  children,
  optional,
  className,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  optional?: boolean;
  children: (id: string) => ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="flex items-baseline justify-between text-sm font-semibold text-ink">
        {label}
        {optional && <span className="text-xs font-normal text-faint">opcional</span>}
      </label>
      {children(id)}
      {error ? (
        <p className="text-sm font-medium text-expired-ink">{error}</p>
      ) : hint ? (
        <p className="text-[13px] text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

const inputBase =
  "w-full rounded-xl border border-line-strong bg-card px-3.5 text-ink placeholder:text-faint transition focus:border-ink focus:outline-none focus:ring-4 focus:ring-lime/40";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cn(inputBase, "h-12", className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cn(inputBase, "min-h-20 py-3", className)} {...rest} />;
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        inputBase,
        "h-12 appearance-none bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2216%22 height=%2216%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%23141619%22 stroke-width=%222%22><path d=%22m6 9 6 6 6-6%22/></svg>')] bg-[length:16px] bg-[right_14px_center] bg-no-repeat pr-10",
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
}

export function Chip({
  active,
  children,
  className,
  tone,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; tone?: "dark" | "lime" }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold transition active:scale-95 disabled:pointer-events-none disabled:opacity-40",
        active
          ? tone === "lime"
            ? "border-lime bg-lime text-ink"
            : "border-ink bg-ink text-paper"
          : "border-line-strong bg-card text-ink hover:border-ink-5",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
  dark,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: ReactNode; icon?: ReactNode }>;
  className?: string;
  dark?: boolean;
}) {
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex rounded-2xl p-1",
        dark ? "bg-ink-3 text-paper" : "border border-line bg-paper-2/70",
        className,
      )}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold transition",
              active
                ? dark
                  ? "bg-lime text-ink"
                  : "bg-card text-ink shadow-card"
                : dark
                  ? "text-smoke hover:text-paper"
                  : "text-muted hover:text-ink",
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ status

const ALERT_ICON: Record<AlertKind, ReactNode> = {
  expired: <AlertTriangle className="size-3.5" strokeWidth={2.5} />,
  soon: <CalendarClock className="size-3.5" strokeWidth={2.5} />,
  low: <PackageMinus className="size-3.5" strokeWidth={2.5} />,
  diverge: <Scale className="size-3.5" strokeWidth={2.5} />,
  ok: null,
};

export function StatusPill({ kind, children, className }: { kind: AlertKind; children?: ReactNode; className?: string }) {
  const meta = ALERT_META[kind];
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[12px] font-bold whitespace-nowrap",
        meta.bg,
        meta.text,
        className,
      )}
    >
      {ALERT_ICON[kind]}
      {children ?? meta.short}
    </span>
  );
}

export function AlertDot({ kind, pulse, className }: { kind: AlertKind; pulse?: boolean; className?: string }) {
  const meta = ALERT_META[kind];
  return (
    <span className={cn("relative inline-flex size-2.5", className)}>
      {pulse && <span className={cn("absolute inset-0 rounded-full animate-pulse-ring", meta.dot)} />}
      <span className={cn("relative size-2.5 rounded-full ring-2 ring-white/70", meta.dot)} />
    </span>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-md border border-line bg-paper-2 px-1.5 font-mono text-[12px] font-semibold text-ink-4",
        className,
      )}
    >
      {children}
    </span>
  );
}

// ------------------------------------------------------------------ estados

export function EmptyState({
  icon,
  title,
  children,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center rounded-3xl border border-dashed border-line-strong bg-card/60 px-6 py-10 text-center animate-fade",
        className,
      )}
    >
      {icon && (
        <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-ink text-lime shadow-float">{icon}</div>
      )}
      <h3 className="font-display text-xl font-semibold tracking-tight">{title}</h3>
      {children && <div className="mt-1.5 max-w-sm text-[15px] text-muted">{children}</div>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-xl bg-paper-2", className)} />;
}

export function PageSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-64" />
      <div className="grid gap-3 sm:grid-cols-3">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
      <Skeleton className="h-72" />
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <EmptyState
      icon={<AlertTriangle className="size-6" />}
      title="Não foi possível carregar"
      action={onRetry && <Button onClick={onRetry}>Tentar de novo</Button>}
    >
      {error instanceof Error ? error.message : "Tente novamente em instantes."}
    </EmptyState>
  );
}

// ------------------------------------------------------------------ painel deslizante

export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  side = "auto",
  wide,
  dark,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  side?: "auto" | "bottom";
  wide?: boolean;
  dark?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-stretch sm:justify-end" role="dialog" aria-modal>
      <div className="absolute inset-0 bg-ink/55 backdrop-blur-[2px] animate-fade" onClick={onClose} />
      <div
        ref={panel}
        tabIndex={-1}
        className={cn(
          "relative flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[28px] shadow-float outline-none animate-sheet",
          side === "auto" && "sm:m-3 sm:max-h-none sm:rounded-[28px]",
          side === "auto" ? (wide ? "sm:w-[560px]" : "sm:w-[460px]") : "sm:mb-6 sm:max-w-xl sm:rounded-[28px]",
          dark ? "bg-ink text-paper" : "bg-card",
        )}
      >
        <div className="flex justify-center pt-2.5 sm:hidden">
          <span className={cn("h-1.5 w-11 rounded-full", dark ? "bg-ink-4" : "bg-line-strong")} />
        </div>
        {title !== undefined && (
          <div className="flex items-center justify-between gap-3 px-5 pt-3 pb-2 sm:pt-5">
            <div className="min-w-0 font-display text-xl font-semibold tracking-tight">{title}</div>
            <IconButton label="Fechar" onClick={onClose} className={dark ? "text-paper hover:bg-white/10" : ""}>
              <X className="size-5" />
            </IconButton>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
        {footer && (
          <div className={cn("border-t px-5 py-4 safe-bottom", dark ? "border-ink-4" : "border-line bg-card")}>{footer}</div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  onConfirm,
  onClose,
  danger,
  loading,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  danger?: boolean;
  loading?: boolean;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      side="bottom"
      footer={
        <div className="flex gap-2">
          <Button variant="outline" block onClick={onClose}>
            Cancelar
          </Button>
          <Button variant={danger ? "danger" : "dark"} block onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="text-[15px] text-muted">{children}</div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ quantidade

export function QtyStepper({
  value,
  onChange,
  step = 1,
  unitLabel,
  autoFocus,
  max,
}: {
  value: string;
  onChange: (v: string) => void;
  step?: number;
  unitLabel?: string;
  autoFocus?: boolean;
  max?: number;
}) {
  const n = Number(value.replace(",", ".")) || 0;
  const set = (v: number) => {
    const clamped = Math.max(0, max != null ? Math.min(v, max) : v);
    onChange(String(Math.round(clamped * 1000) / 1000).replace(".", ","));
  };
  return (
    <div className="flex items-stretch gap-2">
      <button
        type="button"
        aria-label="Diminuir"
        onClick={() => set(n - step)}
        className="flex w-16 items-center justify-center rounded-2xl bg-paper-2 text-ink transition active:scale-95 active:bg-line"
      >
        <Minus className="size-6" strokeWidth={2.5} />
      </button>
      <label className="relative flex h-20 min-w-0 flex-1 items-center justify-center rounded-2xl border-2 border-ink bg-card focus-within:ring-4 focus-within:ring-lime/50">
        <input
          inputMode="decimal"
          autoFocus={autoFocus}
          value={value}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => onChange(e.target.value.replace(/[^\d,.]/g, ""))}
          className="w-full bg-transparent text-center font-display text-[40px] font-bold tracking-tight tabular outline-none"
          placeholder="0"
          aria-label="Quantidade"
        />
        {unitLabel && (
          <span className="pointer-events-none absolute right-4 bottom-2 text-sm font-semibold text-muted">{unitLabel}</span>
        )}
      </label>
      <button
        type="button"
        aria-label="Aumentar"
        onClick={() => set(n + step)}
        className="flex w-16 items-center justify-center rounded-2xl bg-ink text-lime transition active:scale-95"
      >
        <Plus className="size-6" strokeWidth={2.5} />
      </button>
    </div>
  );
}

export function parseQty(v: string): number {
  const n = Number(v.replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

export function Stat({
  label,
  value,
  hint,
  tone,
  onClick,
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: AlertKind;
  onClick?: () => void;
  icon?: ReactNode;
}) {
  const meta = tone ? ALERT_META[tone] : null;
  const Comp = onClick ? "button" : "div";
  return (
    <Comp
      onClick={onClick}
      className={cn(
        "group flex flex-col items-start rounded-2xl border p-4 text-left transition",
        meta ? cn(meta.bg, "border-transparent") : "border-line bg-card",
        onClick && "hover:-translate-y-0.5 hover:shadow-float active:scale-[0.98]",
      )}
    >
      <div className={cn("flex items-center gap-1.5 text-[13px] font-semibold", meta ? meta.text : "text-muted")}>
        {icon}
        {label}
      </div>
      <div className={cn("mt-1 font-display text-4xl font-bold tracking-tight tabular", meta && meta.text)}>{value}</div>
      {hint && <div className={cn("mt-0.5 text-[13px]", meta ? meta.text : "text-muted")}>{hint}</div>}
    </Comp>
  );
}
