create table if not exists members (
  id serial primary key,
  invited_by int references members(id) on delete set null,
  via_code text,
  created_at timestamptz not null default now()
);
alter table members add column if not exists access_key text;
create unique index if not exists members_access_key on members(access_key);
create table if not exists invite_codes (
  code text primary key,
  kind text not null check (kind in ('master','member')),
  owner_member_id int references members(id) on delete cascade,
  max_uses int not null default 1,
  uses int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists invite_codes_owner on invite_codes(owner_member_id);
create table if not exists sessions (
  token_hash text primary key,
  member_id int not null references members(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists waitlist (
  id serial primary key,
  name text not null,
  whatsapp text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists offers (
  id serial primary key,
  title text not null,
  store text not null,
  price_from numeric(10,2) not null,
  price_to numeric(10,2) not null,
  coupon text,
  affiliate_url text not null,
  emoji text not null default '🔥',
  low_note text,
  foto_url text,
  featured boolean not null default false,
  active boolean not null default true,
  ends_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table if not exists clicks (
  id bigserial primary key,
  offer_id int not null references offers(id) on delete cascade,
  member_id int references members(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists clicks_offer on clicks(offer_id);
create table if not exists alerts (
  id serial primary key,
  member_id int not null references members(id) on delete cascade,
  offer_id int references offers(id) on delete set null,
  product text not null,
  target_price numeric(10,2) not null,
  contact text not null,
  created_at timestamptz not null default now(),
  triggered_at timestamptz,
  notified_at timestamptz
);
insert into invite_codes (code, kind, max_uses) values ('SUBMUNDO100', 'master', 100) on conflict do nothing;
