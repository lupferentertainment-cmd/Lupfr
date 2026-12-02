-- LUPFR Client Portal — schema (project fdkmdaroowygygbsxues only).
-- Spec: docs/portal/PORTAL_SPEC.md "Tables". RLS + grants live in 0002_portal_rls.sql.
-- Applied by `bun scripts/portal-db.mjs migrate` inside a single transaction.

-- Private helper schema: NOT exposed through the Data API (PostgREST only serves `public`).
create schema if not exists portal_private;

-- ---------------------------------------------------------------------------
-- Shared trigger helpers
-- ---------------------------------------------------------------------------
create or replace function portal_private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  full_name   text,
  role        text not null default 'client' check (role in ('admin', 'client')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create or replace function portal_private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, nullif(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger portal_on_auth_user_created
  after insert on auth.users
  for each row execute function portal_private.handle_new_user();

-- ---------------------------------------------------------------------------
-- clients + membership
-- ---------------------------------------------------------------------------
create table public.clients (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) > 0),
  type        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.client_members (
  client_id   uuid not null references public.clients (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (client_id, user_id)
);
create index client_members_user_idx on public.client_members (user_id);

-- ---------------------------------------------------------------------------
-- events (+ admin-only event_private)
-- ---------------------------------------------------------------------------
create table public.events (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.clients (id) on delete cascade,
  name            text not null check (length(btrim(name)) > 0),
  -- Logistics shown on the client "Event details" page (free text, as in the prototype).
  start_time      text,
  end_time        text,
  venue           text,
  address         text,
  arrival_notes   text,
  dress_code      text,
  age_policy      text,
  ticket_url      text,
  day_of_contact  text,
  brand           text check (brand in ('SEA//SIDE', 'IN//SIDE', 'OUT//SIDE', 'SKI//SIDE', 'HIGH//RISE')),
  sales_stage     text not null default 'qualify'
                  check (sales_stage in ('qualify', 'discovery', 'scoping', 'booked', 'wrapped')),
  date            date,
  time_note       text,
  location        text,
  guests          text,
  brief           text,
  addons          text[] not null default '{}',  -- legacy; service_requests is the source of truth
  -- 8 independent planning-step statuses (not a sequence). Order = prototype STAGES.
  steps           text[] not null default array['todo','todo','todo','todo','todo','todo','todo','todo']
                  check (array_length(steps, 1) = 8 and steps <@ array['todo', 'doing', 'done']),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index events_client_idx on public.events (client_id);

-- Admin-only commercial / pipeline fields. No client policy, no client grants.
create table public.event_private (
  event_id     uuid primary key references public.events (id) on delete cascade,
  value        numeric(12, 2),            -- null = blank budget (never coerced to 0)
  value_note   text,
  contact      text,
  owner        text,
  status       text,
  next_action  text,
  updated_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- todos
-- ---------------------------------------------------------------------------
create table public.todos (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.clients (id) on delete cascade,
  event_id      uuid references public.events (id) on delete set null,
  title         text not null check (length(btrim(title)) > 0),  -- internal for owner='lupfr'
  client_label  text,                                             -- what the client sees for LUPFR to-dos
  due           date,
  owner         text not null default 'lupfr' check (owner in ('client', 'lupfr')),
  done          boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index todos_client_idx on public.todos (client_id);

-- ---------------------------------------------------------------------------
-- payments + payment settings
-- ---------------------------------------------------------------------------
create table public.payments (
  id                 uuid primary key default gen_random_uuid(),
  client_id          uuid not null references public.clients (id) on delete cascade,
  label              text not null check (length(btrim(label)) > 0),
  amount             numeric(12, 2) not null check (amount >= 0),
  due                date,
  paid               boolean not null default false,
  paid_via           text,
  pay_url            text check (pay_url is null or pay_url ~ '^https://'),
  stripe_invoice_id  text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index payments_client_idx on public.payments (client_id);

-- Single row. Entered by admin in /admin — never in code. Readable by signed-in client members.
create table public.payment_settings (
  id              boolean primary key default true check (id),
  bank_name       text,
  account_name    text,
  routing_ach     text,
  routing_wire    text,
  account_number  text,
  swift           text,
  zelle           text,
  zelle_name      text,
  venmo           text,
  venmo_last4     text,
  pay_to          text,
  mail_to         text,
  memo            text,
  note            text,
  updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- messages
-- ---------------------------------------------------------------------------
create table public.messages (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null references public.clients (id) on delete cascade,
  -- Admin uses the /admin password session (not a Supabase user), so LUPFR messages have
  -- author_id null and author_role 'lupfr'.
  author_id    uuid references auth.users (id) on delete set null,
  author_role  text not null check (author_role in ('client', 'lupfr')),
  text         text not null check (length(btrim(text)) between 1 and 4000),
  created_at   timestamptz not null default now()
);
create index messages_client_idx on public.messages (client_id, created_at);

-- ---------------------------------------------------------------------------
-- documents
-- ---------------------------------------------------------------------------
create table public.documents (
  id                uuid primary key default gen_random_uuid(),
  client_id         uuid not null references public.clients (id) on delete cascade,
  event_id          uuid references public.events (id) on delete set null,
  -- 'internal' = venue/vendor/talent contracts, quotes, email + tracker links. Never client-visible.
  category          text not null check (category in ('agreement', 'shared', 'internal')),
  name              text not null check (length(btrim(name)) > 0),
  kind              text,
  status            text check (status in ('draft', 'awaiting_signature', 'signed')),
  link              text,
  storage_path      text,   -- client-docs/{client_id}/{agreement|shared}/…  (never for 'internal')
  drive_file_id     text,
  created_by        uuid references auth.users (id) on delete set null,
  created_by_role   text not null default 'lupfr' check (created_by_role in ('client', 'lupfr')),
  esign_request_id  text,
  created_at        timestamptz not null default now(),
  constraint documents_status_agreement_only check (status is null or category = 'agreement'),
  constraint documents_internal_no_upload check (category <> 'internal' or storage_path is null),
  constraint documents_storage_path_scoped check (
    storage_path is null or storage_path like client_id::text || '/' || category || '/%'
  )
);
create index documents_client_idx on public.documents (client_id);

-- ---------------------------------------------------------------------------
-- services catalog + requests
-- ---------------------------------------------------------------------------
create table public.services (
  id          text primary key,  -- slug, e.g. 'production'
  category    text not null check (category in ('core', 'plan', 'guests', 'logi')),
  name        text not null,
  subtitle    text,
  -- [{tier:'starter'|'elevated'|'premium', price_label, description}]
  tiers       jsonb not null check (jsonb_typeof(tiers) = 'array'),
  sort        integer not null default 0,
  active      boolean not null default true,
  updated_at  timestamptz not null default now()
);

create table public.service_requests (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events (id) on delete cascade,
  service_id    text not null references public.services (id),
  tier          text not null check (tier in ('starter', 'elevated', 'premium')),
  status        text not null default 'requested'
                check (status in ('requested', 'quoted', 'confirmed', 'removed')),
  requested_by  uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
-- One live request per service per event.
create unique index service_requests_live_uniq
  on public.service_requests (event_id, service_id) where status <> 'removed';

-- Single row.
create table public.portal_settings (
  id           boolean primary key default true check (id),
  show_prices  boolean not null default true,
  updated_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- admin-only: update queue + audit log
-- ---------------------------------------------------------------------------
create table public.update_queue (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid references public.clients (id) on delete cascade,
  event_id         uuid references public.events (id) on delete cascade,
  source           text not null check (source in ('gmail', 'drive', 'calendar', 'stripe', 'esign')),
  source_ref       text,
  summary          text not null,
  proposed_change  jsonb not null default '{}'::jsonb,
  status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at       timestamptz not null default now(),
  decided_at       timestamptz
);

create table public.audit_log (
  id          bigint generated always as identity primary key,
  actor       text not null,   -- 'admin:<username>' or 'user:<uuid>'
  action      text not null,
  table_name  text not null,
  row_id      text,
  before      jsonb,
  after       jsonb,
  created_at  timestamptz not null default now()
);
create index audit_log_row_idx on public.audit_log (table_name, row_id);

create or replace function portal_private.audit_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is insert-only';
end;
$$;

create trigger audit_log_no_update before update or delete on public.audit_log
  for each statement execute function portal_private.audit_log_immutable();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function portal_private.audit_log_immutable();

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'clients', 'events', 'event_private', 'todos', 'payments',
    'payment_settings', 'services', 'service_requests', 'portal_settings'
  ] loop
    execute format(
      'create trigger %I before update on public.%I for each row execute function portal_private.touch_updated_at()',
      t || '_touch_updated_at', t
    );
  end loop;
end;
$$;
