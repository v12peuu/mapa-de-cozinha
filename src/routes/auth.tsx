import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CalendarClock, Map as MapIcon, QrCode, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/brand";
import { Button, Field, Input } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { keys, useMe } from "@/lib/queries";
import type { Me } from "@/lib/types";
import { ROLE_LABEL, type Role } from "@shared/domain";

function IsoIllustration() {
  // Pequena cozinha isométrica desenhada em SVG (sem imagens externas).
  const tile = (x: number, y: number, fill: string, h = 0, top?: string) => {
    const X = 200 + (x - y) * 34;
    const Y = 120 + (x + y) * 19.6 - h;
    return (
      <g key={`${x}-${y}-${h}`}>
        {h > 0 && (
          <>
            <path d={`M${X - 34} ${Y + 19.6} L${X} ${Y + 39.2} L${X} ${Y + 39.2 + h} L${X - 34} ${Y + 19.6 + h}Z`} fill="#2a2e34" />
            <path d={`M${X + 34} ${Y + 19.6} L${X} ${Y + 39.2} L${X} ${Y + 39.2 + h} L${X + 34} ${Y + 19.6 + h}Z`} fill="#1f2328" />
          </>
        )}
        <path d={`M${X} ${Y} L${X + 34} ${Y + 19.6} L${X} ${Y + 39.2} L${X - 34} ${Y + 19.6}Z`} fill={top ?? fill} />
      </g>
    );
  };
  const floor = [];
  for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) floor.push(tile(x, y, (x + y) % 2 ? "#262a30" : "#2b3037"));
  return (
    <div className="relative w-full max-w-md">
    <svg viewBox="0 0 400 360" className="w-full" aria-hidden>
      {floor}
      {tile(0, 0, "", 70, "#eef1f3")}
      {tile(1, 0, "", 70, "#eef1f3")}
      {tile(3, 0, "", 30, "#e9eef7")}
      {tile(4, 0, "", 30, "#e9eef7")}
      {tile(0, 3, "", 34, "#d6dbe0")}
      {tile(0, 4, "", 34, "#d6dbe0")}
      {tile(3, 3, "", 54, "#c8a774")}
      {tile(2, 2, "", 4, "#c6f432")}
      <g>
        <circle cx="200" cy="96" r="17" fill="#c6f432" />
        <circle cx="200" cy="96" r="7" fill="#141619" />
        <path d="M200 113 L200 140" stroke="#c6f432" strokeWidth="3" />
      </g>
    </svg>
    {/* Etiquetas em HTML: a largura acompanha o texto, sem depender da fonte carregada. */}
    <IllustrationTag className="top-[6%] left-[14%]" color="#e5484d">
      Vence hoje
    </IllustrationTag>
    <IllustrationTag className="top-[14.5%] right-[8%]" color="#3b82f6">
      Abaixo do mínimo
    </IllustrationTag>
    </div>
  );
}

function IllustrationTag({ className, color, children }: { className: string; color: string; children: ReactNode }) {
  return (
    <span
      aria-hidden
      className={`absolute flex items-center gap-1.5 rounded-full border bg-ink py-1 pr-3 pl-2 text-[12px] font-bold whitespace-nowrap text-paper ${className}`}
      style={{ borderColor: color }}
    >
      <span className="size-2.5 rounded-full" style={{ background: color }} />
      {children}
    </span>
  );
}

export function AuthLayout({ children, title, subtitle }: { children: ReactNode; title: string; subtitle?: ReactNode }) {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[1.05fr_1fr]">
      <aside className="blueprint relative hidden flex-col justify-between overflow-hidden bg-ink p-10 text-paper lg:flex">
        <Logo />
        <div className="flex flex-col items-center">
          <IsoIllustration />
        </div>
        <div>
          <h2 className="max-w-md font-display text-4xl leading-[1.05] font-bold tracking-[-0.03em]">
            Cada ingrediente no <span className="text-lime">lugar certo</span>, com validade à vista.
          </h2>
          <ul className="mt-6 grid max-w-lg grid-cols-2 gap-3 text-sm text-smoke">
            <li className="flex items-center gap-2">
              <MapIcon className="size-4 text-lime" /> Mapa 3D da sua cozinha
            </li>
            <li className="flex items-center gap-2">
              <QrCode className="size-4 text-lime" /> QR em cada equipamento
            </li>
            <li className="flex items-center gap-2">
              <CalendarClock className="size-4 text-lime" /> Primeiro que vence, primeiro que sai
            </li>
            <li className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-lime" /> Histórico que não se apaga
            </li>
          </ul>
        </div>
      </aside>
      <main className="flex min-h-dvh flex-col px-5 py-8 sm:px-10">
        <div className="mb-10 lg:hidden">
          <div className="inline-flex rounded-2xl bg-ink px-3 py-2.5">
            <Logo />
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center animate-rise">
          <h1 className="font-display text-[34px] leading-[1.05] font-bold tracking-[-0.03em]">{title}</h1>
          {subtitle && <p className="mt-2 text-[15px] text-muted">{subtitle}</p>}
          <div className="mt-8">{children}</div>
        </div>
      </main>
    </div>
  );
}

/** Só aceita caminhos internos: bloqueia "//site.com" e "/\\site.com", que o navegador trataria como outro domínio. */
export function isSafeNext(next: string | undefined): next is string {
  return !!next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\");
}

function useAfterAuth() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { next?: string };
  return (me: Me) => {
    qc.setQueryData(keys.me, me);
    if (isSafeNext(search.next)) {
      window.location.assign(search.next);
      return;
    }
    if (me.establishments.length === 1) {
      const e = me.establishments[0]!;
      navigate({ to: e.onboardingStep < 7 && e.role === "admin" ? "/e/$eid/configurar" : "/e/$eid", params: { eid: e.id } });
    } else navigate({ to: "/estabelecimentos" });
  };
}

export function LoginPage() {
  const after = useAfterAuth();
  const search = useSearch({ strict: false }) as { next?: string; email?: string };
  const [email, setEmail] = useState(search.email ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      after(await api.post<Me>("/auth/login", { email, password }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout title="Entrar" subtitle="Acesse a cozinha do seu estabelecimento.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="E-mail">
          {(id) => <Input id={id} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label="Senha">
          {(id) => (
            <Input id={id} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          )}
        </Field>
        {error && <p className="rounded-xl bg-expired-soft p-3 text-sm font-medium text-expired-ink">{error}</p>}
        <Button type="submit" size="lg" block loading={busy} icon={<ArrowRight className="size-5" />}>
          Entrar
        </Button>
      </form>
      <div className="mt-6 flex flex-wrap justify-between gap-3 text-sm">
        <Link to="/recuperar-senha" className="font-semibold text-muted hover:text-ink">
          Esqueci minha senha
        </Link>
        <Link to="/criar-conta" search={search.next ? { next: search.next } : {}} className="font-semibold text-lime-deep hover:underline">
          Criar conta
        </Link>
      </div>
      {import.meta.env.DEV && (
        <button
          type="button"
          onClick={() => {
            setEmail("demo@estocai.app");
            setPassword("cozinha123");
          }}
          className="mt-8 w-full rounded-2xl border border-dashed border-line-strong p-3 text-left text-[13px] text-muted hover:border-ink-5"
        >
          <b className="text-ink">Demonstração local:</b> demo@estocai.app · cozinha123 (toque para preencher)
        </button>
      )}
    </AuthLayout>
  );
}

export function SignupPage() {
  const after = useAfterAuth();
  const search = useSearch({ strict: false }) as { next?: string; email?: string };
  const [name, setName] = useState("");
  const [email, setEmail] = useState(search.email ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      after(await api.post<Me>("/auth/signup", { name, email, password }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout title="Criar conta" subtitle="14 dias grátis, sem cartão. Em poucos minutos sua cozinha estará mapeada.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Seu nome">{(id) => <Input id={id} autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="E-mail">
          {(id) => <Input id={id} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label="Senha" hint="Pelo menos 8 caracteres.">
          {(id) => (
            <Input id={id} type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
          )}
        </Field>
        {error && <p className="rounded-xl bg-expired-soft p-3 text-sm font-medium text-expired-ink">{error}</p>}
        <Button type="submit" size="lg" block loading={busy} icon={<ArrowRight className="size-5" />}>
          Criar conta
        </Button>
      </form>
      <p className="mt-6 text-sm text-muted">
        Já tem conta?{" "}
        <Link to="/entrar" search={search.next ? { next: search.next } : {}} className="font-semibold text-lime-deep hover:underline">
          Entrar
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ForgotPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<{ devLink?: string; mailer: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setSent(await api.post<{ devLink?: string; mailer: boolean }>("/auth/forgot", { email }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout title="Recuperar acesso" subtitle="Enviaremos um link para você criar uma nova senha.">
      {sent ? (
        <div className="space-y-4">
          <div className="rounded-2xl bg-ok-soft p-4 text-[15px] text-ok-ink">
            Se existir uma conta com <b>{email}</b>, o link de redefinição chega em instantes. Ele vale por 1 hora.
          </div>
          {sent.devLink && (
            <a href={sent.devLink} className="block rounded-2xl border border-dashed border-line-strong p-4 text-sm break-all text-muted">
              <b className="text-ink">Ambiente de desenvolvimento sem e-mail configurado:</b> abrir o link de redefinição
            </a>
          )}
          <Link to="/entrar" className="inline-block text-sm font-semibold text-lime-deep">
            Voltar para entrar
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="E-mail da conta">
            {(id) => <Input id={id} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
          {error && <p className="rounded-xl bg-expired-soft p-3 text-sm font-medium text-expired-ink">{error}</p>}
          <Button type="submit" size="lg" block loading={busy}>
            Enviar link
          </Button>
          <Link to="/entrar" className="block text-center text-sm font-semibold text-muted">
            Voltar
          </Link>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPage() {
  const { token } = useParams({ strict: false }) as { token: string };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/auth/reset", { token, password });
      await qc.invalidateQueries({ queryKey: keys.me });
      navigate({ to: "/estabelecimentos" });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout title="Nova senha" subtitle="Escolha uma senha com pelo menos 8 caracteres.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nova senha">
          {(id) => <Input id={id} type="password" minLength={8} required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        {error && <p className="rounded-xl bg-expired-soft p-3 text-sm font-medium text-expired-ink">{error}</p>}
        <Button type="submit" size="lg" block loading={busy}>
          Salvar e entrar
        </Button>
      </form>
    </AuthLayout>
  );
}

export function InvitePage() {
  const { token } = useParams({ strict: false }) as { token: string };
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const inv = useQuery({
    queryKey: ["invite", token],
    queryFn: () =>
      api.get<{ email: string; role: Role; establishmentName: string; invitedBy: string; expired: boolean; accepted: boolean }>(
        `/invitations/${token}`,
      ),
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ establishmentId: string }>(`/invitations/${token}/accept`);
      await qc.invalidateQueries({ queryKey: keys.me });
      navigate({ to: "/e/$eid", params: { eid: r.establishmentId } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const next = `/convite/${token}`;
  if (inv.isLoading || me.isLoading) return <AuthLayout title="Convite">Carregando…</AuthLayout>;
  if (inv.error || !inv.data)
    return (
      <AuthLayout title="Convite indisponível" subtitle={errorMessage(inv.error)}>
        <Link to="/entrar" className="font-semibold text-lime-deep">
          Ir para entrar
        </Link>
      </AuthLayout>
    );
  const d = inv.data;
  return (
    <AuthLayout
      title={`Entrar na equipe de ${d.establishmentName}`}
      subtitle={
        <>
          {d.invitedBy} convidou <b>{d.email}</b> como <b>{ROLE_LABEL[d.role]}</b>.
        </>
      }
    >
      {d.accepted ? (
        <p className="rounded-2xl bg-paper-2 p-4">Este convite já foi usado.</p>
      ) : d.expired ? (
        <p className="rounded-2xl bg-soon-soft p-4 text-soon-ink">Este convite expirou. Peça um novo ao administrador.</p>
      ) : me.data?.user ? (
        <div className="space-y-3">
          <p className="text-[15px] text-muted">
            Você está conectado como <b className="text-ink">{me.data.user.email}</b>.
          </p>
          {error && <p className="rounded-xl bg-expired-soft p-3 text-sm font-medium text-expired-ink">{error}</p>}
          <Button size="lg" block onClick={accept} loading={busy}>
            Aceitar convite
          </Button>
        </div>
      ) : (
        <div className="grid gap-2">
          <Link to="/criar-conta" search={{ next, email: d.email }}>
            <Button size="lg" block>
              Criar conta com {d.email}
            </Button>
          </Link>
          <Link to="/entrar" search={{ next, email: d.email }}>
            <Button size="lg" variant="outline" block>
              Já tenho conta
            </Button>
          </Link>
        </div>
      )}
    </AuthLayout>
  );
}
