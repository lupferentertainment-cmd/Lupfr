-- 0006: Stripe invoice due date (owner decision, 2026-12-05).
-- While an installment is invoiced, its due date for display AND for overdue is the Stripe invoice's due date
-- (e.g. an overdue installment re-invoiced with a 7-day due date). The scheduled `due_date` is kept unchanged and
-- is used for every row that is not invoiced. Additive only: one nullable column + the same view columns.
--
-- Effective due date (used everywhere below):
--   case when status = 'invoiced' and invoice_due_date is not null then invoice_due_date else due_date end

alter table public.payment_installments
  add column invoice_due_date date,
  add constraint installments_invoice_due_needs_invoice check (invoice_due_date is null or stripe_invoice_id is not null);

comment on column public.payment_installments.invoice_due_date is
  'Stripe invoice due date (Pacific calendar day). Overrides due_date for display/overdue while status = invoiced.';

-- ---------------------------------------------------------------------------
-- Admin summary: next due + overdue on the effective due date. Same columns as 0005.
-- ---------------------------------------------------------------------------
create or replace view public.event_payment_summary
with (security_barrier = true)
as
with today as (select (now() at time zone 'America/Los_Angeles')::date as d),
open_rows as (
  select i.*,
         case when i.status = 'invoiced' and i.invoice_due_date is not null then i.invoice_due_date else i.due_date end as eff_due
    from public.payment_installments i
   where i.status in ('scheduled', 'invoiced')
),
next_due as (
  select distinct on (o.event_id) o.event_id, o.eff_due as due_date, o.amount_cents
    from open_rows o
   order by o.event_id, o.eff_due asc nulls last, o.created_at
),
overdue as (
  select o.event_id, bool_or(o.eff_due < (select d from today)) as any_overdue
    from open_rows o
   group by o.event_id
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
  coalesce(bool_or(ov.any_overdue), false) as has_overdue,
  count(i.id) filter (where i.status <> 'void')::int as installment_count
from public.events e
left join public.payment_installments i on i.event_id = e.id
left join next_due n on n.event_id = e.id
left join overdue ov on ov.event_id = e.id
group by e.id, e.client_id, n.due_date, n.amount_cents;

-- ---------------------------------------------------------------------------
-- Client schedule: the client sees the date they actually have to pay by. Same columns as 0005.
-- ---------------------------------------------------------------------------
create or replace view public.client_installments
with (security_barrier = true)
as
select
  i.id,
  i.event_id,
  i.label,
  i.amount_cents,
  case when i.status = 'invoiced' and i.invoice_due_date is not null then i.invoice_due_date else i.due_date end as due_date,
  case
    when i.status in ('scheduled', 'invoiced')
     and (case when i.status = 'invoiced' and i.invoice_due_date is not null then i.invoice_due_date else i.due_date end)
         < (now() at time zone 'America/Los_Angeles')::date then 'overdue'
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

-- create or replace keeps existing grants; restate them so this file is self-describing.
revoke all on public.event_payment_summary from anon, authenticated;
revoke all on public.client_installments from anon, authenticated;
grant select on public.client_installments to authenticated;
