-- Painel do dono do Estocaí: contato de quem assinou (vem da Cakto) e registro das cortesias.

alter table subscriptions
  add column billing_name text,
  add column billing_email text,
  add column billing_phone text,
  add column courtesy_note text,
  add column courtesy_at timestamptz;

alter table provider_subscriptions
  add column customer_name text,
  add column customer_phone text;
