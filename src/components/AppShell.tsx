import { useState, type ReactNode } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Boxes,
  Building2,
  ClipboardCheck,
  History,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  Plus,
  QrCode,
  ScanLine,
  Settings,
  ShieldCheck,
  Warehouse,
} from "lucide-react";
import { Logo, LogoMark } from "./brand";
import { Sheet } from "./ui";
import { cn } from "@/lib/utils";
import { useEst } from "@/lib/est-context";
import { useDashboard, useMe } from "@/lib/queries";
import { api } from "@/lib/api";
import { ROLE_LABEL } from "@shared/domain";
import { useMovementSheet } from "@/features/movements/MovementSheet";
import { BillingBanner } from "@/features/billing/Billing";

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  exact?: boolean;
  badge?: number;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { eid, est } = useEst();
  const me = useMe();
  const dash = useDashboard(eid);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [more, setMore] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const movement = useMovementSheet();
  const a = dash.data?.alerts;
  const alertTotal = a ? a.expired.length + a.soon.length + a.low.length + a.divergences.length : 0;

  const base = `/e/${eid}`;
  const nav: NavItem[] = [
    { to: base, label: "Início", icon: <LayoutDashboard className="size-5" />, exact: true },
    { to: `${base}/mapa`, label: "Mapa", icon: <MapIcon className="size-5" /> },
    { to: `${base}/estoque`, label: "Estoque", icon: <Boxes className="size-5" /> },
    { to: `${base}/locais`, label: "Locais", icon: <Warehouse className="size-5" /> },
    { to: `${base}/movimentacoes`, label: "Movimentações", icon: <History className="size-5" /> },
    { to: `${base}/alertas`, label: "Alertas", icon: <Bell className="size-5" />, badge: alertTotal },
    { to: `${base}/contagem`, label: "Contagem", icon: <ClipboardCheck className="size-5" /> },
    { to: `${base}/qrcodes`, label: "QR Codes", icon: <QrCode className="size-5" /> },
    { to: `${base}/ajustes`, label: "Ajustes", icon: <Settings className="size-5" /> },
  ];
  const isActive = (item: NavItem) => (item.exact ? path === item.to || path === `${item.to}/` : path.startsWith(item.to));

  const logout = async () => {
    await api.post("/auth/logout");
    qc.clear();
    navigate({ to: "/entrar" });
  };

  const multiple = (me.data?.establishments.length ?? 0) > 1;

  return (
    <div className="min-h-dvh lg:flex">
      {/* Barra lateral (desktop) */}
      <aside className="no-print sticky top-0 hidden h-dvh w-[272px] shrink-0 flex-col bg-ink text-paper lg:flex">
        <div className="blueprint px-5 pt-6 pb-5">
          <Logo />
          <Link
            to="/estabelecimentos"
            className="mt-5 flex items-center gap-3 rounded-2xl border border-ink-4 bg-ink-2/80 p-3 transition hover:border-ink-5"
          >
            <span className="flex size-9 items-center justify-center rounded-xl bg-ink-3 text-lime">
              <Building2 className="size-5" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold">{est.name}</span>
              <span className="block text-xs text-smoke">
                {ROLE_LABEL[est.role]} {multiple && "· trocar"}
              </span>
            </span>
          </Link>
        </div>
        <div className="px-4">
          <Link
            to="/e/$eid/escanear"
            params={{ eid }}
            className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-lime font-semibold text-ink shadow-lime transition hover:bg-lime-2 active:scale-[0.98]"
          >
            <ScanLine className="size-5" /> Escanear QR Code
          </Link>
          <button
            onClick={() => movement.open({})}
            className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-ink-4 font-semibold text-paper transition hover:bg-ink-3"
          >
            <Plus className="size-5" /> Registrar movimentação
          </button>
        </div>
        <nav className="mt-4 flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
          {nav.map((item) => {
            const active = isActive(item);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  "group relative flex h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-medium transition",
                  active ? "bg-ink-3 text-paper" : "text-smoke hover:bg-ink-2 hover:text-paper",
                )}
              >
                {active && <span className="absolute top-2.5 bottom-2.5 left-0 w-1 rounded-full bg-lime" />}
                <span className={active ? "text-lime" : ""}>{item.icon}</span>
                {item.label}
                {!!item.badge && (
                  <span className="ml-auto rounded-full bg-expired px-2 py-0.5 text-xs font-bold text-white">{item.badge}</span>
                )}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-ink-3 p-4">
          <div className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-full bg-ink-3 font-display font-bold text-lime">
              {me.data?.user?.name?.[0]?.toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{me.data?.user?.name}</div>
              <div className="truncate text-xs text-smoke">{me.data?.user?.email}</div>
            </div>
            <button onClick={logout} aria-label="Sair" title="Sair" className="rounded-lg p-2 text-smoke hover:bg-ink-3 hover:text-paper">
              <LogOut className="size-4.5" />
            </button>
          </div>
          {me.data?.user?.isOwner && (
            <Link to="/dono" className="mt-3 flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-lime hover:bg-ink-3">
              <ShieldCheck className="size-4.5" /> Painel do dono
            </Link>
          )}
        </div>
      </aside>

      {/* Topo (celular) */}
      <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-3 bg-ink px-4 text-paper lg:hidden">
        <Link to="/e/$eid" params={{ eid }} className="flex min-w-0 items-center gap-2.5">
          <LogoMark className="size-8 shrink-0" />
          <span className="min-w-0">
            <span className="block truncate font-display text-[17px] leading-tight font-bold tracking-tight">{est.name}</span>
            <span className="block text-[11px] leading-tight text-smoke">{ROLE_LABEL[est.role]}</span>
          </span>
        </Link>
        <Link
          to="/e/$eid/alertas"
          params={{ eid }}
          className="relative ml-auto flex size-10 items-center justify-center rounded-xl text-paper"
          aria-label="Alertas"
        >
          <Bell className="size-5" />
          {alertTotal > 0 && (
            <span className="absolute top-1 right-0.5 min-w-5 rounded-full bg-expired px-1 text-center text-[11px] font-bold text-white">
              {alertTotal}
            </span>
          )}
        </Link>
      </header>

      <main className="min-w-0 flex-1 px-4 pt-5 pb-32 sm:px-6 lg:px-10 lg:pt-8 lg:pb-12 print:p-0">
        <div className="mx-auto max-w-[1240px]">
          <BillingBanner />
          {children}
        </div>
      </main>

      {/* Navegação inferior (celular) */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-40 bg-ink/95 text-paper backdrop-blur safe-bottom lg:hidden">
        <div className="mx-auto grid h-[68px] max-w-md grid-cols-5 items-center px-2">
          <BottomLink to={base} exact label="Início" icon={<LayoutDashboard className="size-[22px]" />} path={path} />
          <BottomLink to={`${base}/mapa`} label="Mapa" icon={<MapIcon className="size-[22px]" />} path={path} />
          <div className="flex justify-center">
            <Link
              to="/e/$eid/escanear"
              params={{ eid }}
              aria-label="Escanear QR Code"
              className="-mt-7 flex size-[66px] items-center justify-center rounded-[22px] bg-lime text-ink shadow-lime ring-[5px] ring-paper transition active:scale-90"
            >
              <ScanLine className="size-7" strokeWidth={2.4} />
            </Link>
          </div>
          <BottomLink to={`${base}/estoque`} label="Estoque" icon={<Boxes className="size-[22px]" />} path={path} />
          <button
            onClick={() => setMore(true)}
            className="flex flex-col items-center gap-1 text-[11px] font-semibold text-smoke"
          >
            <Menu className="size-[22px]" />
            Mais
          </button>
        </div>
      </nav>

      <Sheet open={more} onClose={() => setMore(false)} title="Menu" dark>
        <div className="grid grid-cols-3 gap-2 pb-2">
          {nav.slice(3).map((item) => (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMore(false)}
              className={cn(
                "relative flex flex-col items-center gap-2 rounded-2xl bg-ink-2 px-2 py-4 text-center text-[13px] font-semibold",
                isActive(item) ? "text-lime ring-1 ring-lime/50" : "text-paper",
              )}
            >
              {item.icon}
              {item.label}
              {!!item.badge && (
                <span className="absolute top-2 right-2 rounded-full bg-expired px-1.5 text-[11px] font-bold text-white">
                  {item.badge}
                </span>
              )}
            </Link>
          ))}
        </div>
        <button
          onClick={() => {
            setMore(false);
            movement.open({});
          }}
          className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-lime font-semibold text-ink"
        >
          <Plus className="size-5" /> Registrar movimentação
        </button>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Link
            to="/estabelecimentos"
            onClick={() => setMore(false)}
            className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-ink-4 text-sm font-semibold"
          >
            <Building2 className="size-4.5" /> Estabelecimentos
          </Link>
          <button
            onClick={logout}
            className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-ink-4 text-sm font-semibold"
          >
            <LogOut className="size-4.5" /> Sair
          </button>
          {me.data?.user?.isOwner && (
            <Link
              to="/dono"
              onClick={() => setMore(false)}
              className="col-span-2 flex h-12 items-center justify-center gap-2 rounded-2xl border border-lime text-sm font-semibold text-lime"
            >
              <ShieldCheck className="size-4.5" /> Painel do dono
            </Link>
          )}
        </div>
        <p className="mt-4 text-center text-xs text-smoke">
          {me.data?.user?.name} · {ROLE_LABEL[est.role]}
        </p>
      </Sheet>
    </div>
  );
}

function BottomLink({ to, label, icon, path, exact }: { to: string; label: string; icon: ReactNode; path: string; exact?: boolean }) {
  const active = exact ? path === to || path === `${to}/` : path.startsWith(to);
  return (
    <Link
      to={to}
      className={cn(
        "flex flex-col items-center gap-1 text-[11px] font-semibold transition",
        active ? "text-lime" : "text-smoke",
      )}
    >
      {icon}
      {label}
    </Link>
  );
}
