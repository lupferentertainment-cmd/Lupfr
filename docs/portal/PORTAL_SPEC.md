# LUPFR Client Portal — Build Spec

Reference prototype: `docs/portal/prototype.html` (open in a browser; "Client view" toggles roles). Match its look, copy and layout. It stores data in localStorage — replace with Supabase.

## Existing code to build on (check first)
- Operator admin already exists at `/admin` (admin.lupfr.com) with its own login (`ADMIN_*` env vars). Reuse its admin session check and patterns. **Supabase: the portal uses its own project (`fdkmdaroowygygbsxues`) with `PORTAL_*` env names. It never touches the site's contacts/telemetry project (`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`, `lib/supabase-server.ts`)** (owner decision, 2026-12-02).
- Portal admin pages live inside the existing `/admin`. Client pages live at `/client`.

## Stack
- Next.js (this repo), Supabase Auth (email magic link for clients), Postgres + Row Level Security, Storage (private bucket `client-docs`).
- Keys only in `.env.local` / Vercel env: `PORTAL_SUPABASE_URL`, `NEXT_PUBLIC_PORTAL_SUPABASE_URL`, `NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY`, `PORTAL_SUPABASE_SERVICE_ROLE_KEY` (server only, never imported into client components). `PORTAL_SUPABASE_DB_URL` is local-only (migrations), never in Vercel. Schema: `supabase/migrations/`; see `docs/ARCHITECTURE.md` → "Client portal: data layer".

## Security (non-negotiable)
- RLS on every table. Clients read only their own client's rows. Admin-only data lives in admin-only tables with no client policy.
- All admin reads/writes go through server code after an admin session check.
- Harden `/admin`: rate-limit login, long password; TOTP 2FA (done in step 4: required once `ADMIN_TOTP_SECRET` is set).
- Never store bank account/routing numbers in code. Payment instructions live in the database, shown only to signed-in clients.
- Before go-live: test with a second client login that no other client's data or any admin-only field is reachable (UI, API, network tab).

## Roles
- **admin** — Will (+ staff later). Full access via `/admin`.
- **client member** — login tied to one client account; sees only that client at `/client`.

## Tables
- `profiles` (id = auth.users.id, email, full_name, role: 'admin' | 'client')
- `clients` (id, name, type, created_at)
- `client_members` (client_id, user_id)
- `events` (id, client_id, name, start_time, end_time, venue, address, arrival_notes, dress_code, age_policy, ticket_url, day_of_contact, brand: 'SEA//SIDE'|'IN//SIDE'|'OUT//SIDE'|'SKI//SIDE'|'HIGH//RISE'|null, sales_stage: 'qualify'|'discovery'|'scoping'|'booked'|'wrapped', date, time_note, location, guests text, brief, addons text[], steps text[8] of 'todo'|'doing'|'done')
  - Clients never read `events` directly (migration 0004): they read the `client_events` view, which omits `sales_stage`/`addons` and exposes a client-facing `phase` (Planning / Confirmed / Event week / Wrapped). Sales stage, deal value and every `event_private` field are admin-only.
- `event_private` (event_id PK, value numeric null, value_note, contact, owner, status, next_action) — admin only
- `todos` (id, client_id, event_id null, title, client_label null, due date null, owner: 'client'|'lupfr', done bool). Clients see their own to-dos plus LUPFR to-dos that have a `client_label` (shown instead of the internal title); LUPFR to-dos without one stay internal. Never send the internal title to the client
- `payments` (id, client_id, label, amount, due date null, paid bool, paid_via text null, pay_url text null, stripe_invoice_id null)
- `payment_settings` (single row: Zelle, Venmo, check mailing, memo, note) — signed-in read, admin write. **No bank data** (bank/ACH/wire columns dropped in 0005, owner 2026-12-05).
- `messages` (id, client_id, author_id, text, created_at)
- `documents` (id, client_id, event_id null, category: 'agreement'|'shared'|'internal', kind, status null ('draft'|'awaiting_signature'|'signed' — agreements only), link null, drive_file_id null, created_by, created_at, esign_request_id null). RLS: clients can never select category='internal' (venue agreements, vendor/talent contracts, quotes — these show LUPFR's costs)
- `services` (id, category, name, subtitle, tiers jsonb: [{tier:'starter'|'elevated'|'premium', price_label, description}]) — seeded from the prototype's SERVICES (source: LUPFR Indicative Service Pricing #RS-002, valid through Mar 31, 2027); admin-editable
- `service_requests` (id, event_id, service_id, tier, status: 'requested'|'quoted'|'confirmed'|'removed', requested_by, created_at) — replaces addon_requests
- `portal_settings` (single row: show_prices bool, …)
- `update_queue` (id, client_id null, event_id null, source: 'gmail'|'drive'|'calendar'|'stripe'|'esign', source_ref, summary, proposed_change jsonb, status: 'pending'|'approved'|'rejected', created_at, decided_at) — admin only
- `audit_log` (id, actor, action, table_name, row_id, before jsonb, after jsonb, created_at) — admin only, insert-only

Only booked clients go into the portal. Prospects and the sales pipeline can be seeded for admin use but never get client members until booked.

## Pages (all in the prototype)
- Navigation: no workspace switcher. Admin lands on the Dashboard (pipeline); sidebar = Dashboard, Events, To-dos, Payments, Messages, Clients across all clients. Clicking a deal/client opens that client's page (`/admin/clients/[id]/…`) with a "← Dashboard" button, breadcrumb (Dashboard / Clients / Client) and section tabs (Overview, Events, To-dos, Documents, Payments, Messages). Browser back works. Clients see only their own sidebar sections.
- `/admin` portal section: Pipeline (KPIs, brand filter, 5 sales-stage columns, Needs attention), Events, To-dos, Payments, Inbox, Clients (+ add client, add member → magic-link invite), **Update queue** (approve/reject AI-proposed changes; approved changes write + audit_log).
- `/client` client workspace: Overview (hero + countdown, planning steps, "Your to-do", "Add services" menu by category with Starter/Elevated/Premium tiers, note), Events, To-dos, Documents, Payments (Stripe invoices, Phase 4 below), Messages.
- **Client go-live rules (owner, 2026-12-05).** **No prices anywhere in `/client`** except the client's own contract and payment amounts: no service price ranges on the cards and no "$5,000 full-service / $1,500 minimum" footnote, whatever `portal_settings.show_prices` says (the loader drops `price_label` server-side). One short note stays under Add services: "Venue, food, alcohol, transportation and talent are quoted separately." **No e-sign for now:** an agreement awaiting signature shows plain muted text "Awaiting signature — your producer will send it" (no badge, no button); a sent contract's next step reads "Contract awaiting signature — your producer will send it" with no link. Overview labels: the payment box is **"Next payment"** (the contract step keeps "Next step"), the to-do box is **"Your to-do"**.

## Rules
- Booked revenue and prospective budgets are separate; blank budgets stay blank.
- Planning steps are independent statuses, not a sequence.
- Seed: the deals in the prototype's `seed()` (real LUPFR leads).

## Build phases
1. Schema + RLS + seed; auth + route guards; `/admin` portal pages; `/client` client pages; uploads; payment instructions (manual Zelle/Venmo/check text). Ship this first.
2. Stripe Invoicing (card + ACH): create invoice from a payment row, hosted invoice link on "Pay now", webhook `invoice.paid` → mark paid. E-signature (Dropbox Sign or PandaDoc): send proposal from a document row, webhook on completion → mark "Proposal signed" done. Verify webhook signatures.
3. AI update queue: a scheduled Claude task reads Gmail/Drive/Calendar and inserts `update_queue` rows only (never edits records directly). Will approves in `/admin`.

## Mobile (iPhone-first — most clients will use phones)
- Match the prototype at ≤760px: sticky top bar (LE logo + LUPFR, breadcrumb below), fixed bottom tab bar with short labels (Home, Events, To-dos, Docs/Pay, Inbox, Clients), sidebar hidden.
- Respect safe areas (`viewport-fit=cover`, `env(safe-area-inset-*)`); content padded above the tab bar.
- No sideways page scroll at 360–430px wide. Tables become stacked rows; pipeline columns stack; brand tiles, add-ons, filter chips and client tabs scroll sideways in their own rows.
- Planning steps render as a vertical list with status on the right.
- Dialogs open as bottom sheets; inputs ≥16px (prevents iOS zoom); tap targets ≥40px.
- Test on a real iPhone in Safari before inviting clients.

## File storage
- **Complete separation from the internal #LUPFR Drive.** The portal never reads or writes #LUPFR. Its credentials have no access to it.
- v1: Supabase Storage, private bucket `client-docs/{client_id}/{agreement|shared}/…`, served only through signed, short-lived URLs after a permission check.
- Later (v1.1): mirror to a **separate** Google Shared Drive, "LUPFR Client Portal", one folder per client (`Agreements`, `Client uploads`), accessed by a dedicated service account with access to that Shared Drive only (`drive.file` scope). Clients never get Drive access or links.
- **Internal docs (venue agreements, vendor/talent contracts, quotes) are never uploaded through the portal.** They stay in #LUPFR. The admin-only "Third-party & vendor contracts" section stores links only, which open only for people who already have #LUPFR access.

## V1 scope (ship first)
- Auth: magic-link login (Supabase), `/client` for client members, portal admin inside existing `/admin`. Supabase Auth emails sent through Resend SMTP using a dedicated send-only Resend key (not `RESEND_API_KEY`) from `events@lupfr.com` (a real mailbox; also the contact address shown in portal emails and pages) — the default Supabase mailer is heavily rate-limited. Invite-only (sign-ups off), 15-minute one-time links, spent only on a "Continue" POST (owner decisions, 2026-12-03). Built in step 2; see `docs/ARCHITECTURE.md` → "Client portal: auth".
- Supabase Auth URL config: Site URL `https://lupfr.com`; redirect URLs `https://lupfr.com/**`, Vercel preview URLs, `http://localhost:3000/**`.
- Pages: everything in the prototype. Seed only booked clients as client accounts (Phi Psi first); prospects stay admin-only.
- Payments v1: payment instructions (Zelle/Venmo/check text from `payment_settings`) plus an optional `pay_url` per installment — a Stripe Payment Link or hosted invoice URL pasted by admin, shown as "Pay by card or bank". Admin marks paid manually.
- Documents v1: Supabase Storage as above.
- Deploy with the repo's existing flow (`ship:dev` preview → `promote:prod`); add env vars in Vercel for Preview and Production.
- Out of v1: Stripe webhooks/auto-mark-paid, e-signature, Google Drive mirror, AI update queue.

## Accounts (owner, 2026-12-05)
- "Clients" are called **Accounts** in /admin (nav, list, account page, deal form). An account = one organization (e.g. a fraternity chapter) with many events and many logins. Table/URL names stay `clients`.
- Account page → **People with access**: "Invite to portal" (name + email → LUPFR email with a magic sign-in link, no password), each person's status (Invited · date / Active · last sign-in), **Resend** and **Remove** (confirm).
- "+ New account" and "+ New deal": contact name + email with an **Invite to portal now** checkbox.
- Every login on an account sees all of that account's events, never another account's. /client/events groups the event switcher by semester (Spring Jan–May, Summer Jun–Jul, Fall Aug–Dec): semesters with an upcoming event first (soonest first), then "Date TBD", then past semesters (most recent first).
- **Stripe bill-to:** the first person invited, unless the owner sets a per-account email (`clients.billing_email`, migration 0007).

## Stripe payments + event status (2026-12-05)

Owner build spec (phases 1–5). Scope rule: the portal holds **event status, contract value, payment schedule and
Stripe payment status only** — no vendor costs, margins, venue agreements, bank data or business/personal financials
(not in tables, UI or logs). Clients only ever read their own events; admin is the owner only; `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET` and `PORTAL_SUPABASE_SERVICE_ROLE_KEY` stay server-side (never `NEXT_PUBLIC_`).

- **Phase 1 — data model (migration `0005_stripe_payments.sql`, applied 2026-12-05).** `payment_installments` (per
  event; the spec's `deal_id` is `event_id`), `clients.stripe_customer_id`, `stripe_events` (webhook idempotency),
  `activity_log` (timeline; client-safe types only reach clients), `events.contract_status/signed_at/signed_contract_path`.
  Overdue (unpaid AND due before today, Pacific) and the per-event totals are derived in views, never stored.
  `livemode` is stored so test-mode and live Stripe data can't be confused (Production and Preview share this database).
- **Phase 2** admin installment editor / Send invoice / mark paid / void / contract upload / badges.
  **Phase 3** `/api/stripe/webhook`. **Phase 4** client payments + timeline. **Phase 5** test mode + RLS leak test.
- **Phase 4 — client progress strip (owner, 2026-12-05).** A new 4-segment strip on the client event view, data from
  `client_events` (contract status, date) + `client_installments` / `client_payment_summary`:
  - Segments, each labelled directly beneath in Space Mono 10px: **Signed · Deposit · Payments · Event**.
    Completed = bone bar; current (first not-completed) = mid-gray bar + muted label; future = dark bar + dim label.
    Signed = `contract_status = 'signed'`; Deposit = the earliest-due installment is paid; Payments = contract total > 0
    and balance 0; Event = event date has passed.
  - Replaces the status line with a **"Next step" box 16px below**: Space Mono "NEXT STEP" label, then the actual next
    action from the data — the next open installment's own label and due date ("Installment 2 due Jan 15", "Final
    payment due Feb 1"), or "Paid in full — see you Feb 6" when nothing is open. Labels always come from the data;
    never hard-code "final payment". A small **"Pay ›"** link appears when a payment is next.
  - An unsigned contract is the next step, ahead of any payment. If the next installment isn't invoiced yet, show
    "Invoice coming before [due date]" with no Pay link.
  - **Stripe first, Zelle second** (owner, 2026-12-06; replaces the 2026-12-05 "no manual payment instructions" rule):
    each unpaid installment keeps Stripe "Pay now" as the primary button; under it a collapsed **"Or pay by Zelle"**
    shows the recipient + name, amount, memo (event name — installment label) and the note, all from
    `payment_settings` (editable in /admin Settings; seeded note: "Zelle limits are set by your bank, usually
    $1,000–$5,000 per day. For larger amounts, use Pay now."). Admin "Hide Zelle above $X" (default off,
    `payment_settings.zelle_max_cents`, migration 0008): larger installments show only Pay now. Blank recipient = no
    Zelle anywhere. No other manual method (Venmo, check, bank details) on `/client`; the Overview "Next payment" box
    stays Stripe-only. Admin "Mark paid" (check / Zelle / other) stays and also works on an **invoiced** installment:
    it marks the Stripe invoice paid outside Stripe first, so its Pay link stops taking payment.
  - **Built (2026-12-05).** Strip + Next step on Overview (under the hero), Events and Payments; the box is labelled
    "Next payment" for payment steps and "Next step" for contract steps. Contract next steps: draft → "Your
    contract is being prepared"; sent → "Contract awaiting signature — your producer will send it" (no link). Paid in full after the
    event date → "Paid in full — thank you"; no installments yet → "Your payment schedule is on its way". Dates read
    "Jan 15" (year added when more than ~10 months away).
  - Payments page, per event that has a schedule or a sent/signed contract: Contracted · Paid · Balance + bar; one
    row per installment (label, amount, "Due Jan 15" / "Overdue · Nov 28" / "Paid Nov 24", then **Pay now** for
    invoiced/overdue → Stripe hosted invoice, **Receipt ↗** for paid → invoice PDF, else the status). Void rows never
    show. iPhone: label on its own line, amount · due · action beneath.
  - Signed contract: "Contract · Signed Nov 10" + **Download PDF** on Events/Payments and in Documents → Agreement,
    via `GET /api/portal/contract/[eventId]` (membership checked with the client's session, then a 60s signed URL).
  - **Signed on** (owner, 2026-12-06): the signed date is the day the admin enters, not the upload day. Upload /
    Replace PDF shows a "Signed on" date (default today, no future dates); the contract card lets the admin change it
    later without re-uploading. The client's contract row, Documents, the strip's Signed segment (date under the
    label) and the timeline's "Contract signed" entry all use it.
  - Events page also shows a **Timeline** of client-safe activity (newest first).
- **Admin payment screens — condensed layout (owner, 2026-12-05)** (`components/portal/admin/installments.tsx`,
  `.pg*` rules in `app/client/portal.css`), on `/admin/payments`, the client Payments tab and the event page's card:
  - One shared 4-column grid: [name 1fr] [collected/amount 128px, right] [due 72px, right] [status/action 104px,
    centered], 16px gap, tabular numbers. Event rows 56px (collected / contracted, next due, deal badge); installment
    rows 40px, indented 16px. Event rows only on `/admin/payments` (overdue first, then next due, then paid in full);
    single-event cards name the event in their header instead.
  - One summary line instead of stat cards: "Contracted · Paid · Balance (· Overdue N)"; label/value pairs never break.
  - Due column: each row's own due date ("Jan 15"; "Mar ’28" when ~11+ months out; "TBD" if none). Paid rows show
    the paid date, muted ("—" for legacy rows without one). **Invoiced rows show Stripe's invoice due date, and
    overdue is judged against it while the invoice is open** (owner, 2026-12-05; `invoice_due_date`, migration 0006);
    the ⋯ details keep the scheduled date ("Originally due Nov 28"). Uninvoiced rows use their scheduled date. The
    client schedule (Phase 4) shows the same effective date.
  - Only the next unpaid installment has an action: **Send invoice** (filled when it has a due date, outlined when
    the due date is missing), then **Invoice ↗** (Stripe hosted invoice) once invoiced. Never "Pay" in `/admin`.
    Other rows show their status. Edit / Mark paid / Delete (and invoice links) live in each row's "⋯" menu.
  - "⋯" sheet (owner, 2026-12-05), in this order: details (incl. "Originally due …"), invoice links, **Edit**
    ("Save changes"), **Mark paid** (method, date, amount; "Mark paid"), **Void** and **Delete**, each needing a
    confirm tick. Void on a never-invoiced row is local (kept as Void, out of the balance); on an invoiced row it
    voids in Stripe too, and that is the only action there. Paid rows are read-only. Every admin sheet has an opaque
    backdrop.
  - **All portal primary buttons are flat bone** (`#F3EFE6` on dark ink, cream hover; no gradient, no glow), owner
    2026-12-05: `.btn.pri` / `.btn.au` (Send invoice, + Add installment, + New deal, sheet Save/Mark paid, client
    Mark done) and the sign-in buttons (`portalPrimaryButtonClass` on /client/login + confirm; /admin/login).
    Brass stays only on non-button accents (progress bars, done steps, toasts, toggles). On iPhone,
    "+ Add installment" remains a text link.
  - Paid rows sort by their paid day when they have no due date; ties break by creation time, then id.
  - iPhone: name on its own line, amount / due / status below; "+ Add installment" is a text link at the card bottom.
- **Admin Send invoice rules (owner, 2026-12-05):** an installment needs a due date before it can be invoiced (the
  admin is asked for one); if its due date has already passed, the new invoice is due in 7 days (`days_until_due: 7`)
  and the scheduled due date is unchanged (the invoice's own due date is stored as `invoice_due_date`).
- **Later:** drop the legacy per-client `payments` table (after promotion, re-syncing rows first); a separate
  Supabase project for Preview; email-driven suggested updates; e-sign webhooks.
