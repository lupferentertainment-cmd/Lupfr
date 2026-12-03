-- LUPFR Client Portal — hide pipeline fields from clients (portal step 3, 2026-12-03).
--
-- 0002 granted clients SELECT on every column of public.events, which includes the admin-only
-- sales_stage (and the legacy addons array). Owner rule: clients never see deal value, sales
-- stage, status notes, owner, next action, or any event_private field — not in the UI, the API
-- or the network tab. So:
--   * clients lose ALL direct access to public.events;
--   * they read events through public.client_events, which lists only client-facing columns
--     and turns the sales stage into a client-facing phase (Planning / Confirmed / Event week /
--     Wrapped) inside Postgres, so the stage itself never leaves the database;
--   * public.clients is reduced to (id, name) — `type` is an internal classification;
--   * the service_requests policy no longer reads public.events as the caller.

-- ---------------------------------------------------------------------------
-- Helper: event ids of the caller's clients (security definer, like my_client_ids)
-- ---------------------------------------------------------------------------
create or replace function portal_private.my_event_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id from public.events e
   where e.client_id in (select portal_private.my_client_ids());
$$;

revoke execute on function portal_private.my_event_ids() from public, anon;
grant execute on function portal_private.my_event_ids() to authenticated;

drop policy service_requests_select_member on public.service_requests;
create policy service_requests_select_member on public.service_requests
  for select to authenticated
  using (event_id in (select portal_private.my_event_ids()));

-- ---------------------------------------------------------------------------
-- events: no direct client access
-- ---------------------------------------------------------------------------
revoke all on table public.events from anon, authenticated;
drop policy events_select_member on public.events;

-- ---------------------------------------------------------------------------
-- clients: names only
-- ---------------------------------------------------------------------------
revoke all on table public.clients from anon, authenticated;
grant select (id, name) on public.clients to authenticated;

-- ---------------------------------------------------------------------------
-- client_events: the only way a client reads events
-- ---------------------------------------------------------------------------
create view public.client_events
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
  e.updated_at
from public.events e
where e.client_id in (select portal_private.my_client_ids());

revoke all on public.client_events from anon, authenticated;
grant select on public.client_events to authenticated;
