-- 0009 (owner, 2026-12-07): portal design v2 phase 1 fixes. ADDITIVE ONLY: safe while Production still runs
-- the previous code against this same database.
--
-- 1. Sales stages Lead / Quoting / Sent / Signed. The check accepts the old AND the new values until 0010
--    (supabase/migrations-pending/, applied at promote time) converts the rows and tightens the check.
-- 2. client_events phase CASE understands both vocabularies (clients still never receive the stage itself).
-- 3. event_private.archived_at: admin-only "Archive (lost)" flag (not a stage). event_private has no client grants.
-- 4. admin_thread_reads: when the admin last opened each client's conversation (Inbox unread state).
--    Admin-only: RLS on, no policies, no grants to anon/authenticated.

-- 1 ------------------------------------------------------------------------------------------------
alter table public.events drop constraint events_sales_stage_check;
alter table public.events add constraint events_sales_stage_check check (sales_stage in (
  'lead', 'quoting', 'sent', 'signed',
  'qualify', 'discovery', 'scoping', 'booked', 'wrapped' -- legacy, removed by 0010
));

-- 2 ------------------------------------------------------------------------------------------------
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
    when e.sales_stage in ('booked', 'signed') then 'Confirmed'
    else 'Planning'
  end as phase,
  e.updated_at,
  e.contract_status,
  e.signed_at,
  (e.signed_contract_path is not null) as has_signed_contract
from public.events e
where e.client_id in (select portal_private.my_client_ids());

revoke all on public.client_events from anon, authenticated;
grant select on public.client_events to authenticated;

-- 3 ------------------------------------------------------------------------------------------------
alter table public.event_private add column archived_at timestamptz;

-- 4 ------------------------------------------------------------------------------------------------
create table public.admin_thread_reads (
  client_id    uuid primary key references public.clients (id) on delete cascade,
  last_read_at timestamptz not null default now()
);
alter table public.admin_thread_reads enable row level security;
revoke all on public.admin_thread_reads from public, anon, authenticated;
