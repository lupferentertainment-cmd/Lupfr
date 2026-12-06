-- 0007: Accounts — per-account bill-to email (owner decision, 2026-12-05).
-- An account (public.clients) defaults its Stripe bill-to email to the first person invited to the portal; the
-- owner can override it per account (e.g. a treasurer or accounts-payable address that has no portal login).
-- Additive only: one nullable column. Clients keep their column-level grant on (id, name) only, so this column
-- is admin/service-role only and never readable from /client.

alter table public.clients
  add column billing_email text
    check (billing_email is null or (length(billing_email) <= 254 and billing_email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'));

comment on column public.clients.billing_email is
  'Stripe bill-to override. NULL = the first invited portal member''s email. Admin only (not in the client grant).';
