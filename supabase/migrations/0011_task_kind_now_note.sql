-- 0011 (owner, 2026-12-08): portal v2 phase 2 (deal page). ADDITIVE ONLY: nullable columns; the code Production runs
-- today ignores them.
--
-- 1. todos.kind: the task's type tag on the deal page (Money in / Money out / Auto email / Checklist). Admin-only:
--    public.client_todos lists its columns explicitly and does not include it. "Client task" is derived from
--    owner = 'client', not stored. Money-out tasks never carry an amount (no costs on the site).
-- 2. events.now_note: the one-line "Now" note the admin sets on the deal page. Client-visible by design (shown on the
--    client event page in phase 4), so it is appended to client_events.

-- 1 ------------------------------------------------------------------------------------------------
alter table public.todos add column kind text
  check (kind is null or kind in ('money_in', 'money_out', 'auto_email', 'checklist'));

-- 2 ------------------------------------------------------------------------------------------------
alter table public.events add column now_note text
  check (now_note is null or length(now_note) <= 140);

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
    when e.date < (now() at time zone 'America/Los_Angeles')::date then 'Wrapped'
    when e.date is not null
      and e.date <= (now() at time zone 'America/Los_Angeles')::date + 7 then 'Event week'
    when e.sales_stage = 'signed' then 'Confirmed'
    else 'Planning'
  end as phase,
  e.updated_at,
  e.contract_status,
  e.signed_at,
  (e.signed_contract_path is not null) as has_signed_contract,
  -- appended in 0011 (create or replace view may only add columns at the end)
  e.now_note
from public.events e
where e.client_id in (select portal_private.my_client_ids());

revoke all on public.client_events from anon, authenticated;
grant select on public.client_events to authenticated;
