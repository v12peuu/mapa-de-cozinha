-- Mapa de Cozinha: esquema inicial.
-- Toda tabela de dados de cliente carrega establishment_id. As chaves estrangeiras compostas
-- (establishment_id, id) impedem, no próprio banco, que um registro aponte para dados de outro estabelecimento.

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text not null,
  password_hash text not null,
  created_at timestamptz not null default now()
);
create unique index users_email_key on users (lower(email));

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen_at timestamptz not null default now()
);
create index sessions_user_idx on sessions (user_id);

create table password_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create table establishments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 80),
  kind text not null default 'Restaurante',
  city text,
  timezone text not null default 'America/Sao_Paulo',
  expiry_warning_days int not null default 3 check (expiry_warning_days between 0 and 60),
  map_cols int not null default 14 check (map_cols between 6 and 40),
  map_rows int not null default 10 check (map_rows between 4 and 40),
  onboarding_step int not null default 1 check (onboarding_step between 1 and 7),
  lot_seq int not null default 0,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table memberships (
  establishment_id uuid not null references establishments(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('admin', 'manager', 'staff')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (establishment_id, user_id)
);
create index memberships_user_idx on memberships (user_id);

create table invitations (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references establishments(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'manager', 'staff')),
  token_hash text not null unique,
  invited_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references users(id),
  revoked_at timestamptz
);
create index invitations_est_idx on invitations (establishment_id);

create table areas (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references establishments(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  color text not null default '#C8F135',
  sort int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (establishment_id, id)
);

create table locations (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references establishments(id) on delete cascade,
  area_id uuid,
  parent_id uuid,
  type text not null check (type in ('dry_storage','shelf','fridge','freezer','drawer','counter','cold_room','custom','compartment')),
  name text not null check (length(trim(name)) between 1 and 60),
  code text not null,
  qr_token text not null unique,
  pos_x int not null default 0,
  pos_z int not null default 0,
  rot smallint not null default 0 check (rot between 0 and 3),
  size_w int not null default 1 check (size_w between 1 and 8),
  size_d int not null default 1 check (size_d between 1 and 8),
  sort int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (establishment_id, id),
  unique (establishment_id, code),
  foreign key (establishment_id, area_id) references areas (establishment_id, id),
  foreign key (establishment_id, parent_id) references locations (establishment_id, id),
  check ((type = 'compartment') = (parent_id is not null))
);
create index locations_est_idx on locations (establishment_id) where archived_at is null;

create table items (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references establishments(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  category text not null default 'Geral',
  base_unit text not null,
  min_qty numeric(14,3) check (min_qty >= 0),
  shelf_life_days int check (shelf_life_days between 0 and 3650),
  opened_shelf_life_days int check (opened_shelf_life_days between 0 and 3650),
  notes text,
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (establishment_id, id)
);
create unique index items_name_key on items (establishment_id, lower(name)) where archived_at is null;

-- 1 <unit> = factor <base_unit>
create table item_units (
  establishment_id uuid not null,
  item_id uuid not null,
  unit text not null,
  factor numeric(14,6) not null check (factor > 0),
  primary key (item_id, unit),
  foreign key (establishment_id, item_id) references items (establishment_id, id) on delete cascade
);

-- Locais onde o item pode ser guardado
create table item_locations (
  establishment_id uuid not null,
  item_id uuid not null,
  location_id uuid not null,
  primary key (item_id, location_id),
  foreign key (establishment_id, item_id) references items (establishment_id, id) on delete cascade,
  foreign key (establishment_id, location_id) references locations (establishment_id, id) on delete cascade
);

create table lots (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references establishments(id) on delete cascade,
  item_id uuid not null,
  parent_lot_id uuid,
  code text not null,
  qr_token text not null unique,
  received_qty numeric(14,3) not null check (received_qty > 0),
  received_unit text not null,
  received_qty_base numeric(14,3) not null check (received_qty_base > 0),
  received_at date not null,
  expires_at date,
  opened_at timestamptz,
  supplier text,
  supplier_lot text,
  notes text,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (establishment_id, id),
  unique (establishment_id, code),
  foreign key (establishment_id, item_id) references items (establishment_id, id),
  foreign key (establishment_id, parent_lot_id) references lots (establishment_id, id)
);
create index lots_item_idx on lots (item_id);

-- Saldo de cada lote em cada local. Nunca negativo.
create table lot_balances (
  establishment_id uuid not null,
  lot_id uuid not null,
  location_id uuid not null,
  quantity numeric(14,3) not null check (quantity >= 0),
  updated_at timestamptz not null default now(),
  primary key (lot_id, location_id),
  foreign key (establishment_id, lot_id) references lots (establishment_id, id),
  foreign key (establishment_id, location_id) references locations (establishment_id, id)
);
create index lot_balances_loc_idx on lot_balances (location_id) where quantity > 0;

-- Idempotência: um pedido (client_request_id) gera no máximo um grupo de movimentações.
create table movement_requests (
  establishment_id uuid not null references establishments(id) on delete cascade,
  client_request_id uuid not null,
  user_id uuid not null references users(id),
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (establishment_id, client_request_id)
);

-- Trilha de movimentações: somente inserção.
create table movements (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references establishments(id),
  group_id uuid not null,
  type text not null check (type in ('entry','withdrawal','transfer','loss','open','count','adjustment')),
  item_id uuid not null,
  lot_id uuid,
  to_lot_id uuid,
  from_location_id uuid,
  to_location_id uuid,
  quantity numeric(14,3) not null check (quantity >= 0),
  delta numeric(14,3) not null,
  input_quantity numeric(14,3),
  input_unit text,
  balance_after numeric(14,3),
  counted_quantity numeric(14,3),
  reason text,
  notes text,
  user_id uuid not null references users(id),
  created_at timestamptz not null default now(),
  foreign key (establishment_id, item_id) references items (establishment_id, id),
  foreign key (establishment_id, lot_id) references lots (establishment_id, id),
  foreign key (establishment_id, to_lot_id) references lots (establishment_id, id),
  foreign key (establishment_id, from_location_id) references locations (establishment_id, id),
  foreign key (establishment_id, to_location_id) references locations (establishment_id, id),
  check (type <> 'transfer' or (from_location_id is not null and to_location_id is not null and from_location_id <> to_location_id)),
  check (type not in ('loss', 'adjustment') or length(trim(coalesce(reason, ''))) > 0)
);
create index movements_est_time_idx on movements (establishment_id, created_at desc);
create index movements_item_idx on movements (item_id, created_at desc);
create index movements_lot_idx on movements (lot_id);
create index movements_from_idx on movements (from_location_id, created_at desc);
create index movements_to_idx on movements (to_location_id, created_at desc);
create index movements_group_idx on movements (group_id);

create function movements_are_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'A trilha de movimentações não pode ser alterada nem apagada. Registre um ajuste.';
end
$$;
create trigger movements_append_only before update or delete on movements
  for each row execute function movements_are_append_only();

create table count_sessions (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references establishments(id) on delete cascade,
  area_id uuid,
  location_id uuid,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  notes text,
  unique (establishment_id, id),
  foreign key (establishment_id, area_id) references areas (establishment_id, id),
  foreign key (establishment_id, location_id) references locations (establishment_id, id)
);

create table count_entries (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null,
  count_session_id uuid not null,
  item_id uuid not null,
  lot_id uuid not null,
  location_id uuid not null,
  expected numeric(14,3) not null,
  counted numeric(14,3) not null check (counted >= 0),
  status text not null check (status in ('match','applied','pending','dismissed')),
  movement_group_id uuid,
  resolved_by uuid references users(id),
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now(),
  foreign key (establishment_id, count_session_id) references count_sessions (establishment_id, id),
  foreign key (establishment_id, item_id) references items (establishment_id, id),
  foreign key (establishment_id, lot_id) references lots (establishment_id, id),
  foreign key (establishment_id, location_id) references locations (establishment_id, id)
);
create index count_entries_pending_idx on count_entries (establishment_id) where status = 'pending';
