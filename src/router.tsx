import { useEffect, type ReactNode } from "react";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Navigate,
  Outlet,
  useNavigate,
  useParams,
  useRouterState,
} from "@tanstack/react-router";
import { Compass } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Button, EmptyState } from "@/components/ui";
import { EstProvider } from "@/lib/est-context";
import { useEstablishment, useMe } from "@/lib/queries";
import { ApiError } from "@/lib/api";
import { MovementProvider } from "@/features/movements/MovementSheet";
import { ForgotPage, InvitePage, LoginPage, ResetPage, SignupPage } from "@/routes/auth";
import { EstablishmentsPage, FullScreenLoading, QrResolvePage } from "@/routes/establishments";
import { DashboardPage } from "@/routes/dashboard";
import { MapEditorPage, MapPage } from "@/routes/map";
import { LocationPage, LocationsPage } from "@/routes/locations";
import { ItemFormPage, ItemPage, LotPage, StockPage } from "@/routes/stock";
import { AlertsPage, CountPage, MovementsPage, ScanPage } from "@/routes/operations";
import { QrCodesPage } from "@/routes/qrcodes";
import { SettingsPage } from "@/routes/settings";
import { OnboardingPage } from "@/routes/onboarding";
import { OwnerPage } from "@/routes/owner";

// ------------------------------------------------------------------ helpers de busca

const str = (v: unknown) => (typeof v === "string" && v.length ? v : typeof v === "number" ? String(v) : undefined);

// ------------------------------------------------------------------ guardas

function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  const href = useRouterState({ select: (s) => s.location.href });
  if (me.isLoading) return <FullScreenLoading />;
  if (!me.data?.user) return <Navigate to="/entrar" search={{ next: href }} replace />;
  return <>{children}</>;
}

function NotFound() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-paper p-6">
      <EmptyState
        icon={<Compass className="size-6" />}
        title="Página não encontrada"
        action={
          <Link to="/">
            <Button>Voltar ao início</Button>
          </Link>
        }
      >
        O endereço pode estar errado ou você não tem acesso a ele.
      </EmptyState>
    </div>
  );
}

function HomeRedirect() {
  const me = useMe();
  if (me.isLoading) return <FullScreenLoading />;
  if (!me.data?.user) return <Navigate to="/entrar" replace />;
  const list = me.data.establishments;
  if (list.length === 1) {
    const e = list[0]!;
    return e.onboardingStep < 7 && e.role === "admin" ? (
      <Navigate to="/e/$eid/configurar" params={{ eid: e.id }} replace />
    ) : (
      <Navigate to="/e/$eid" params={{ eid: e.id }} replace />
    );
  }
  return <Navigate to="/estabelecimentos" replace />;
}

function EstablishmentLayout() {
  const { eid } = useParams({ strict: false }) as { eid: string };
  const est = useEstablishment(eid);
  const navigate = useNavigate();
  const notMember = est.error instanceof ApiError && (est.error.status === 404 || est.error.status === 403);

  useEffect(() => {
    if (est.error instanceof ApiError && est.error.status === 401) {
      navigate({ to: "/entrar", search: { next: window.location.pathname }, replace: true });
    }
  }, [est.error, navigate]);

  if (est.isLoading) return <FullScreenLoading />;
  if (notMember) return <NotFound />;
  if (!est.data) return <FullScreenLoading label="Tentando reconectar…" />;
  return (
    <EstProvider est={est.data}>
      <MovementProvider>
        <Outlet />
      </MovementProvider>
    </EstProvider>
  );
}

// ------------------------------------------------------------------ árvore de rotas

const rootRoute = createRootRoute({
  component: () => <Outlet />,
  notFoundComponent: NotFound,
});

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: HomeRedirect });

type S = Record<string, unknown>;
const authSearch = (s: S): { next?: string; email?: string } => ({ next: str(s.next), email: str(s.email) });
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: "/entrar", validateSearch: authSearch, component: LoginPage });
const signupRoute = createRoute({ getParentRoute: () => rootRoute, path: "/criar-conta", validateSearch: authSearch, component: SignupPage });
const forgotRoute = createRoute({ getParentRoute: () => rootRoute, path: "/recuperar-senha", component: ForgotPage });
const resetRoute = createRoute({ getParentRoute: () => rootRoute, path: "/redefinir-senha/$token", component: ResetPage });
const inviteRoute = createRoute({ getParentRoute: () => rootRoute, path: "/convite/$token", component: InvitePage });
const qrRoute = createRoute({ getParentRoute: () => rootRoute, path: "/q/$token", component: QrResolvePage });
const establishmentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/estabelecimentos",
  component: () => (
    <RequireAuth>
      <EstablishmentsPage />
    </RequireAuth>
  ),
});

// Painel do dono do sistema. O servidor só responde para os e-mails de OWNER_EMAILS.
const ownerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/dono",
  component: () => (
    <RequireAuth>
      <OwnerPage />
    </RequireAuth>
  ),
});

const estRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/e/$eid",
  component: () => (
    <RequireAuth>
      <EstablishmentLayout />
    </RequireAuth>
  ),
});

const onboardingRoute = createRoute({ getParentRoute: () => estRoute, path: "/configurar", component: OnboardingPage });

const shellRoute = createRoute({
  getParentRoute: () => estRoute,
  id: "shell",
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});

const page = <P extends string>(path: P, component: () => ReactNode) => createRoute({ getParentRoute: () => shellRoute, path, component });

const dashboardRoute = page("/", DashboardPage);
const mapRoute = page("/mapa", MapPage);
const mapEditRoute = createRoute({ getParentRoute: () => shellRoute, path: "/mapa/editar", component: () => <MapEditorPage /> });
const locationsRoute = page("/locais", LocationsPage);
const locationRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/locais/$locId",
  validateSearch: (s: S): { qr?: 1 } => (s.qr ? { qr: 1 } : {}),
  component: LocationPage,
});
const stockRoute = page("/estoque", StockPage);
const itemNewRoute = page("/estoque/novo", ItemFormPage);
const itemRoute = page("/estoque/$itemId", ItemPage);
const itemEditRoute = page("/estoque/$itemId/editar", ItemFormPage);
const lotRoute = page("/lotes/$lotId", LotPage);
const movementsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/movimentacoes",
  validateSearch: (s: S): { local?: string; tipo?: string; pessoa?: string } => ({ local: str(s.local), tipo: str(s.tipo), pessoa: str(s.pessoa) }),
  component: MovementsPage,
});
const scanRoute = page("/escanear", ScanPage);
const countRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/contagem",
  validateSearch: (s: S): { local?: string; area?: string } => ({ local: str(s.local), area: str(s.area) }),
  component: CountPage,
});
const alertsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/alertas",
  validateSearch: (s: S): { aba?: "expired" | "soon" | "low" | "diverge" } => ({
    aba: (["expired", "soon", "low", "diverge"] as const).find((a) => a === s.aba),
  }),
  component: AlertsPage,
});
const qrcodesRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/qrcodes",
  validateSearch: (s: S): { ids?: string; lotes?: string } => ({ ids: str(s.ids), lotes: str(s.lotes) }),
  component: QrCodesPage,
});
const settingsRoute = page("/ajustes", SettingsPage);

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  signupRoute,
  forgotRoute,
  resetRoute,
  inviteRoute,
  qrRoute,
  establishmentsRoute,
  ownerRoute,
  estRoute.addChildren([
    onboardingRoute,
    shellRoute.addChildren([
      dashboardRoute,
      mapRoute,
      mapEditRoute,
      locationsRoute,
      locationRoute,
      stockRoute,
      itemNewRoute,
      itemRoute,
      itemEditRoute,
      lotRoute,
      movementsRoute,
      scanRoute,
      countRoute,
      alertsRoute,
      qrcodesRoute,
      settingsRoute,
    ]),
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: false,
  scrollRestoration: true,
  defaultNotFoundComponent: NotFound,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
