import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../http.js";
import { HttpError } from "../http.js";
import type { Queryable } from "../db/client.js";
import { recomputeSubscription } from "./cakto.js";

/**
 * Dono do sistema (superadmin). Quem entra no painel do dono é definido só pela variável de ambiente
 * OWNER_EMAILS (um ou mais e-mails separados por vírgula), configurada no Render. Não existe tela nem
 * rota que transforme alguém em dono: um cliente comum não tem como se dar esse acesso.
 */
export function ownerEmails(): string[] {
  return (process.env.OWNER_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes("@"));
}

export const isOwnerEmail = (email: string | null | undefined) => !!email && ownerEmails().includes(email.trim().toLowerCase());

/** Só o dono passa. Para qualquer outra pessoa a rota "não existe" (404), para nem revelar que o painel existe. */
export const requireOwner: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isOwnerEmail(c.var.user?.email)) throw new HttpError(404, "not_found", "Rota não encontrada.");
  await next();
};

/** A conta do dono do sistema é sempre cortesia. */
export async function ensureOwnerCourtesy(q: Queryable) {
  const emails = ownerEmails();
  if (!emails.length) return;
  await q.query(
    `insert into subscriptions (owner_id, status, courtesy_note, courtesy_at)
     select id, 'courtesy', 'Dono do sistema', now() from users where lower(email) = any($1::text[])
     on conflict (owner_id) do update
       set status = 'courtesy', courtesy_note = coalesce(subscriptions.courtesy_note, 'Dono do sistema'),
           courtesy_at = coalesce(subscriptions.courtesy_at, now()), updated_at = now()
     where subscriptions.status <> 'courtesy'`,
    [emails],
  );
}

export interface OwnerClient {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  lastSeenAt: string | null;
  status: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  billingCycle: string | null;
  extraEstablishments: number;
  subscribedAt: string | null;
  billingName: string | null;
  billingEmail: string | null;
  billingPhone: string | null;
  courtesyNote: string | null;
  courtesyAt: string | null;
  isSystemOwner: boolean;
  establishments: { id: string; name: string; city: string | null; members: number }[];
  /** Estabelecimentos de outras contas em que a pessoa trabalha (equipe convidada). */
  memberOf: string[];
}

const iso = (v: Date | string | null) => (v == null ? null : new Date(v).toISOString());

/** Todas as contas do sistema, com a assinatura e os estabelecimentos de cada uma. */
export async function listClients(q: Queryable): Promise<OwnerClient[]> {
  const { rows } = await q.query<{
    id: string;
    name: string;
    email: string;
    created_at: Date | string;
    last_seen_at: Date | string | null;
    status: string | null;
    trial_ends_at: Date | string | null;
    current_period_end: Date | string | null;
    billing_cycle: string | null;
    extra_establishments: number | null;
    subscribed_at: Date | string | null;
    billing_name: string | null;
    billing_email: string | null;
    billing_phone: string | null;
    courtesy_note: string | null;
    courtesy_at: Date | string | null;
    establishments: { id: string; name: string; city: string | null; members: number }[] | string;
    member_of: string[] | null;
  }>(
    `select u.id, u.name, u.email, u.created_at,
            (select max(last_seen_at) from sessions s where s.user_id = u.id) as last_seen_at,
            s.status, s.trial_ends_at, s.current_period_end, s.billing_cycle, s.extra_establishments,
            (select min(e.received_at) from billing_events e where e.owner_id = u.id and e.outcome = 'applied') as subscribed_at,
            s.billing_name, s.billing_email, s.billing_phone, s.courtesy_note, s.courtesy_at,
            coalesce((
              select json_agg(json_build_object(
                       'id', e.id, 'name', e.name, 'city', e.city,
                       'members', (select count(*) from memberships m where m.establishment_id = e.id and m.active))
                     order by e.name)
                from establishments e where e.created_by = u.id
            ), '[]'::json) as establishments,
            array(
              select e.name from memberships m join establishments e on e.id = m.establishment_id
               where m.user_id = u.id and m.active and e.created_by is distinct from u.id order by e.name
            ) as member_of
       from users u
       left join subscriptions s on s.owner_id = u.id
      order by u.created_at desc`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    createdAt: iso(r.created_at)!,
    lastSeenAt: iso(r.last_seen_at),
    status: r.status,
    trialEndsAt: iso(r.trial_ends_at),
    currentPeriodEnd: iso(r.current_period_end),
    billingCycle: r.billing_cycle,
    extraEstablishments: r.extra_establishments ?? 0,
    subscribedAt: iso(r.subscribed_at),
    billingName: r.billing_name,
    billingEmail: r.billing_email,
    billingPhone: r.billing_phone,
    courtesyNote: r.courtesy_note,
    courtesyAt: iso(r.courtesy_at),
    isSystemOwner: isOwnerEmail(r.email),
    establishments: (typeof r.establishments === "string" ? JSON.parse(r.establishments) : r.establishments).map(
      (e: { id: string; name: string; city: string | null; members: number | string }) => ({ ...e, members: Number(e.members) }),
    ),
    memberOf: r.member_of ?? [],
  }));
}

/** Liga ou desliga a cortesia de uma conta. Ao tirar, a conta volta ao que a Cakto disser (ou ao teste, se nunca pagou). */
export async function setCourtesy(q: Queryable, userId: string, on: boolean, note: string | null) {
  const { rows } = await q.query<{ email: string }>("select email from users where id = $1", [userId]);
  if (!rows[0]) throw new HttpError(404, "not_found", "Conta não encontrada.");
  if (!on && isOwnerEmail(rows[0].email)) {
    throw new HttpError(409, "owner_courtesy", "A conta do dono do sistema é sempre cortesia.");
  }
  if (on) {
    await q.query(
      `insert into subscriptions (owner_id, status, courtesy_note, courtesy_at) values ($1, 'courtesy', $2, now())
       on conflict (owner_id) do update set status = 'courtesy', courtesy_note = $2, courtesy_at = now(), updated_at = now()`,
      [userId, note],
    );
    return;
  }
  await q.query(
    `update subscriptions set status = 'trialing', courtesy_note = null, courtesy_at = null, updated_at = now()
      where owner_id = $1 and status = 'courtesy'`,
    [userId],
  );
  // Se a pessoa já paga pela Cakto, volta a valer o que ela pagou.
  await recomputeSubscription(q, userId);
}
