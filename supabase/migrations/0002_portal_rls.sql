-- LUPFR Client Portal — Row Level Security, grants, client views and RPCs.
-- Spec: docs/portal/PORTAL_SPEC.md "Security". Model:
--   * RLS on every table. anon gets nothing. authenticated gets SELECT on a short allow-list,
--     scoped to the caller's own client(s) via client_members.
--   * Admin-only tables (event_private, update_queue, audit_log) have no policy and no grant.
--   * Clients never read `todos` directly (the internal title would leak); they read the
--     `client_todos` view, which substitutes client_label for LUPFR to-dos.
--   * All client writes go through SECURITY DEFINER RPCs that re-check membership.
--   * Admin (/admin) uses the service role server-side after the admin session check.

-- ---------------------------------------------------------------------------
-- Default privileges: future objects created by this role in `public` are NOT
-- auto-granted to anon/authenticated. Everything must be granted explicitly.
-- ---------------------------------------------------------------------------
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Enable RLS + strip Supabase's default broad grants on every portal table.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'clients', 'client_members', 'events', 'event_private', 'todos', 'payments',
    'payment_settings', 'messages', 'documents', 'services', 'service_requests',
    'portal_settings', 'update_queue', 'audit_log'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end;
$$;
revoke all on sequence public.audit_log_id_seq from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers (private schema; only the functions policies need are executable)
-- ---------------------------------------------------------------------------
revoke all on schema portal_private from public, anon, authenticated;
grant usage on schema portal_private to authenticated;
revoke execute on all functions in schema portal_private from public, anon, authenticated;

create or replace function portal_private.my_client_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select cm.client_id from public.client_members cm where cm.user_id = (select auth.uid());
$$;

create or replace function portal_private.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.client_members cm where cm.user_id = (select auth.uid()));
$$;

revoke execute on function portal_private.my_client_ids() from public, anon;
revoke execute on function portal_private.is_member() from public, anon;
grant execute on function portal_private.my_client_ids() to authenticated;
grant execute on function portal_private.is_member() to authenticated;

-- ---------------------------------------------------------------------------
-- Client SELECT grants + policies
-- ---------------------------------------------------------------------------
grant select on public.profiles, public.clients, public.client_members, public.events,
  public.payments, public.messages, public.documents, public.service_requests,
  public.payment_settings, public.portal_settings
  to authenticated;

create policy profiles_select_own on public.profiles
  for select to authenticated using (id = (select auth.uid()));

create policy client_members_select_own on public.client_members
  for select to authenticated using (user_id = (select auth.uid()));

create policy clients_select_member on public.clients
  for select to authenticated using (id in (select portal_private.my_client_ids()));

create policy events_select_member on public.events
  for select to authenticated using (client_id in (select portal_private.my_client_ids()));

create policy payments_select_member on public.payments
  for select to authenticated using (client_id in (select portal_private.my_client_ids()));

create policy messages_select_member on public.messages
  for select to authenticated using (client_id in (select portal_private.my_client_ids()));

create policy documents_select_member on public.documents
  for select to authenticated
  using (category <> 'internal' and client_id in (select portal_private.my_client_ids()));

create policy service_requests_select_member on public.service_requests
  for select to authenticated
  using (event_id in (
    select e.id from public.events e where e.client_id in (select portal_private.my_client_ids())
  ));

create policy payment_settings_select_member on public.payment_settings
  for select to authenticated using ((select portal_private.is_member()));

create policy portal_settings_select_member on public.portal_settings
  for select to authenticated using ((select portal_private.is_member()));

-- No policies (=> no client access) on: todos, services (via views below), event_private,
-- update_queue, audit_log. No INSERT/UPDATE/DELETE policies anywhere: writes use RPCs.

-- ---------------------------------------------------------------------------
-- Client views (owner-privileged, filtered to the caller; security_barrier so
-- user-supplied predicates can't be pushed below the membership filter).
-- ---------------------------------------------------------------------------
create view public.client_todos
with (security_barrier = true)
as
select
  t.id,
  t.client_id,
  t.event_id,
  case when t.owner = 'client' then t.title else t.client_label end as title,
  t.due,
  t.owner,
  t.done,
  t.created_at
from public.todos t
where t.client_id in (select portal_private.my_client_ids())
  and (t.owner = 'client' or nullif(btrim(t.client_label), '') is not null);

create view public.client_services
with (security_barrier = true)
as
select
  s.id,
  s.category,
  s.name,
  s.subtitle,
  s.sort,
  case
    when coalesce((select ps.show_prices from public.portal_settings ps where ps.id), true) then s.tiers
    else (
      select coalesce(jsonb_agg(tier.value - 'price_label' order by tier.ord), '[]'::jsonb)
      from jsonb_array_elements(s.tiers) with ordinality as tier(value, ord)
    )
  end as tiers
from public.services s
where s.active and (select portal_private.is_member());

revoke all on public.client_todos, public.client_services from anon, authenticated;
grant select on public.client_todos, public.client_services to authenticated;

-- ---------------------------------------------------------------------------
-- Client write RPCs
-- ---------------------------------------------------------------------------
create or replace function public.portal_toggle_todo(p_todo_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_done boolean;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  update public.todos t
     set done = not t.done
   where t.id = p_todo_id
     and t.owner = 'client'
     and t.client_id in (select portal_private.my_client_ids())
  returning t.done into v_done;

  if not found then
    raise exception 'to-do not found' using errcode = 'P0002';
  end if;

  insert into public.audit_log (actor, action, table_name, row_id, after)
  values ('user:' || (select auth.uid())::text, 'toggle_todo', 'todos', p_todo_id::text,
          jsonb_build_object('done', v_done));
  return v_done;
end;
$$;

create or replace function public.portal_post_message(p_client_id uuid, p_text text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_text text := btrim(coalesce(p_text, ''));
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_client_id not in (select portal_private.my_client_ids()) then
    raise exception 'client not found' using errcode = 'P0002';
  end if;
  if length(v_text) < 1 or length(v_text) > 4000 then
    raise exception 'message must be 1-4000 characters' using errcode = '22023';
  end if;
  -- Basic flood guard: 30 messages / 10 minutes / user.
  if (select count(*) from public.messages m
       where m.author_id = v_uid and m.created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'too many messages; try again shortly' using errcode = '54000';
  end if;

  insert into public.messages (client_id, author_id, author_role, text)
  values (p_client_id, v_uid, 'client', v_text)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.portal_request_service(p_event_id uuid, p_service_id text, p_tier text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.events e
     where e.id = p_event_id and e.client_id in (select portal_private.my_client_ids())
  ) then
    raise exception 'event not found' using errcode = 'P0002';
  end if;
  if p_tier not in ('starter', 'elevated', 'premium') then
    raise exception 'invalid tier' using errcode = '22023';
  end if;
  if not exists (select 1 from public.services s where s.id = p_service_id and s.active) then
    raise exception 'service not found' using errcode = 'P0002';
  end if;

  select sr.id into v_id
    from public.service_requests sr
   where sr.event_id = p_event_id and sr.service_id = p_service_id and sr.status <> 'removed'
   for update;

  if v_id is null then
    insert into public.service_requests (event_id, service_id, tier, status, requested_by)
    values (p_event_id, p_service_id, p_tier, 'requested', v_uid)
    returning id into v_id;
  else
    -- Changing tier re-opens the request; a confirmed/quoted item goes back to 'requested'.
    update public.service_requests
       set tier = p_tier, status = 'requested', requested_by = v_uid
     where id = v_id;
  end if;

  insert into public.audit_log (actor, action, table_name, row_id, after)
  values ('user:' || v_uid::text, 'request_service', 'service_requests', v_id::text,
          jsonb_build_object('event_id', p_event_id, 'service_id', p_service_id, 'tier', p_tier));
  return v_id;
end;
$$;

create or replace function public.portal_remove_service_request(p_request_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- Clients can withdraw requested/quoted items; confirmed items go through the producer.
  update public.service_requests sr
     set status = 'removed'
   where sr.id = p_request_id
     and sr.status in ('requested', 'quoted')
     and sr.event_id in (
       select e.id from public.events e where e.client_id in (select portal_private.my_client_ids())
     );

  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;

  insert into public.audit_log (actor, action, table_name, row_id, after)
  values ('user:' || v_uid::text, 'remove_service_request', 'service_requests', p_request_id::text,
          jsonb_build_object('status', 'removed'));
end;
$$;

revoke execute on function public.portal_toggle_todo(uuid) from public, anon;
revoke execute on function public.portal_post_message(uuid, text) from public, anon;
revoke execute on function public.portal_request_service(uuid, text, text) from public, anon;
revoke execute on function public.portal_remove_service_request(uuid) from public, anon;
grant execute on function public.portal_toggle_todo(uuid) to authenticated;
grant execute on function public.portal_post_message(uuid, text) to authenticated;
grant execute on function public.portal_request_service(uuid, text, text) to authenticated;
grant execute on function public.portal_remove_service_request(uuid) to authenticated;
