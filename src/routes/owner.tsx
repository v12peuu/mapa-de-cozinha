import { useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Building2, Gift, LogOut, Mail, MessageCircle, Search, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/brand";
import { Button, Card, Chip, ConfirmDialog, EmptyState, ErrorState, Field, Input, Skeleton } from "@/components/ui";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useMe } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { FullScreenLoading } from "./establishments";

interface OwnerClient {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  lastSeenAt: string | null;
  status: "trialing" | "active" | "past_due" | "canceled" | "courtesy" | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  billingCycle: "monthly" | "yearly" | null;
  extraEstablishments: number;
  subscribedAt: string | null;
  billingName: string | null;
  billingEmail: string | null;
  billingPhone: string | null;
  courtesyNote: string | null;
  courtesyAt: string | null;
  isSystemOwner: boolean;
  establishments: { id: string; name: string; city: string | null; members: number }[];
  memberOf: string[];
}

type Situation = "trial" | "trial_over" | "active" | "past_due" | "canceled" | "courtesy" | "team" | "none";

const SITUATION: Record<Situation, { label: string; tone: string }> = {
  active: { label: "Ativa", tone: "bg-ok-soft text-ok-ink" },
  trial: { label: "Teste grátis", tone: "bg-soon-soft text-soon-ink" },
  trial_over: { label: "Teste acabou", tone: "bg-paper-2 text-muted" },
  past_due: { label: "Atrasada", tone: "bg-expired-soft text-expired-ink" },
  canceled: { label: "Cancelada", tone: "bg-paper-2 text-ink" },
  courtesy: { label: "Cortesia", tone: "bg-lime text-ink" },
  team: { label: "Equipe de cliente", tone: "bg-low-soft text-low-ink" },
  none: { label: "Sem estabelecimento", tone: "bg-paper-2 text-muted" },
};
const ORDER: Situation[] = ["active", "trial", "past_due", "trial_over", "canceled", "courtesy", "none", "team"];

function situation(c: OwnerClient): Situation {
  switch (c.status) {
    case "active":
      return "active";
    case "past_due":
      return "past_due";
    case "canceled":
      return "canceled";
    case "courtesy":
      return "courtesy";
    case "trialing":
      return c.trialEndsAt && new Date(c.trialEndsAt).getTime() < Date.now() ? "trial_over" : "trial";
    default:
      return c.memberOf.length ? "team" : "none";
  }
}

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }) : "—");

/** 5534999999999 → +55 (34) 99999-9999 */
function phoneLabel(raw: string) {
  const d = raw.replace(/\D/g, "");
  const m = d.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `+55 (${m[1]}) ${m[2]}-${m[3]}` : raw;
}
const whatsapp = (raw: string) => {
  const d = raw.replace(/\D/g, "");
  return `https://wa.me/${d.length <= 11 ? `55${d}` : d}`;
};

export function OwnerPage() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const clients = useQuery({
    queryKey: ["owner", "clients"],
    queryFn: () => api.get<OwnerClient[]>("/owner/clients"),
    enabled: !!me.data?.user?.isOwner,
    retry: false,
  });
  const [filter, setFilter] = useState<Situation | "all">("all");
  const [search, setSearch] = useState("");
  const [courtesy, setCourtesy] = useState<{ client: OwnerClient; on: boolean } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const list = clients.data ?? [];
  const counts = useMemo(() => {
    const c: Record<Situation, number> = { active: 0, trial: 0, trial_over: 0, past_due: 0, canceled: 0, courtesy: 0, team: 0, none: 0 };
    for (const x of list) c[situation(x)] += 1;
    return c;
  }, [list]);
  const shown = useMemo(() => {
    const s = search.trim().toLowerCase();
    return list.filter(
      (c) =>
        (filter === "all" ? situation(c) !== "team" : situation(c) === filter) &&
        (!s ||
          [c.name, c.email, c.billingName, c.billingEmail, c.billingPhone, ...c.establishments.map((e) => e.name)]
            .filter(Boolean)
            .some((v) => v!.toLowerCase().includes(s))),
    );
  }, [list, filter, search]);

  if (me.isLoading) return <FullScreenLoading />;
  // Para quem não é dono do sistema, o painel simplesmente não existe.
  if (!me.data?.user?.isOwner || (clients.error instanceof ApiError && clients.error.status === 404)) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-paper p-6">
        <EmptyState title="Página não encontrada" action={<Link to="/"><Button>Voltar ao início</Button></Link>}>
          O endereço pode estar errado ou você não tem acesso a ele.
        </EmptyState>
      </div>
    );
  }

  const logout = async () => {
    await api.post("/auth/logout");
    qc.clear();
    navigate({ to: "/entrar" });
  };

  const confirm = async () => {
    if (!courtesy) return;
    setBusy(true);
    try {
      await api.post(`/owner/clients/${courtesy.client.id}/courtesy`, { on: courtesy.on, note: note || null });
      await qc.invalidateQueries({ queryKey: ["owner", "clients"] });
      toast.success(courtesy.on ? "Cortesia liberada." : "Cortesia removida.");
      setCourtesy(null);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const mrrAccounts = counts.active + counts.past_due;

  return (
    <div className="min-h-dvh bg-paper">
      <header className="blueprint bg-ink px-5 py-5 text-paper sm:px-10">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Logo />
            <span className="hidden items-center gap-1.5 rounded-full bg-lime px-3 py-1 text-xs font-bold text-ink sm:inline-flex">
              <ShieldCheck className="size-3.5" /> Painel do dono
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Link to="/estabelecimentos" aria-label="Meus estabelecimentos" className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-smoke hover:bg-ink-3 hover:text-paper">
              <ArrowLeft className="size-4" /> <span className="hidden sm:inline">Meus estabelecimentos</span>
            </Link>
            <button onClick={logout} aria-label="Sair" className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-smoke hover:bg-ink-3 hover:text-paper">
              <LogOut className="size-4" /> <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-8 sm:px-10">
        <h1 className="font-display text-[32px] leading-tight font-bold tracking-[-0.03em] animate-rise">Clientes do Estocaí</h1>
        <p className="mt-1 text-[15px] text-muted">Todas as contas, a situação da assinatura e o contato de quem assinou. Só você vê esta página.</p>

        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Clientes" value={list.length - counts.team} />
          <Stat label="Pagando" value={mrrAccounts} hint={counts.past_due ? `${counts.past_due} atrasada(s)` : undefined} />
          <Stat label="Em teste" value={counts.trial} />
          <Stat label="Cortesia" value={counts.courtesy} />
        </div>

        <div className="mt-6 flex flex-col gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4.5 -translate-y-1/2 text-muted" />
            <Input
              className="pl-10"
              placeholder="Buscar por nome, e-mail, telefone ou estabelecimento"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Buscar cliente"
            />
          </div>
          <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
            <Chip active={filter === "all"} onClick={() => setFilter("all")}>
              Todos os clientes · {list.length - counts.team}
            </Chip>
            {ORDER.filter((s) => counts[s] > 0).map((s) => (
              <Chip key={s} active={filter === s} onClick={() => setFilter(s)}>
                {SITUATION[s].label} · {counts[s]}
              </Chip>
            ))}
          </div>
        </div>

        <div className="mt-5 grid gap-3">
          {clients.isLoading ? (
            <>
              <Skeleton className="h-40" />
              <Skeleton className="h-40" />
            </>
          ) : clients.error ? (
            <ErrorState error={clients.error} onRetry={() => clients.refetch()} />
          ) : !shown.length ? (
            <EmptyState title="Nenhum cliente encontrado">Tente outra busca ou outro filtro.</EmptyState>
          ) : (
            shown.map((c) => (
              <ClientCard
                key={c.id}
                c={c}
                onCourtesy={(on) => {
                  setNote(on ? "" : c.courtesyNote ?? "");
                  setCourtesy({ client: c, on });
                }}
              />
            ))
          )}
        </div>
      </main>

      <ConfirmDialog
        open={!!courtesy}
        title={courtesy?.on ? "Liberar cortesia" : "Tirar cortesia"}
        confirmLabel={courtesy?.on ? "Liberar cortesia" : "Tirar cortesia"}
        danger={!courtesy?.on}
        loading={busy}
        onConfirm={confirm}
        onClose={() => setCourtesy(null)}
      >
        {courtesy?.on ? (
          <div className="space-y-4">
            <p>
              <b className="text-ink">{courtesy.client.name}</b> passa a usar o Estocaí de graça, sem prazo e sem bloqueio, até você tirar a cortesia.
            </p>
            <Field label="Motivo" optional>
              {(id) => <Input id={id} maxLength={200} placeholder="Ex.: parceiro, teste estendido, amigo" value={note} onChange={(e) => setNote(e.target.value)} />}
            </Field>
          </div>
        ) : (
          <p>
            A conta de <b className="text-ink">{courtesy?.client.name}</b> volta à situação normal: se paga pela Cakto, continua ativa; se nunca pagou, volta ao teste grátis
            (e, se o teste já acabou, fica só em modo consulta até assinar).
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <Card className="p-4">
      <div className="text-sm text-muted">{label}</div>
      <div className="font-display text-3xl font-semibold tracking-tight">{value}</div>
      {hint && <div className="text-xs font-semibold text-expired-ink">{hint}</div>}
    </Card>
  );
}

function ClientCard({ c, onCourtesy }: { c: OwnerClient; onCourtesy: (on: boolean) => void }) {
  const s = situation(c);
  const meta = SITUATION[s];
  const contactName = c.billingName && c.billingName !== c.name ? c.billingName : null;
  const contactEmail = c.billingEmail && c.billingEmail.toLowerCase() !== c.email.toLowerCase() ? c.billingEmail : null;
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-display text-xl font-semibold">{c.name}</span>
            <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-bold", meta.tone)}>{meta.label}</span>
            {c.isSystemOwner && <span className="rounded-full bg-ink px-2.5 py-0.5 text-xs font-bold text-lime">Você</span>}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 text-ink hover:underline">
              <Mail className="size-4 text-muted" /> {c.email}
            </a>
            {c.billingPhone && (
              <a href={whatsapp(c.billingPhone)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-ink hover:underline">
                <MessageCircle className="size-4 text-ok" /> {phoneLabel(c.billingPhone)}
              </a>
            )}
          </div>
        </div>
        {!c.isSystemOwner && s !== "team" &&
          (s === "courtesy" ? (
            <Button size="sm" variant="outline" onClick={() => onCourtesy(false)}>
              Tirar cortesia
            </Button>
          ) : (
            <Button size="sm" variant="soft" icon={<Gift className="size-4" />} onClick={() => onCourtesy(true)}>
              Liberar cortesia
            </Button>
          ))}
      </div>

      {(contactName || contactEmail) && (
        <div className="mt-3 rounded-xl bg-paper-2 px-3 py-2 text-sm">
          <span className="text-muted">Quem pagou na Cakto: </span>
          {[contactName, contactEmail].filter(Boolean).join(" · ")}
        </div>
      )}
      {s === "courtesy" && c.courtesyNote && (
        <div className="mt-3 text-sm text-muted">
          Cortesia: {c.courtesyNote}
          {c.courtesyAt && ` · desde ${date(c.courtesyAt)}`}
        </div>
      )}

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <Info label="Conta criada" value={date(c.createdAt)} />
        {s === "trial" || s === "trial_over" ? (
          <Info label={s === "trial" ? "Teste acaba" : "Teste acabou"} value={date(c.trialEndsAt)} />
        ) : (
          <Info label="Assinou em" value={date(c.subscribedAt)} />
        )}
        <Info
          label={s === "canceled" ? "Acesso até" : s === "past_due" ? "Venceu em" : "Próxima cobrança"}
          value={c.currentPeriodEnd ? `${date(c.currentPeriodEnd)}${c.billingCycle === "yearly" ? " (anual)" : ""}` : "—"}
        />
        <Info label="Último acesso" value={date(c.lastSeenAt)} />
      </dl>

      <div className="mt-4 flex flex-wrap gap-2">
        {c.establishments.length ? (
          c.establishments.map((e) => (
            <span key={e.id} className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-sm">
              <Building2 className="size-3.5 text-muted" />
              {e.name}
              {e.city && <span className="text-muted">· {e.city}</span>}
              <span className="text-muted">· {e.members} {e.members === 1 ? "pessoa" : "pessoas"}</span>
            </span>
          ))
        ) : c.memberOf.length ? (
          <span className="text-sm text-muted">Trabalha em: {c.memberOf.join(", ")}</span>
        ) : (
          <span className="text-sm text-muted">Ainda não cadastrou estabelecimento.</span>
        )}
        {c.extraEstablishments > 0 && (
          <span className="rounded-full bg-paper-2 px-3 py-1 text-sm">+{c.extraEstablishments} estabelecimento(s) extra pago(s)</span>
        )}
      </div>
    </Card>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
