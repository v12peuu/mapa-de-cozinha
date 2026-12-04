-- Estocaí: assinatura por conta. Quem cria o estabelecimento (establishments.created_by) é o dono que paga.
-- Um plano único com tudo liberado, até 3 estabelecimentos, e estabelecimentos extras pagos à parte.

create table subscriptions (
  owner_id uuid primary key references users(id) on delete cascade,
  -- trialing: teste grátis; active: pago; past_due: pagamento atrasado; canceled: cancelada;
  -- courtesy: cortesia (contas internas e de demonstração), nunca bloqueia.
  status text not null default 'trialing'
    check (status in ('trialing', 'active', 'past_due', 'canceled', 'courtesy')),
  trial_ends_at timestamptz not null default now() + interval '14 days',
  current_period_end timestamptz,
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'yearly')),
  extra_establishments int not null default 0 check (extra_establishments between 0 and 500),
  provider text,
  provider_customer_id text,
  provider_subscription_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Quem já usa o app começa o teste grátis agora.
insert into subscriptions (owner_id)
select distinct created_by from establishments where created_by is not null
on conflict do nothing;

create index establishments_created_by_idx on establishments (created_by);
