import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, ChevronRight, KeyRound, LayoutGrid, LogOut, Map as MapIcon, Sparkles, Users } from "lucide-react";
import { Button, Card, Field, Input, PageHeader } from "@/components/ui";
import { useEst } from "@/lib/est-context";
import { keys, useMe } from "@/lib/queries";
import { api, errorMessage } from "@/lib/api";
import { ROLE_LABEL } from "@shared/domain";
import { PlanSection } from "@/features/billing/Billing";
import { AreasEditor, EstablishmentForm, InviteForm, TeamList } from "@/features/setup/sections";

function Section({ icon, title, hint, children, id }: { icon: ReactNode; title: string; hint?: string; children: ReactNode; id?: string }) {
  return (
    <Card id={id} className="scroll-mt-24 p-4 sm:p-6">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-ink text-lime">{icon}</span>
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight">{title}</h2>
          {hint && <p className="text-sm text-muted">{hint}</p>}
        </div>
      </div>
      {children}
    </Card>
  );
}

export function SettingsPage() {
  const { eid, est, can } = useEst();
  return (
    <div>
      <PageHeader
        title="Ajustes"
        subtitle={`${est.name} · você é ${ROLE_LABEL[est.role].toLowerCase()}`}
      />
      <div className="grid *:min-w-0 gap-5 xl:grid-cols-[1fr_1fr]">
        <div className="space-y-5">
          <Section icon={<Building2 className="size-5" />} title="Estabelecimento" hint="Nome, tipo e quando avisar sobre vencimentos.">
            <EstablishmentForm />
          </Section>
          <Section icon={<LayoutGrid className="size-5" />} title="Áreas da cozinha" hint="Agrupam os equipamentos no mapa e na contagem.">
            <AreasEditor />
          </Section>
          {can("map.manage") && (
            <Card className="p-2">
              <SettingsLink to="/e/$eid/mapa/editar" eid={eid} icon={<MapIcon className="size-5" />} title="Editar o mapa" hint="Adicionar, mover e renomear equipamentos" />
              {est.onboardingStep < 7 && (
                <SettingsLink to="/e/$eid/configurar" eid={eid} icon={<Sparkles className="size-5" />} title="Continuar a configuração guiada" hint={`Passo ${est.onboardingStep} de 6`} />
              )}
            </Card>
          )}
        </div>
        <div className="space-y-5">
          <Section icon={<Users className="size-5" />} title="Equipe" hint="Quem acessa este estabelecimento e o que cada pessoa pode fazer.">
            <TeamList />
            {can("members.manage") && (
              <div className="mt-5 border-t border-line pt-5">
                <div className="mb-3 font-semibold">Convidar pessoa</div>
                <InviteForm />
              </div>
            )}
          </Section>
          {est.billing?.ownerIsYou && <PlanSection />}
          <AccountSection />
        </div>
      </div>
    </div>
  );
}

function SettingsLink({ to, eid, icon, title, hint }: { to: "/e/$eid/mapa/editar" | "/e/$eid/configurar"; eid: string; icon: ReactNode; title: string; hint: string }) {
  return (
    <Link to={to} params={{ eid }} className="flex items-center gap-3 rounded-xl p-3 transition hover:bg-paper-2">
      <span className="flex size-10 items-center justify-center rounded-xl bg-paper-2 text-ink">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-[13px] text-muted">{hint}</span>
      </span>
      <ChevronRight className="size-5 text-faint" />
    </Link>
  );
}

function AccountSection() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(me.data?.user?.name ?? "");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch("/auth/me", { name, ...(next ? { currentPassword: current, newPassword: next } : {}) });
      await qc.invalidateQueries({ queryKey: keys.me });
      setCurrent("");
      setNext("");
      toast.success(next ? "Senha alterada." : "Dados salvos.");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    await api.post("/auth/logout");
    qc.clear();
    navigate({ to: "/entrar" });
  };

  return (
    <Section icon={<KeyRound className="size-5" />} title="Sua conta" hint={me.data?.user?.email}>
      <form onSubmit={save} className="space-y-4">
        <Field label="Seu nome">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Senha atual" optional>
            {(id) => <Input id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}
          </Field>
          <Field label="Nova senha" optional hint="Mínimo de 8 caracteres.">
            {(id) => <Input id={id} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} />}
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="dark" loading={busy}>
            Salvar
          </Button>
          <Button type="button" variant="outline" onClick={logout} icon={<LogOut className="size-4" />}>
            Sair da conta
          </Button>
        </div>
      </form>
    </Section>
  );
}
