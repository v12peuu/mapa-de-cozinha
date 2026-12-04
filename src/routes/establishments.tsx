import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Building2, Loader2, LogOut, Plus, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/brand";
import { Button, Card, Chip, EmptyState, Field, Input } from "@/components/ui";
import { api, ApiError, errorMessage } from "@/lib/api";
import { keys, useMe } from "@/lib/queries";
import { ESTABLISHMENT_KINDS, ROLE_LABEL } from "@shared/domain";
import { AuthLayout } from "./auth";

export function EstablishmentsPage() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const list = me.data?.establishments ?? [];

  if (me.isLoading) return <FullScreenLoading />;

  const logout = async () => {
    await api.post("/auth/logout");
    qc.clear();
    navigate({ to: "/entrar" });
  };

  return (
    <div className="min-h-dvh bg-paper">
      <header className="blueprint bg-ink px-5 py-5 text-paper sm:px-10">
        <div className="mx-auto flex max-w-3xl items-center justify-between">
          <Logo />
          <div className="flex items-center gap-1">
          {me.data?.user?.isOwner && (
            <Link to="/dono" className="flex items-center gap-2 rounded-xl bg-lime px-3 py-2 text-sm font-semibold text-ink hover:bg-lime-2">
              <ShieldCheck className="size-4" /> Painel do dono
            </Link>
          )}
          <button onClick={logout} className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-smoke hover:bg-ink-3 hover:text-paper">
            <LogOut className="size-4" /> Sair
          </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-8 sm:px-10">
        <h1 className="font-display text-[32px] leading-tight font-bold tracking-[-0.03em] animate-rise">
          {list.length ? `Olá, ${me.data?.user?.name?.split(" ")[0]}` : "Vamos montar sua cozinha"}
        </h1>
        <p className="mt-1 text-[15px] text-muted">
          {list.length ? "Escolha o estabelecimento em que você vai trabalhar agora." : "Comece cadastrando o seu estabelecimento."}
        </p>

        <div className="mt-6 grid gap-3">
          {list.map((e, i) => (
            <Link
              key={e.id}
              to={e.onboardingStep < 7 && e.role === "admin" ? "/e/$eid/configurar" : "/e/$eid"}
              params={{ eid: e.id }}
              style={{ animationDelay: `${i * 40}ms` }}
              className="group flex items-center gap-4 rounded-3xl border border-line bg-card p-4 shadow-card transition animate-rise hover:-translate-y-0.5 hover:shadow-float"
            >
              <span className="flex size-14 items-center justify-center rounded-2xl bg-ink text-lime">
                <Building2 className="size-7" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-xl font-semibold">{e.name}</div>
                <div className="text-sm text-muted">
                  {[e.kind, e.city].filter(Boolean).join(" · ")} · {ROLE_LABEL[e.role]}
                  {e.onboardingStep < 7 && <span className="ml-2 rounded-full bg-soon-soft px-2 py-0.5 text-xs font-bold text-soon-ink">configuração pendente</span>}
                </div>
              </div>
              <ArrowRight className="size-5 text-muted transition group-hover:translate-x-1 group-hover:text-ink" />
            </Link>
          ))}
        </div>

        {creating || !list.length ? (
          <Card className="mt-6 p-5 animate-rise">
            <NewEstablishmentForm onCancel={list.length ? () => setCreating(false) : undefined} />
          </Card>
        ) : (
          <Button variant="outline" className="mt-4" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
            Novo estabelecimento
          </Button>
        )}
      </main>
    </div>
  );
}

function NewEstablishmentForm({ onCancel }: { onCancel?: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [kind, setKind] = useState("Restaurante");
  const [city, setCity] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ id: string }>("/establishments", { name, kind, city: city || null });
      await qc.invalidateQueries({ queryKey: keys.me });
      navigate({ to: "/e/$eid/configurar", params: { eid: r.id } });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <h2 className="font-display text-xl font-semibold">Cadastrar estabelecimento</h2>
      <Field label="Nome do estabelecimento">
        {(id) => <Input id={id} required minLength={2} placeholder="Ex.: Bistrô Aurora" value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <div>
        <div className="mb-2 text-sm font-semibold">Tipo</div>
        <div className="flex flex-wrap gap-2">
          {ESTABLISHMENT_KINDS.map((k) => (
            <Chip key={k} active={kind === k} onClick={() => setKind(k)}>
              {k}
            </Chip>
          ))}
        </div>
      </div>
      <Field label="Cidade" optional>
        {(id) => <Input id={id} value={city} onChange={(e) => setCity(e.target.value)} />}
      </Field>
      {error && <p className="rounded-xl bg-expired-soft p-3 text-sm font-medium text-expired-ink">{error}</p>}
      <div className="flex gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
        )}
        <Button type="submit" loading={busy} disabled={name.trim().length < 2} icon={<ArrowRight className="size-4" />}>
          Continuar
        </Button>
      </div>
    </form>
  );
}

export function FullScreenLoading({ label = "Carregando…" }: { label?: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-ink text-paper">
      <Loader2 className="size-6 animate-spin text-lime" />
      <span className="text-sm text-smoke">{label}</span>
    </div>
  );
}

/** Destino dos QR Codes impressos: valida o acesso e abre o local ou o lote. */
export function QrResolvePage() {
  const { token } = useParams({ strict: false }) as { token: string };
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .get<{ kind: "location" | "lot"; id: string; establishmentId: string }>(`/qr/${token}`)
      .then((r) => {
        if (r.kind === "location") navigate({ to: "/e/$eid/locais/$locId", params: { eid: r.establishmentId, locId: r.id }, search: { qr: 1 }, replace: true });
        else navigate({ to: "/e/$eid/lotes/$lotId", params: { eid: r.establishmentId, lotId: r.id }, replace: true });
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          navigate({ to: "/entrar", search: { next: `/q/${token}` }, replace: true });
        } else setError(errorMessage(err));
      });
  }, [token, navigate]);
  if (!error) return <FullScreenLoading label="Abrindo o código…" />;
  return (
    <AuthLayout title="Código não disponível" subtitle={error}>
      <EmptyState title="Este QR não pertence a um estabelecimento seu">
        Confira se você entrou com a conta certa. Por segurança, nenhum dado de estoque é mostrado a quem não faz parte da equipe.
      </EmptyState>
      <div className="mt-4 flex gap-2">
        <Link to="/estabelecimentos">
          <Button variant="outline">Meus estabelecimentos</Button>
        </Link>
      </div>
    </AuthLayout>
  );
}
