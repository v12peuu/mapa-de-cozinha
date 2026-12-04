import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Check, Minus, Plus, X } from "lucide-react";
import { Button, Card, Chip, Input, Select } from "@/components/ui";
import { EquipmentBadge, Logo } from "@/components/brand";
import { useEst } from "@/lib/est-context";
import { keys, useAreas, useItems, useLocations } from "@/lib/queries";
import { api, errorMessage } from "@/lib/api";
import {
  CATEGORY_SUGGESTIONS,
  EQUIPMENT,
  EQUIPMENT_TYPES,
  INGREDIENT_SUGGESTIONS,
  UNIT_LABEL,
  UNITS,
  type EquipmentType,
  type Unit,
} from "@shared/domain";
import { AreasEditor, EstablishmentForm, InviteForm, TeamList } from "@/features/setup/sections";
import { MapEditorPage } from "./map";
import { cn } from "@/lib/utils";

const STEPS = [
  { title: "Estabelecimento", lead: "Confira os dados da sua cozinha.", hint: "Você pode mudar tudo depois em Ajustes." },
  { title: "Ambientes", lead: "Quais áreas existem na sua cozinha?", hint: "Áreas agrupam os equipamentos no mapa e facilitam a contagem por setor." },
  { title: "Equipamentos", lead: "Onde as coisas ficam guardadas?", hint: "Nenhum é obrigatório. Marque só o que existe de verdade, inclusive locais personalizados." },
  { title: "Mapa", lead: "Arrume o mapa como a cozinha é.", hint: "Arraste os equipamentos, gire e ajuste o tamanho. Fica salvo na hora." },
  { title: "Ingredientes", lead: "Cadastre os primeiros ingredientes.", hint: "Comece pelos que mais giram. Dá para criar outros na hora de registrar uma entrada." },
  { title: "Equipe", lead: "Convide quem trabalha com você.", hint: "Funcionários registram entradas, retiradas e contagens. Gerentes também aprovam ajustes." },
] as const;

export function OnboardingPage() {
  const { eid, est, can } = useEst();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [step, setStep] = useState(() => Math.min(Math.max(est.onboardingStep, 1), 6));
  const [busy, setBusy] = useState(false);
  // Cada passo pode registrar o que precisa salvar antes de avançar.
  const beforeNext = useRef<null | (() => Promise<boolean>)>(null);
  const register: Register = (fn) => {
    beforeNext.current = fn;
  };

  if (!can("settings.manage")) {
    return (
      <Shell step={1} onExit={() => navigate({ to: "/e/$eid", params: { eid } })}>
        <Card className="p-6">
          <div className="font-display text-xl font-semibold">A configuração é feita por um administrador</div>
          <p className="mt-1 text-muted">Peça para o administrador terminar a configuração de {est.name}.</p>
          <Link to="/e/$eid" params={{ eid }} className="mt-4 inline-block">
            <Button>Ir para o painel</Button>
          </Link>
        </Card>
      </Shell>
    );
  }

  const go = async (to: number) => {
    setBusy(true);
    try {
      if (to > step && beforeNext.current && !(await beforeNext.current())) return;
      const reached = Math.max(est.onboardingStep, to);
      if (to > 6) {
        await api.patch(`/e/${eid}`, { onboardingStep: 7 });
        await qc.invalidateQueries({ queryKey: keys.est(eid) });
        await qc.invalidateQueries({ queryKey: keys.me });
        toast.success("Cozinha configurada! Bom trabalho.");
        navigate({ to: "/e/$eid", params: { eid } });
        return;
      }
      if (reached !== est.onboardingStep) {
        await api.patch(`/e/${eid}`, { onboardingStep: reached });
        qc.invalidateQueries({ queryKey: keys.est(eid) });
      }
      beforeNext.current = null;
      setStep(to);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const meta = STEPS[step - 1]!;

  return (
    <Shell step={step} onExit={() => navigate({ to: "/e/$eid", params: { eid } })} wide={step === 4}>
      <div key={step} className="animate-rise">
        <div className="mb-1 text-sm font-semibold text-lime-deep">
          Passo {step} de 6 · {meta.title}
        </div>
        <h1 className="font-display text-[30px] leading-[1.05] font-bold tracking-[-0.03em] sm:text-[38px]">{meta.lead}</h1>
        <p className="mt-2 max-w-2xl text-[15px] text-muted">{meta.hint}</p>
        <div className="mt-6">
          {step === 1 && <EstablishmentForm submitLabel="Salvar e continuar" onSaved={() => go(2)} />}
          {step === 2 && (
            <Card className="p-4 sm:p-5">
              <AreasEditor compact />
            </Card>
          )}
          {step === 3 && <EquipmentStep register={register} />}
          {step === 4 && <MapEditorPage embedded />}
          {step === 5 && <IngredientsStep register={register} />}
          {step === 6 && (
            <div className="grid *:min-w-0 gap-5 lg:grid-cols-2">
              <Card className="p-4 sm:p-5">
                <InviteForm />
              </Card>
              <Card className="p-4 sm:p-5">
                <div className="mb-2 font-semibold">Equipe atual</div>
                <TeamList />
              </Card>
            </div>
          )}
        </div>
      </div>

      {step !== 1 && (
        <div className="sticky bottom-0 z-20 -mx-4 mt-8 border-t border-line bg-paper/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 safe-bottom">
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => go(step - 1)} icon={<ArrowLeft className="size-4" />} disabled={busy}>
              Voltar
            </Button>
            <div className="flex-1" />
            {step < 6 && (
              <button className="px-3 text-sm font-semibold text-muted hover:text-ink" onClick={() => go(step + 1)} disabled={busy}>
                Pular
              </button>
            )}
            <Button size="lg" onClick={() => go(step + 1)} loading={busy} icon={step === 6 ? <Check className="size-5" /> : undefined}>
              {step === 6 ? "Concluir e abrir o painel" : "Continuar"}
              {step < 6 && <ArrowRight className="size-5" />}
            </Button>
          </div>
        </div>
      )}
    </Shell>
  );
}

function Shell({ step, children, onExit, wide }: { step: number; children: ReactNode; onExit: () => void; wide?: boolean }) {
  return (
    <div className="min-h-dvh bg-paper">
      <header className="blueprint bg-ink text-paper">
        <div className={cn("mx-auto flex items-center gap-4 px-4 py-4 sm:px-6", wide ? "max-w-[1280px]" : "max-w-4xl")}>
          <Logo />
          <div className="ml-auto flex items-center gap-1.5" aria-label={`Passo ${step} de 6`}>
            {STEPS.map((s, i) => (
              <span
                key={s.title}
                title={s.title}
                className={cn(
                  "h-1.5 rounded-full transition-all duration-300",
                  i + 1 < step ? "w-5 bg-lime" : i + 1 === step ? "w-9 bg-lime" : "w-5 bg-ink-4",
                )}
              />
            ))}
          </div>
          <button onClick={onExit} className="rounded-xl p-2 text-smoke hover:bg-ink-3 hover:text-paper" aria-label="Sair da configuração" title="Terminar depois">
            <X className="size-5" />
          </button>
        </div>
      </header>
      <main className={cn("mx-auto px-4 pt-6 sm:px-6 sm:pt-10", wide ? "max-w-[1280px]" : "max-w-4xl")}>{children}</main>
    </div>
  );
}

// ------------------------------------------------------------------ passo 3: equipamentos

type Register = (fn: () => Promise<boolean>) => void;

function EquipmentStep({ register }: { register: Register }) {
  const { eid } = useEst();
  const qc = useQueryClient();
  const locations = useLocations(eid);
  const areas = useAreas(eid);
  const [counts, setCounts] = useState<Partial<Record<EquipmentType, number>>>({});
  const [areaFor, setAreaFor] = useState<Partial<Record<EquipmentType, string>>>({});
  const [customNames, setCustomNames] = useState<string[]>([]);
  const [customDraft, setCustomDraft] = useState("");

  const existing = useMemo(() => {
    const m: Partial<Record<EquipmentType, number>> = {};
    for (const l of locations.data ?? []) if (!l.parentId && l.type !== "compartment") m[l.type as EquipmentType] = (m[l.type as EquipmentType] ?? 0) + 1;
    return m;
  }, [locations.data]);

  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0) + customNames.length;

  register(async () => {
    if (!total) return true;
    const jobs: Array<{ type: EquipmentType; name: string; areaId: string | null }> = [];
    for (const t of EQUIPMENT_TYPES) {
      if (t === "custom") continue;
      const n = counts[t] ?? 0;
      const base = existing[t] ?? 0;
      for (let i = 0; i < n; i++) {
        const idx = base + i + 1;
        const name = base + n > 1 ? `${EQUIPMENT[t].label} ${idx}` : EQUIPMENT[t].label;
        jobs.push({ type: t, name, areaId: areaFor[t] || null });
      }
    }
    for (const name of customNames) jobs.push({ type: "custom", name, areaId: areaFor.custom || null });
    try {
      // Em sequência: o servidor encontra um espaço livre para cada um no mapa.
      for (const j of jobs) await api.post(`/e/${eid}/locations`, j);
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
      toast.success(`${jobs.length} ${jobs.length === 1 ? "local criado" : "locais criados"} no mapa`);
      setCounts({});
      setCustomNames([]);
      return true;
    } catch (err) {
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
      toast.error(errorMessage(err));
      return false;
    }
  });

  const setCount = (t: EquipmentType, d: number) => setCounts((c) => ({ ...c, [t]: Math.max(0, Math.min(12, (c[t] ?? 0) + d)) }));

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {EQUIPMENT_TYPES.filter((t) => t !== "custom").map((t) => {
          const n = counts[t] ?? 0;
          return (
            <div key={t} className={cn("rounded-2xl border bg-card p-3 transition", n ? "border-ink shadow-card" : "border-line")}>
              <div className="flex items-center gap-3">
                <EquipmentBadge type={t} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{EQUIPMENT[t].label}</div>
                  <div className="truncate text-[12px] text-muted">
                    {existing[t] ? `${existing[t]} já no mapa · ` : ""}
                    {EQUIPMENT[t].temperature ?? EQUIPMENT[t].hint}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Menos ${EQUIPMENT[t].label}`}
                    onClick={() => setCount(t, -1)}
                    disabled={!n}
                    className="flex size-10 items-center justify-center rounded-xl bg-paper-2 transition active:scale-90 disabled:opacity-40"
                  >
                    <Minus className="size-4" />
                  </button>
                  <span className="w-7 text-center font-display text-xl font-bold tabular">{n}</span>
                  <button
                    type="button"
                    aria-label={`Mais ${EQUIPMENT[t].label}`}
                    onClick={() => setCount(t, 1)}
                    className="flex size-10 items-center justify-center rounded-xl bg-ink text-lime transition active:scale-90"
                  >
                    <Plus className="size-4" />
                  </button>
                </div>
              </div>
              {n > 0 && (areas.data?.length ?? 0) > 0 && (
                <Select
                  value={areaFor[t] ?? ""}
                  onChange={(e) => setAreaFor((a) => ({ ...a, [t]: e.target.value }))}
                  className="mt-3 h-10 text-sm"
                  aria-label={`Área de ${EQUIPMENT[t].label}`}
                >
                  <option value="">Sem área</option>
                  {areas.data!.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          );
        })}
      </div>

      <div className={cn("rounded-2xl border bg-card p-3", customNames.length ? "border-ink" : "border-line")}>
        <div className="flex items-center gap-3">
          <EquipmentBadge type="custom" />
          <div>
            <div className="font-semibold">Locais personalizados</div>
            <div className="text-[12px] text-muted">Carrinho, armário do bar, depósito externo… dê o nome que a equipe usa.</div>
          </div>
        </div>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = customDraft.trim();
            if (n) setCustomNames((l) => [...l, n]);
            setCustomDraft("");
          }}
        >
          <Input value={customDraft} onChange={(e) => setCustomDraft(e.target.value)} placeholder="Nome do local" className="h-11" aria-label="Nome do local personalizado" />
          <Button type="submit" variant="outline" disabled={!customDraft.trim()} icon={<Plus className="size-4" />}>
            Incluir
          </Button>
        </form>
        {customNames.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {customNames.map((n, i) => (
              <Chip key={`${n}-${i}`} active onClick={() => setCustomNames((l) => l.filter((_, j) => j !== i))}>
                {n} <X className="size-3.5" />
              </Chip>
            ))}
          </div>
        )}
      </div>

      <p className="text-sm text-muted">
        {total ? (
          <>
            <b className="text-ink">{total}</b> {total === 1 ? "local será criado" : "locais serão criados"} ao continuar. Cada um ganha um QR Code próprio.
          </>
        ) : (
          "Ao continuar sem marcar nada, você monta o mapa do zero no próximo passo."
        )}
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ passo 5: ingredientes

function IngredientsStep({ register }: { register: Register }) {
  const { eid } = useEst();
  const qc = useQueryClient();
  const items = useItems(eid);
  const [picked, setPicked] = useState<Array<{ name: string; category: string; unit: Unit }>>([]);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>(CATEGORY_SUGGESTIONS[0]!);
  const [unit, setUnit] = useState<Unit>("kg");
  const existing = new Set((items.data ?? []).map((i) => i.name.toLowerCase()));
  const isPicked = (n: string) => picked.some((p) => p.name.toLowerCase() === n.toLowerCase());

  register(async () => {
    if (!picked.length) return true;
    let created = 0;
    try {
      for (const p of picked) {
        if (existing.has(p.name.toLowerCase())) continue;
        await api.post(`/e/${eid}/items`, { name: p.name, category: p.category, baseUnit: p.unit });
        created++;
      }
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
      if (created) toast.success(`${created} ${created === 1 ? "ingrediente cadastrado" : "ingredientes cadastrados"}`);
      setPicked([]);
      return true;
    } catch (err) {
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
      toast.error(errorMessage(err));
      return false;
    }
  });

  const toggle = (s: { name: string; category: string; unit: Unit }) =>
    setPicked((l) => (isPicked(s.name) ? l.filter((p) => p.name.toLowerCase() !== s.name.toLowerCase()) : [...l, s]));

  return (
    <div className="grid *:min-w-0 gap-5 lg:grid-cols-[1.3fr_1fr]">
      <Card className="p-4 sm:p-5">
        <div className="mb-3 font-semibold">Toque para incluir</div>
        <div className="flex flex-wrap gap-2">
          {INGREDIENT_SUGGESTIONS.map((s) => {
            const already = existing.has(s.name.toLowerCase());
            return (
              <Chip key={s.name} active={already || isPicked(s.name)} tone="lime" disabled={already} onClick={() => toggle(s)}>
                {already || isPicked(s.name) ? <Check className="size-3.5" /> : <Plus className="size-3.5" />}
                {s.name}
                <span className="text-[12px] font-normal opacity-60">{UNIT_LABEL[s.unit].short}</span>
              </Chip>
            );
          })}
        </div>
      </Card>
      <Card className="p-4 sm:p-5">
        <div className="mb-3 font-semibold">Outro ingrediente</div>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim();
            if (!n || isPicked(n) || existing.has(n.toLowerCase())) return;
            setPicked((l) => [...l, { name: n, category, unit }]);
            setName("");
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Molho de tomate da casa" aria-label="Nome do ingrediente" />
          <div className="grid grid-cols-[1fr_120px] gap-2">
            <Select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoria">
              {CATEGORY_SUGGESTIONS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
            <Select value={unit} onChange={(e) => setUnit(e.target.value as Unit)} aria-label="Unidade">
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {UNIT_LABEL[u].short}
                </option>
              ))}
            </Select>
          </div>
          <Button type="submit" variant="outline" block disabled={!name.trim()} icon={<Plus className="size-4" />}>
            Incluir na lista
          </Button>
        </form>
        <div className="mt-5 border-t border-line pt-4 text-sm text-muted">
          {picked.length ? (
            <>
              <b className="text-ink">{picked.length}</b> {picked.length === 1 ? "novo ingrediente" : "novos ingredientes"} ao continuar
              {existing.size ? ` · ${existing.size} já cadastrados` : ""}.
            </>
          ) : existing.size ? (
            `${existing.size} ingredientes já cadastrados.`
          ) : (
            "Nenhum ingrediente selecionado ainda."
          )}
        </div>
      </Card>
    </div>
  );
}
