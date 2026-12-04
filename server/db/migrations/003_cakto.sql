-- Cobrança pela Cakto. Cada assinatura da Cakto (plano ou estabelecimento extra) vira uma linha aqui;
-- a tabela subscriptions é recalculada a partir delas a cada aviso recebido.

create table provider_subscriptions (
  provider text not null,
  external_id text not null,
  owner_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('plan', 'extra')),
  cycle text not null default 'monthly' check (cycle in ('monthly', 'yearly')),
  status text not null check (status in ('active', 'past_due', 'canceled')),
  paid_until timestamptz,
  customer_email text,
  updated_at timestamptz not null default now(),
  primary key (provider, external_id)
);
create index provider_subscriptions_owner_idx on provider_subscriptions (owner_id);

-- Registro de todo aviso recebido: evita processar o mesmo duas vezes e ajuda a conferir pagamentos.
create table billing_events (
  id bigserial primary key,
  provider text not null,
  dedupe_key text not null,
  event text not null,
  owner_id uuid references users(id) on delete set null,
  outcome text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  unique (provider, dedupe_key)
);
