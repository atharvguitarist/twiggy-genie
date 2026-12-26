/** Idempotent schema. Runs at deploy time (scripts/db-setup.ts) and on first use of the embedded database. */
export const SCHEMA = `
create table if not exists users (
  id uuid primary key,
  email text unique,
  password_hash text,
  name text not null,
  kind text not null default 'member',
  city text not null,
  locality text not null,
  address_line text not null default '',
  lat double precision not null,
  lng double precision not null,
  diet text not null check (diet in ('veg','jain','eggetarian','nonveg')),
  allergens text[] not null default '{}',
  default_budget integer check (default_budget > 0),
  created_at timestamptz not null default now()
);
create table if not exists auth_tokens (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('session','mcp','eval')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists auth_tokens_user on auth_tokens(user_id);
create table if not exists rate_events (key text not null, at timestamptz not null default now());
create index if not exists rate_events_key on rate_events(key, at);

create table if not exists restaurants (
  id text primary key, name text not null, city text not null, cuisine text not null,
  description text not null, lat double precision not null, lng double precision not null,
  rating real not null, open_hours text not null, is_open boolean not null, price_band integer not null
);
create index if not exists restaurants_city on restaurants(city);
create table if not exists dishes (
  id text primary key, restaurant_id text not null references restaurants(id), name text not null,
  veg_type text not null check (veg_type in ('veg','egg','nonveg')), jain_friendly boolean not null,
  spice_level integer not null, allergens text[] not null, price integer not null,
  prep_minutes integer not null, rating real not null
);
create index if not exists dishes_restaurant on dishes(restaurant_id);

create table if not exists carts (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  status text not null default 'active' check (status in ('active','ordered')),
  restaurant_id text references restaurants(id),
  version integer not null default 0,
  avoid_allergens text[] not null default '{}',
  max_total integer,
  group_code text unique,
  created_at timestamptz not null default now()
);
create unique index if not exists one_active_cart on carts(user_id) where status = 'active';
create table if not exists cart_items (
  cart_id uuid not null references carts(id) on delete cascade,
  dish_id text not null references dishes(id),
  added_by text not null default '',
  quantity integer not null check (quantity between 1 and 50),
  added_at timestamptz not null default now(),
  primary key (cart_id, dish_id, added_by)
);
create table if not exists confirmations (
  id text primary key,
  user_id uuid not null references users(id) on delete cascade,
  cart_id uuid not null references carts(id) on delete cascade,
  cart_version integer not null,
  total integer not null,
  step integer not null default 1,
  reasons text[] not null default '{}',
  expires_at timestamptz not null,
  used_at timestamptz
);
create table if not exists orders (
  id text primary key,
  user_id uuid not null references users(id) on delete cascade,
  restaurant_id text not null references restaurants(id),
  confirmation_id text not null unique references confirmations(id),
  status text not null,
  items jsonb not null,
  total integer not null,
  address text not null,
  eta_minutes integer not null,
  prep_minutes integer not null,
  placed_at timestamptz not null
);
create index if not exists orders_user on orders(user_id, placed_at desc);
create table if not exists order_events (
  order_id text not null references orders(id) on delete cascade,
  status text not null, at timestamptz not null, primary key (order_id, status)
);
create table if not exists conversations (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  messages jsonb not null default '[]',
  state jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
`;
