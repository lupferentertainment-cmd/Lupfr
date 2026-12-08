-- 0010 (owner, 2026-12-07): convert to the four sales stages Lead / Quoting / Sent / Signed.
-- HELD BACK: lives in supabase/migrations-pending/ so `portal-db migrate` cannot apply it early. Production code
-- before portal-v2-phase1 only knows the old values. At promote time (docs/RUNBOOK.md "Promote portal v2 phase 1"):
--   git mv supabase/migrations-pending/0010_four_sales_stages.sql supabase/migrations/ && bun scripts/portal-db.mjs migrate
--
-- Owner mapping: Qualifying → Lead; Discovery → Lead without a deal value, else Quoting; Scoping → Quoting;
-- Booked → Signed; Wrapped → Signed (a passed date makes it "delivered" in the admin). A prospect whose contract
-- is already marked sent → Sent. Each changed row gets an audit_log entry.

with mapped as (
  select
    e.id,
    e.sales_stage as before_stage,
    case
      when e.sales_stage in ('booked', 'wrapped') then 'signed'
      when e.sales_stage in ('qualify', 'discovery', 'scoping') and e.contract_status in ('sent', 'signed') then 'sent'
      when e.sales_stage = 'qualify' then 'lead'
      when e.sales_stage = 'discovery' and coalesce(p.value, 0) > 0 then 'quoting'
      when e.sales_stage = 'discovery' then 'lead'
      when e.sales_stage = 'scoping' then 'quoting'
      else e.sales_stage
    end as after_stage
  from public.events e
  left join public.event_private p on p.event_id = e.id
),
changed as (
  update public.events e
  set sales_stage = m.after_stage
  from mapped m
  where e.id = m.id and m.after_stage <> m.before_stage
  returning e.id, m.before_stage, m.after_stage
)
insert into public.audit_log (actor, action, table_name, row_id, before, after)
select 'migration:0010', 'update', 'events', c.id::text,
  jsonb_build_object('sales_stage', c.before_stage), jsonb_build_object('sales_stage', c.after_stage)
from changed c;

alter table public.events drop constraint events_sales_stage_check;
alter table public.events add constraint events_sales_stage_check check (sales_stage in ('lead', 'quoting', 'sent', 'signed'));
alter table public.events alter column sales_stage set default 'lead';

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
  (e.signed_contract_path is not null) as has_signed_contract
from public.events e
where e.client_id in (select portal_private.my_client_ids());

revoke all on public.client_events from anon, authenticated;
grant select on public.client_events to authenticated;
