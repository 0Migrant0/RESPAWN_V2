-- The loyalty card desk on Prisma Postgres. One row per stamp card, the same
-- shape the portal already keeps in D1: a card is stamped per honored booking,
-- fills at the owner's goal and then holds a reward until it is spent on a
-- receipt. Card codes are unique, and a blocked card never earns or spends.
create table if not exists loyalty_cards (
  id                   text primary key,
  card_code            text not null unique,
  name                 text not null,
  phone                text,
  notes                text,
  stamps               integer not null default 0 check (stamps >= 0),
  rewards              integer not null default 0 check (rewards >= 0),
  lifetime_stamps      integer not null default 0 check (lifetime_stamps >= 0),
  lifetime_spend_minor bigint not null default 0 check (lifetime_spend_minor >= 0),
  last_visit_at        timestamptz,
  status               text not null default 'active'
                         check (status in ('active', 'blocked')),
  created_by           text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists loyalty_cards_phone_idx on loyalty_cards (phone);
create index if not exists loyalty_cards_name_idx on loyalty_cards (lower(name));
create index if not exists loyalty_cards_last_visit_idx
  on loyalty_cards (last_visit_at desc nulls last);
