-- LUPFR Client Portal — Stripe payments + event status, Phase 1 data model (owner-approved 2026-12-05).
--
-- Scope rule: the portal holds event status, contract value, payment schedule and Stripe payment status ONLY.
-- No vendor costs, margins, venue agreements, bank data or business/personal financials.
--
-- ADDITIVE: Production and Preview share this database, so nothing the live app reads is removed.
-- The legacy per-client `payments` table stays until a later migration (after promotion), which must
-- re-sync rows from it before dropping it. Exception (owner-approved): the unused bank-detail columns of
-- payment_settings are dropped — no app code reads them.
--
-- Overdue is DERIVED (unpaid AND due_date < today, Pacific time) in the views; it is never stored.
-- Clients read only through filtered views (same pattern as client_events / client_todos); base tables
-- have RLS on and no anon/authenticated grants. Admin and the Stripe webhook use the service role server-side.

-- ---------------------------------------------------------------------------
-- payment_settings: no bank data anywhere
-- ---------------------------------------------------------------------------
alter table public.payment_settings
  drop column bank_name,
  drop column account_name,
  drop column routing_ach,
  drop column routing_wire,
  drop column account_number,
  drop column swift;

-- ---------------------------------------------------------------------------
-- clients.stripe_customer_id (never granted to clients: their column grant stays (id, name))
-- ---------------------------------------------------------------------------
alter table public.clients
  add column stripe_customer_id text unique check (stripe_customer_id is null or stripe_customer_id ~ '^cus_');

-- ---------------------------------------------------------------------------
-- events: contract status + signed PDF (private bucket client-docs, signed URLs minted server-side)
-- ---------------------------------------------------------------------------
alter table public.events
  add column contract_status text not null default 'draft' check (contract_status in ('draft', 'sent', 'signed')),
  add column signed_at timestamptz,
  add column signed_contract_path text,
  add constraint events_signed_has_date check (contract_status <> 'signed' or signed_at is not null),
  add constraint events_contract_path_scoped check (
    signed_contract_path is null or signed_contract_path like client_id::text || '/agreement/%'
  );

-- ---------------------------------------------------------------------------
-- payment_installments
-- ---------------------------------------------------------------------------
create table public.payment_installments (
  id                  uuid primary key default gen_random_uuid(),
  event_id            uuid not null references public.events (id) on delete cascade,
  label               text not null check (length(btrim(label)) between 1 and 80),
  amount_cents        bigint not null check (amount_cents > 0),
  due_date            date,
  status              text not null default 'scheduled'
                      check (status in ('scheduled', 'invoiced', 'paid', 'void', 'refunded')),
  method              text not null default 'stripe' check (method in ('stripe', 'check', 'zelle', 'other')),
  stripe_invoice_id   text unique check (stripe_invoice_id is null or stripe_invoice_id ~ '^in_'),
  hosted_invoice_url  text check (hosted_invoice_url is null or hosted_invoice_url ~ '^https://'),
  invoice_pdf_url     text check (invoice_pdf_url is null or invoice_pdf_url ~ '^https://'),
  paid_at             timestamptz,
  amount_paid_cents   bigint check (amount_paid_cents is null or amount_paid_cents >= 0),
  livemode            boolean,   -- Stripe mode of the invoice; null when never sent through Stripe
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint installments_invoiced_has_invoice check (status <> 'invoiced' or stripe_invoice_id is not null),
  constraint installments_paid_has_amount check (status not in ('paid', 'refunded') or amount_paid_cents is not null),
  constraint installments_stripe_has_mode check (stripe_invoice_id is null or livemode is not null)
);
create index payment_installments_event_idx on public.payment_installments (event_id, due_date);

create trigger payment_installments_touch_updated_at before update on public.payment_installments
  for each row execute function portal_private.touch_updated_at();

-- One-time copy of the legacy per-client rows onto each client's (single) event. Same ids, so a
-- later re-sync / re-run is idempotent. paid_at is unknown for legacy rows and stays null.
insert into public.payment_installments (id, event_id, label, amount_cents, due_date, status, method, amount_paid_cents, created_at)
select p.id,
       (select e.id from public.events e where e.client_id = p.client_id order by e.created_at limit 1),
       left(p.label, 80),
       round(p.amount * 100)::bigint,
       p.due,
       case when p.paid then 'paid' else 'scheduled' end,
       case when p.paid then 'other' else 'stripe' end,
       case when p.paid then round(p.amount * 100)::bigint end,
       p.created_at
  from public.payments p
 where p.amount > 0
   and exists (select 1 from public.events e where e.client_id = p.client_id)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- stripe_events: webhook idempotency (admin/service role only)
-- ---------------------------------------------------------------------------
create table public.stripe_events (
  id           text primary key check (id ~ '^evt_'),
  type         text not null,
  livemode     boolean not null,
  received_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- activity_log: event timeline. Clients see only client-safe types (via client_activity).
-- ---------------------------------------------------------------------------
create table public.activity_log (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events (id) on delete cascade,
  actor       text not null check (actor in ('system', 'admin', 'client')),
  type        text not null check (type in (
                -- client-safe
                'contract.sent', 'contract.signed', 'invoice.sent', 'payment.received', 'payment.refunded',
                'event.update',
                -- admin-only
                'payment.failed', 'payment.partial_refund', 'invoice.voided', 'installment.changed', 'admin.note'
              )),
  message     text not null check (length(btrim(message)) between 1 and 500),
  created_at  timestamptz not null default now()
);
create index activity_log_event_idx on public.activity_log (event_id, created_at);

create or replace function portal_private.client_safe_activity_types()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['contract.sent', 'contract.signed', 'invoice.sent', 'payment.received', 'payment.refunded', 'event.update']
$$;

-- Timeline entries are facts: no edits (deletes allowed so event deletion can cascade).
create or replace function portal_private.activity_log_no_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'activity_log entries cannot be edited';
end;
$$;
create trigger activity_log_no_update before update on public.activity_log
  for each statement execute function portal_private.activity_log_no_update();

-- ---------------------------------------------------------------------------
-- Lock down new tables (default privileges already revoke; be explicit)
-- ---------------------------------------------------------------------------
alter table public.payment_installments enable row level security;
alter table public.stripe_events enable row level security;
alter table public.activity_log enable row level security;
revoke all on table public.payment_installments, public.stripe_events, public.activity_log from anon, authenticated;
revoke execute on function portal_private.client_safe_activity_types() from public, anon;
grant execute on function portal_private.client_safe_activity_types() to authenticated;
revoke execute on function portal_private.activity_log_no_update() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Derived payment status per event (admin view; service role only)
-- contracted = non-void, non-refunded installments; paid = amount_paid of paid rows.
-- ---------------------------------------------------------------------------
create view public.event_payment_summary
with (security_barrier = true)
as
with today as (select (now() at time zone 'America/Los_Angeles')::date as d),
open_rows as (
  select i.* from public.payment_installments i where i.status in ('scheduled', 'invoiced')
),
next_due as (
  select distinct on (o.event_id) o.event_id, o.due_date, o.amount_cents
    from open_rows o
   order by o.event_id, o.due_date asc nulls last, o.created_at
)
select
  e.id as event_id,
  e.client_id,
  coalesce(sum(i.amount_cents) filter (where i.status not in ('void', 'refunded')), 0)::bigint as total_contracted_cents,
  coalesce(sum(i.amount_paid_cents) filter (where i.status = 'paid'), 0)::bigint as total_paid_cents,
  (coalesce(sum(i.amount_cents) filter (where i.status not in ('void', 'refunded')), 0)
   - coalesce(sum(i.amount_paid_cents) filter (where i.status = 'paid'), 0))::bigint as balance_cents,
  n.due_date as next_due_date,
  n.amount_cents as next_due_amount_cents,
  coalesce(bool_or(i.status in ('scheduled', 'invoiced') and i.due_date < (select d from today)), false) as has_overdue,
  count(i.id) filter (where i.status <> 'void')::int as installment_count
from public.events e
left join public.payment_installments i on i.event_id = e.id
left join next_due n on n.event_id = e.id
group by e.id, e.client_id, n.due_date, n.amount_cents;

revoke all on public.event_payment_summary from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Client views (filtered to the caller's events; no Stripe ids, method, livemode or storage paths)
-- ---------------------------------------------------------------------------
create view public.client_installments
with (security_barrier = true)
as
select
  i.id,
  i.event_id,
  i.label,
  i.amount_cents,
  i.due_date,
  case
    when i.status in ('scheduled', 'invoiced')
     and i.due_date < (now() at time zone 'America/Los_Angeles')::date then 'overdue'
    else i.status
  end as display_status,
  case when i.status = 'invoiced' then i.hosted_invoice_url end as pay_url,
  case when i.status in ('paid', 'refunded') then coalesce(i.invoice_pdf_url, i.hosted_invoice_url) end as receipt_url,
  i.paid_at,
  i.amount_paid_cents,
  i.updated_at
from public.payment_installments i
where i.status <> 'void'
  and i.event_id in (select portal_private.my_event_ids());

create view public.client_activity
with (security_barrier = true)
as
select a.id, a.event_id, a.actor, a.type, a.message, a.created_at
from public.activity_log a
where a.type = any (portal_private.client_safe_activity_types())
  and a.event_id in (select portal_private.my_event_ids());

create view public.client_payment_summary
with (security_barrier = true)
as
select s.event_id, s.total_contracted_cents, s.total_paid_cents, s.balance_cents,
       s.next_due_date, s.next_due_amount_cents, s.has_overdue, s.installment_count
from public.event_payment_summary s
where s.event_id in (select portal_private.my_event_ids());

revoke all on public.client_installments, public.client_activity, public.client_payment_summary from anon, authenticated;
grant select on public.client_installments, public.client_activity, public.client_payment_summary to authenticated;

-- ---------------------------------------------------------------------------
-- client_events: + contract status (never the storage path)
-- ---------------------------------------------------------------------------
create or replace view public.client_events
with (security_barrier = true)
as
select
  e.id,
  e.client_id,
  e.name,
  e.brand,
  e.date,
  e.time_note,
  e.start_time,
  e.end_time,
  e.venue,
  e.address,
  e.location,
  e.guests,
  e.brief,
  e.arrival_notes,
  e.dress_code,
  e.age_policy,
  e.ticket_url,
  e.day_of_contact,
  e.steps,
  -- Client-facing phase. Event dates are Pacific-time calendar dates.
  case
    when e.sales_stage = 'wrapped'
      or e.date < (now() at time zone 'America/Los_Angeles')::date then 'Wrapped'
    when e.date is not null
      and e.date <= (now() at time zone 'America/Los_Angeles')::date + 7 then 'Event week'
    when e.sales_stage = 'booked' then 'Confirmed'
    else 'Planning'
  end as phase,
  e.updated_at,
  -- appended in 0005 (create or replace view may only add columns at the end)
  e.contract_status,
  e.signed_at,
  (e.signed_contract_path is not null) as has_signed_contract
from public.events e
where e.client_id in (select portal_private.my_client_ids());

revoke all on public.client_events from anon, authenticated;
grant select on public.client_events to authenticated;
