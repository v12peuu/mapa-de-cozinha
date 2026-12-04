import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Copy, Link2, Mail, Pencil, Plus, Trash2, UserMinus, UserPlus, X } from "lucide-react";
import { Button, Chip, ConfirmDialog, Field, Input, Select } from "@/components/ui";
import { useEst } from "@/lib/est-context";
import { keys, useAreas, useMe, useMembers } from "@/lib/queries";
import { api, errorMessage } from "@/lib/api";
import { relative } from "@/lib/format";
import { AREA_COLORS, AREA_SUGGESTIONS, ESTABLISHMENT_KINDS, ROLE_HINT, ROLE_LABEL, ROLES, type Role } from "@shared/domain";
import type { Area, Invitation } from "@/lib/types";
import { cn } from "@/lib/utils";

// ------------------------------------------------------------------ estabelecimento

export function EstablishmentForm({ onSaved, submitLabel = "Salvar" }: { onSaved?: () => void; submitLabel?: string }) {
  const { eid, est, can } = useEst();
  const qc = useQueryClient();
  const [name, setName] = useState(est.name);
  const [kind, setKind] = useState(est.kind);
  const [city, setCity] = useState(est.city ?? "");
  const [days, setDays] = useState(String(est.expiryWarningDays));
  const [busy, setBusy] = useState(false);
  const editable = can("settings.manage");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch(`/e/${eid}`, {
        name,
        kind,
        city: city.trim() || null,
        expiryWarningDays: Math.max(0, Math.min(60, Number(days) || 0)),
      });
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
      await qc.invalidateQueries({ queryKey: keys.me });
      toast.success("Dados do estabelecimento salvos.");
      onSaved?.();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Nome do estabelecimento">
        {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required disabled={!editable} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Tipo">
          {(id) => (
            <Select id={id} value={kind} onChange={(e) => setKind(e.target.value)} disabled={!editable}>
              {[...new Set([...ESTABLISHMENT_KINDS, kind])].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Cidade" optional>
          {(id) => <Input id={id} value={city} onChange={(e) => setCity(e.target.value)} disabled={!editable} />}
        </Field>
      </div>
      <Field label="Avisar vencimento com quantos dias de antecedência?" hint="Lotes que vencem dentro desse prazo aparecem em amarelo.">
        {(id) => (
          <div className="flex flex-wrap items-center gap-2">
            {[1, 2, 3, 5, 7].map((d) => (
              <Chip key={d} active={Number(days) === d} onClick={() => setDays(String(d))} disabled={!editable}>
                {d} {d === 1 ? "dia" : "dias"}
              </Chip>
            ))}
            <Input
              id={id}
              inputMode="numeric"
              value={days}
              onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))}
              className="w-20 text-center"
              aria-label="Dias de antecedência"
              disabled={!editable}
            />
          </div>
        )}
      </Field>
      {editable && (
        <Button type="submit" variant="dark" loading={busy}>
          {submitLabel}
        </Button>
      )}
    </form>
  );
}

// ------------------------------------------------------------------ áreas

export function AreasEditor({ compact }: { compact?: boolean }) {
  const { eid, can } = useEst();
  const qc = useQueryClient();
  const areas = useAreas(eid);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Area | null>(null);
  const list = areas.data ?? [];
  const editable = can("map.manage");
  const refresh = () => qc.invalidateQueries({ queryKey: keys.est(eid) });

  const add = async (value: string) => {
    const n = value.trim();
    if (!n) return;
    if (list.some((a) => a.name.toLowerCase() === n.toLowerCase())) {
      toast.message(`"${n}" já existe.`);
      return;
    }
    setBusy(n);
    try {
      await api.post(`/e/${eid}/areas`, { name: n, color: AREA_COLORS[list.length % AREA_COLORS.length] });
      setName("");
      await refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy(removing.id);
    try {
      await api.del(`/e/${eid}/areas/${removing.id}`);
      await refresh();
      setRemoving(null);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const suggestions = AREA_SUGGESTIONS.filter((s) => !list.some((a) => a.name.toLowerCase() === s.toLowerCase()));

  return (
    <div className="space-y-4">
      {list.length > 0 && (
        <ul className="space-y-2">
          {list.map((a) =>
            editing === a.id ? (
              <AreaEdit key={a.id} area={a} onDone={() => setEditing(null)} />
            ) : (
              <li key={a.id} className="flex items-center gap-3 rounded-2xl border border-line bg-card p-3 animate-rise">
                <span className="size-5 shrink-0 rounded-md" style={{ background: a.color }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{a.name}</span>
                  <span className="block text-[13px] text-muted">
                    {a.equipmentCount ? `${a.equipmentCount} ${a.equipmentCount === 1 ? "equipamento" : "equipamentos"}` : "sem equipamentos ainda"}
                  </span>
                </span>
                {editable && (
                  <>
                    <button className="rounded-lg p-2 text-muted hover:bg-paper-2 hover:text-ink" aria-label={`Editar ${a.name}`} onClick={() => setEditing(a.id)}>
                      <Pencil className="size-4" />
                    </button>
                    <button className="rounded-lg p-2 text-muted hover:bg-expired-soft hover:text-expired-ink" aria-label={`Remover ${a.name}`} onClick={() => setRemoving(a)}>
                      <Trash2 className="size-4" />
                    </button>
                  </>
                )}
              </li>
            ),
          )}
        </ul>
      )}

      {editable && (
        <>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add(name);
            }}
          >
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome da área (ex.: Cozinha quente)" aria-label="Nova área" />
            <Button type="submit" icon={<Plus className="size-4" />} loading={busy === name.trim() && !!name.trim()} disabled={!name.trim()}>
              Adicionar
            </Button>
          </form>
          {suggestions.length > 0 && (
            <div>
              <div className="mb-2 text-[13px] font-semibold text-muted">{compact ? "Sugestões" : "Sugestões rápidas"}</div>
              <div className="flex flex-wrap gap-2">
                {suggestions.map((s) => (
                  <Chip key={s} onClick={() => add(s)} disabled={!!busy}>
                    <Plus className="size-3.5" /> {s}
                  </Chip>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={!!removing}
        title={`Remover ${removing?.name ?? "área"}?`}
        confirmLabel="Remover área"
        danger
        loading={busy === removing?.id}
        onConfirm={remove}
        onClose={() => setRemoving(null)}
      >
        Os equipamentos dessa área continuam no mapa, apenas sem área definida. Nenhum estoque é alterado.
      </ConfirmDialog>
    </div>
  );
}

function AreaEdit({ area, onDone }: { area: Area; onDone: () => void }) {
  const { eid } = useEst();
  const qc = useQueryClient();
  const [name, setName] = useState(area.name);
  const [color, setColor] = useState(area.color);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch(`/e/${eid}/areas/${area.id}`, { name, color });
      await qc.invalidateQueries({ queryKey: keys.est(eid) });
      onDone();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="rounded-2xl border-2 border-ink bg-card p-3">
      <form onSubmit={save} className="space-y-3">
        <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus aria-label="Nome da área" />
        <div className="flex flex-wrap gap-2">
          {AREA_COLORS.map((c) => (
            <button
              type="button"
              key={c}
              onClick={() => setColor(c)}
              aria-label={`Cor ${c}`}
              className={cn("flex size-9 items-center justify-center rounded-xl transition active:scale-90", color === c && "ring-2 ring-ink ring-offset-2")}
              style={{ background: c }}
            >
              {color === c && <Check className="size-4 text-ink" />}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onDone} icon={<X className="size-4" />}>
            Cancelar
          </Button>
          <Button type="submit" variant="dark" size="sm" loading={busy} icon={<Check className="size-4" />}>
            Salvar
          </Button>
        </div>
      </form>
    </li>
  );
}

// ------------------------------------------------------------------ equipe

export function InviteForm({ onInvited }: { onInvited?: () => void }) {
  const { eid } = useEst();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("staff");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ email: string; link: string; emailSent: boolean } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.post<{ link: string; emailSent: boolean }>(`/e/${eid}/invitations`, { email, role });
      setLast({ email, link: res.link, emailSent: res.emailSent });
      setEmail("");
      await qc.invalidateQueries({ queryKey: [...keys.est(eid), "members"] });
      onInvited?.();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="space-y-3">
        <Field label="E-mail da pessoa">
          {(id) => (
            <Input id={id} type="email" inputMode="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nome@exemplo.com" required />
          )}
        </Field>
        <div className="grid gap-2 sm:grid-cols-3">
          {ROLES.map((r) => (
            <button
              type="button"
              key={r}
              onClick={() => setRole(r)}
              aria-pressed={role === r}
              className={cn(
                "rounded-2xl border p-3 text-left transition active:scale-[0.98]",
                role === r ? "border-ink bg-ink text-paper" : "border-line bg-card hover:border-ink-5",
              )}
            >
              <div className="font-semibold">{ROLE_LABEL[r]}</div>
              <div className={cn("mt-0.5 text-[12px] leading-snug", role === r ? "text-smoke" : "text-muted")}>{ROLE_HINT[r]}</div>
            </button>
          ))}
        </div>
        <Button type="submit" variant="dark" icon={<UserPlus className="size-4" />} loading={busy} disabled={!email}>
          Gerar convite
        </Button>
      </form>
      {last && <InviteLinkBox {...last} />}
    </div>
  );
}

function InviteLinkBox({ email, link, emailSent }: { email: string; link: string; emailSent: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.message("Copie o link manualmente.");
    }
  };
  const share = `https://wa.me/?text=${encodeURIComponent(`Você foi convidado para a cozinha no Mapa de Cozinha: ${link}`)}`;
  return (
    <div className="rounded-2xl bg-ok-soft p-4 animate-pop">
      <div className="flex items-center gap-2 font-semibold text-ok-ink">
        <Check className="size-4" /> Convite criado para {email}
      </div>
      <p className="mt-1 text-[13px] text-ok-ink/80">
        {emailSent ? "Enviamos o convite por e-mail. Você também pode mandar o link abaixo." : "Envie o link abaixo para a pessoa (vale por 7 dias)."}
      </p>
      <div className="mt-3 flex items-center gap-2 rounded-xl bg-card p-2 pl-3">
        <Link2 className="size-4 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{link}</span>
        <Button size="sm" variant="dark" onClick={copy} icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />}>
          {copied ? "Copiado" : "Copiar"}
        </Button>
      </div>
      <a href={share} target="_blank" rel="noreferrer" className="mt-2 inline-flex text-sm font-semibold text-ok-ink underline-offset-2 hover:underline">
        Enviar pelo WhatsApp
      </a>
    </div>
  );
}

export function TeamList() {
  const { eid, can } = useEst();
  const me = useMe();
  const qc = useQueryClient();
  const members = useMembers(eid);
  const [busy, setBusy] = useState<string | null>(null);
  const [deactivating, setDeactivating] = useState<{ id: string; name: string } | null>(null);
  const manage = can("members.manage");
  const refresh = () => qc.invalidateQueries({ queryKey: [...keys.est(eid), "members"] });

  const update = async (id: string, patch: { role?: Role; active?: boolean }) => {
    setBusy(id);
    try {
      await api.patch(`/e/${eid}/members/${id}`, patch);
      await refresh();
      toast.success("Acesso atualizado.");
      return true;
    } catch (err) {
      toast.error(errorMessage(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const revoke = async (inv: Invitation) => {
    setBusy(inv.id);
    try {
      await api.del(`/e/${eid}/invitations/${inv.id}`);
      await refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const list = members.data?.members ?? [];
  const invites = members.data?.invitations ?? [];

  return (
    <div className="space-y-5">
      <ul className="divide-y divide-line">
        {list.map((m) => {
          const self = m.id === me.data?.user?.id;
          return (
            <li key={m.id} className={cn("flex flex-wrap items-center gap-3 py-3", !m.active && "opacity-55")}>
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-ink font-display font-bold text-lime">
                {m.name[0]?.toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">
                  {m.name} {self && <span className="text-sm font-normal text-muted">(você)</span>}
                </span>
                <span className="block truncate text-[13px] text-muted">
                  {[m.email, !m.active ? "acesso desativado" : m.lastMovementAt ? `última movimentação ${relative(m.lastMovementAt)}` : "sem movimentações"]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              {manage && !self ? (
                <div className="flex items-center gap-2">
                  <Select
                    value={m.role}
                    onChange={(e) => update(m.id, { role: e.target.value as Role })}
                    disabled={busy === m.id || !m.active}
                    className="h-10 w-40 text-sm"
                    aria-label={`Papel de ${m.name}`}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </Select>
                  {m.active ? (
                    <button
                      className="rounded-lg p-2 text-muted hover:bg-expired-soft hover:text-expired-ink"
                      aria-label={`Desativar ${m.name}`}
                      title="Desativar acesso"
                      onClick={() => setDeactivating({ id: m.id, name: m.name })}
                    >
                      <UserMinus className="size-4" />
                    </button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => update(m.id, { active: true })} loading={busy === m.id}>
                      Reativar
                    </Button>
                  )}
                </div>
              ) : (
                <span className="rounded-full bg-paper-2 px-3 py-1 text-[13px] font-semibold">{ROLE_LABEL[m.role]}</span>
              )}
            </li>
          );
        })}
      </ul>

      {manage && invites.length > 0 && (
        <div>
          <div className="mb-2 text-sm font-semibold text-muted">Convites pendentes</div>
          <ul className="space-y-2">
            {invites.map((inv) => (
              <li key={inv.id} className="flex items-center gap-3 rounded-2xl border border-dashed border-line-strong p-3">
                <Mail className="size-4 shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{inv.email}</span>
                  <span className="block text-[13px] text-muted">
                    {ROLE_LABEL[inv.role]} · {inv.expired ? "expirado" : `enviado ${relative(inv.createdAt)}`}
                  </span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => revoke(inv)} loading={busy === inv.id}>
                  Cancelar
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ConfirmDialog
        open={!!deactivating}
        title={`Desativar ${deactivating?.name ?? ""}?`}
        confirmLabel="Desativar acesso"
        danger
        loading={busy === deactivating?.id}
        onConfirm={async () => {
          if (deactivating && (await update(deactivating.id, { active: false }))) setDeactivating(null);
        }}
        onClose={() => setDeactivating(null)}
      >
        A pessoa perde o acesso a este estabelecimento na hora. O histórico de movimentações dela continua guardado e você pode reativar depois.
      </ConfirmDialog>
    </div>
  );
}
