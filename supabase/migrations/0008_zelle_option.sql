-- 0008: Zelle as a secondary client payment option (owner decision, 2026-12-06).
-- Stripe "Pay now" stays primary; unpaid installments may also show "Or pay by Zelle" with the recipient and note
-- from payment_settings (admin-editable). Installments above zelle_max_cents show only Pay now (NULL = no limit).
-- Additive only. Members already read payment_settings (0002 policy); no bank data (0005) is added back.

alter table public.payment_settings
  add column zelle_max_cents bigint check (zelle_max_cents is null or zelle_max_cents > 0);

comment on column public.payment_settings.zelle_max_cents is
  'Hide the Zelle option for installments above this amount (cents). NULL = show Zelle for every unpaid installment.';

update public.payment_settings
  set note = 'Zelle limits are set by your bank, usually $1,000–$5,000 per day. For larger amounts, use Pay now.'
  where note is null;
