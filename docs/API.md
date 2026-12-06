# API

**Scope.** The app exposes public HTTP APIs used by the marketing front-end (`contact`, `newsletter`, `phone-list`, `telemetry`) plus operator auth / ops under `/admin/api/*`. No public API versioning or external contract.

**External links.** Public CTA destinations live in `lib/links.ts`. `LINKS.scheduleCall` points to the current Google Calendar booking page (`https://calendar.app.google/85eJL1R8euGnsjbw9`), and the reusable Schedule a call button reads from that single source of truth.

**Event CTAs.** Event detail pages read `ticketLink`, `ticketLabel`, and optional `ticketStatus` from `data/events.yml`. `ticketStatus: tbd` renders the same event CTA as a disabled “link TBD” button instead of an outbound link.

---

## POST /api/contact

**Purpose.** Submit contact form; send email via Resend to `will@lupfr.com` (`CONTACT_FORM_TO_EMAIL` in `lib/resend.ts`). This recipient is not overridden by `RESEND_TO_EMAIL`, so contact leads always reach the same inbox.

**Request.** `Content-Type: application/json`. Body (all strings except where noted):

| Field        | Required | Description                    |
|-------------|----------|--------------------------------|
| inquiryType | Yes      | Type of inquiry                |
| name        | Yes      | Sender name                    |
| email       | Yes      | Sender email                   |
| company     | No       | Company name                   |
| budget      | No       | Budget / range                 |
| message     | Yes      | Message body                   |

**Responses.**

- `200`: `{ "success": true, "id": "<resend-id>" }`
- `400`: Invalid JSON or missing required fields → `{ "error": "..." }`
- `429`: Too many requests from one client in a short window → `{ "error": "Too many requests. Please try again shortly." }`
- `500`: Resend not configured (missing `RESEND_API_KEY`) → `{ "error": "..." }`
- `502`: Resend send failed → `{ "error": "..." }`

---

## POST /api/newsletter

**Purpose.** Newsletter signup: notify internal inbox and send welcome email to subscriber via Resend. The welcome email is sent **from `LUPFR Entertainment <events@lupfr.com>`** (`NEWSLETTER_WELCOME_FROM_EMAIL`), a real mailbox, so subscriber replies reach LUPFR; the internal notification uses the site sender below with `replyTo` = the subscriber.

**Request.** `Content-Type: application/json`. Body:

| Field | Required | Description   |
|-------|----------|---------------|
| email | Yes      | Subscriber email |

**Responses.**

- `200`: `{ "success": true, "id": "<resend-id>" }`
- `400`: Invalid JSON or missing/invalid email → `{ "error": "Email is required" }` (or similar)
- `429`: Too many requests from one client in a short window → `{ "error": "Too many requests. Please try again shortly." }`
- `500`: Resend not configured → `{ "error": "..." }`
- `502`: Resend send failed (internal and/or welcome) → `{ "error": "..." }`

---

**Internal.** Resend client: `lib/resend.ts` (`getResendClient()`). Contact `to`: `CONTACT_FORM_TO_EMAIL` (`will@lupfr.com`). Newsletter internal notification `to`: `RESEND_TO_EMAIL` (env override optional; default `will@lupfr.com`). Sender (`RESEND_FROM_EMAIL`): `LUPFR Entertainment <hello@lupfr.com>` (verified domain in Resend) for the contact-form lead and the newsletter internal notification, both of which set `replyTo` to the visitor. `hello@lupfr.com` is **not** a mailbox, so anything subscriber-facing must not send from it; the newsletter welcome email uses `NEWSLETTER_WELCOME_FROM_EMAIL` (`events@lupfr.com`).

---

## POST /api/phone-list

**Purpose.** Capture visitor contact-list signup from popup/footer/contact sections and append to Google Sheets via webhook.

**Request.** `Content-Type: application/json`. Body:

| Field | Required | Description |
|-------|----------|-------------|
| name  | Yes      | Visitor name |
| email | No       | Omitted if not collected; if present, validated as email |
| phone | No*      | Visitor phone number (`10-15` digits, symbols allowed) |

At least one of `email` or `phone` must be present. The site popup collects **name + phone** only. Footer/contact sections may still collect email and/or phone.

Phone numbers are validated with a permissive phone pattern. Emails, when present, use a standard email format pattern.

**Responses.**

- `200`: `{ "success": true }`
- `400`: Invalid JSON, missing `name`, missing both `email` and `phone`, or invalid email/phone format → `{ "error": "..." }`
- `429`: Too many requests from one client in a short window → `{ "error": "Too many requests. Please try again shortly." }`
- `500`: Google Sheets webhook not configured (`GOOGLE_SHEETS_WEBHOOK_URL` missing) → `{ "error": "..." }`
- `502`: Webhook network failure or non-OK webhook response → `{ "error": "...", "upstreamStatus"?: number }` (`upstreamStatus` is the Google endpoint’s HTTP status when the webhook returned a non-2xx response)

**Internal.** Route forwards `{ name, email, phone, source, page, userAgent, submittedAt }` and, when `GOOGLE_SHEETS_SECRET` is configured, `secret` to `GOOGLE_SHEETS_WEBHOOK_URL` with `POST` and body JSON using `Content-Type: text/plain;charset=utf-8` (see `docs/DEPLOYMENT.md`). After Sheets accepts the lead, the route **best-effort dual-writes** the same fields to Supabase `contacts` when `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are set — Supabase failures never change the success response.

---

## POST /api/telemetry

**Purpose.** Consent-gated first-party product analytics for the operator portal (page impressions + key CTA clicks). Public ingest — **not** under `/admin` (admin session cookies use `Path=/admin` on apex). Client `SiteTelemetry` only fires after cookie consent.

**Request.** `Content-Type: application/json`. Body:

| Field | Required | Description |
|-------|----------|-------------|
| eventName | Yes | `page_impression` \| `cta_click` |
| path | Yes | Pathname starting with `/` (max 500) |
| href | No | Link target for CTA clicks |
| label | No | CTA label |
| meta | No | Flat string map (small keys/values) |

**Responses.**

- `200`: `{ "success": true }`
- `400`: Invalid JSON / unsupported event / bad path
- `429`: Rate limit (60/min/IP, best-effort)
- `503`: Supabase not configured
- `502`: Supabase insert failed

---

## GET /api/portal/contract/[eventId]

**Purpose.** A signed-in portal client downloads their signed contract PDF (Phase 4). Code: `app/api/portal/contract/[eventId]/route.ts`.

- **Auth.** The portal session cookie. The event must be visible to the caller in `client_events` (RLS: one of their own events) with `has_signed_contract = true`. Checked with the caller's session **before** any service-role access.
- `303`: redirect to a 60-second Supabase Storage signed URL for that event's PDF (`Cache-Control: no-store`, `Referrer-Policy: no-referrer`).
- `404`: not signed in, not a UUID, not the caller's event, no signed contract, portal not configured, or signing failed (no hint which).
- No body, no writes. The storage path itself is never returned in a page.

---

## POST /api/stripe/webhook

**Purpose.** Stripe → client portal payment status (Phase 3). Code: `app/api/stripe/webhook/route.ts`, `lib/portal/stripe-webhook.ts`.

**Auth.** Stripe signature only: the `Stripe-Signature` header is verified over the **raw** body with `STRIPE_WEBHOOK_SECRET` (`constructEventAsync`) before anything else. Body limit 1 MB. Uses the portal service role server-side.

**Events.**

| Stripe event | Effect (only on the installment that already carries this invoice id) |
|---|---|
| `invoice.finalized`, `invoice.sent` | stays `invoiced`; refresh hosted/PDF URLs and `invoice_due_date` |
| `invoice.paid` | `invoiced` → `paid`, `paid_at`, `amount_paid_cents`; client-safe "Payment received: {label}" |
| `invoice.payment_failed` | stays `invoiced`; admin-only `payment.failed` |
| `invoice.voided`, `invoice.marked_uncollectible` | `invoiced` → `void`; admin-only `invoice.voided` |
| `charge.refunded` | full: `paid` → `refunded` + client-safe "Payment refunded: {label}"; partial: admin-only `payment.partial_refund` |

Installment lookup: `metadata.installment_id`, else `stripe_invoice_id`. Rows not yet claimed by Send invoice are never changed (`invoice.paid` for one → `500`, so Stripe retries). Event and row `livemode` must match this server's Stripe mode.

**Idempotency.** `event.id` is inserted into `stripe_events` first; a repeat delivery is a no-op. If handling fails, the id is released and the response is `500` so Stripe retries.

**Responses.** Never echo the payload.

- `200`: `{ "received": true, "result": "handled" | "duplicate" | "ignored" }` (ignored = unhandled type, other Stripe mode, or not a portal invoice)
- `400`: missing or invalid signature
- `413`: body over 1 MB
- `500`: `{ "received": true, "result": "retry" }` (Stripe retries)
- `503`: `STRIPE_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY` or the portal service role not configured (Stripe retries)

---

## POST /admin/api/login

**Purpose.** Authenticate the shared operator credential and set the `lupfr_admin_session` cookie. Used only by `/admin/login`.

**Request.** `Content-Type: application/json`. Body:

| Field | Required | Description |
|-------|----------|-------------|
| username | Yes | Operator username (default env `ADMIN_USERNAME` = `will@lupfr.com`) |
| password | Yes | Shared `ADMIN_PASSWORD` (env only; never commit) |
| code | When `ADMIN_TOTP_SECRET` is set | 6-digit authenticator code (RFC 6238, ±30 s). A used code can't be reused. |

**Responses.**

- `200`: `{ "success": true }` + `Set-Cookie: lupfr_admin_session=…` (HttpOnly, SameSite=Lax, `Path=/admin` on apex / `Path=/` on `admin.*` hosts, Secure on Vercel/prod, Max-Age 12h)
- `400`: Invalid JSON → `{ "error": "Invalid credentials." }`
- `401`: Wrong username/password, or missing/wrong/replayed `code` → `{ "error": "Invalid credentials." }` (generic; no enumeration; a malformed `ADMIN_TOTP_SECRET` fails closed)
- `429`: More than 5 attempts / 15 minutes / IP → rate-limit error body
- `503`: Missing `ADMIN_PASSWORD` or `ADMIN_SESSION_SECRET` (fail-closed) → `{ "error": "Admin portal is unavailable." }`

**Internal.** Credential check + HMAC session in `lib/admin-auth.ts`. Rate limit via `lib/rate-limit.ts` scope `admin-login` — **best-effort on Vercel** (in-memory per isolate; not a global shared counter across instances).

---

## POST /admin/api/logout

**Purpose.** Clear the operator session cookie.

**Responses.**

- `200`: `{ "success": true }` + `Set-Cookie` clearing `lupfr_admin_session` (`Max-Age=0`)

---

## Client portal auth (`/client/*`)

Pages and handlers on the primary host. Every response carries `X-Robots-Tag: noindex, nofollow, noarchive` and is uncached (`private, no-store`). Details: `docs/ARCHITECTURE.md` → "Client portal: auth".

**`/client/login` (server action `requestMagicLinkAction`).** Form field `email`. Invite-only magic link (`shouldCreateUser: false`) to `<origin>/client/auth/confirm`.
- Valid email → always "Check your email" (same answer for unknown addresses).
- Invalid email → "Enter a valid email address."; more than 5 requests / 15 min / IP or 3 / 15 min / email → "Too many sign-in requests…"; portal env missing → "The client portal is unavailable right now."

**`GET /client/auth/confirm?token_hash=…&type=email|magiclink|invite`.** Renders a "Continue to portal" form. Never verifies the token. Missing/invalid params → redirect to `/client/login?error=link`.

**`POST /client/auth/verify`.** Form fields `token_hash`, `type`.
- `403`: `Origin` missing or not this host (login-CSRF guard)
- `303 → /client`: token verified, session cookies set (httpOnly, SameSite=Lax, Secure in production)
- `303 → /client/login?error=link`: invalid, expired (15 min) or already used token

**`POST /client/auth/signout`.** Signs out locally, clears `sb-fdkmdaroowygygbsxues-auth-token*`, `303 → /client/login`.

### Client portal server actions (`app/client/(authed)/actions.ts`)

Next.js server actions, callable only with a portal session cookie. Each validates its input (`lib/portal/actions-input.ts`), calls a `security definer` RPC **as the signed-in user** (membership is re-checked in Postgres) and revalidates `/client`. Invalid input or an RPC refusal changes nothing.
- `toggleTodoAction(id)` → `portal_toggle_todo`: only `owner='client'` to-dos of the user's clients.
- `postMessageAction(prev, form{client_id, text})` → `portal_post_message`. Text is trimmed, CRLF normalised, 1–4000 chars. Returns `{status: "ok" | "error", message?}`.
- `requestServiceAction(form{event_id, service_id, tier})` → `portal_request_service` (tier `starter|elevated|premium`; re-requesting switches the tier).
- `removeServiceRequestAction(form{id})` → `portal_remove_service_request` (status `requested` → `removed`; confirmed requests can't be removed).
- `selectClientAction(form{client_id})`: sets the httpOnly `portal_client` cookie (path `/client`, 180 days) and redirects to `/client`. The id is honoured only if the user is a member of that client.

---

## GET /admin/api/export/:resource

**Purpose.** Authenticated CSV download of read-only site content (events, artists, services, brands, partners). Built from generated JSON helpers in `lib/admin-export.ts`. Lead/contacts CSV is a separate route (`GET /admin/api/contacts/export`).

**Auth.** Requires valid `lupfr_admin_session` cookie.

**Resources.** `events` | `artists` | `services` | `brands` | `partners`

**Responses.**

- `200`: `text/csv` attachment (`Content-Disposition: attachment; filename="lupfr-<resource>-YYYY-MM-DD.csv"`)
- `401`: Missing/invalid session → `{ "error": "Unauthorized." }`
- `404`: Unknown resource → `{ "error": "Unknown export resource." }`
- `503`: Admin env not configured → `{ "error": "Admin portal is unavailable." }`

---

## GET /admin/api/analytics

**Purpose.** Authenticated JSON for in-portal traffic charts from the **Vercel Web Analytics API** (`lib/vercel-web-analytics.ts`). Returns real series only; when token/project env is missing, `{ configured: false, daily: [], totals: { pageviews: 0, visitors: 0 } }` — never fabricated traffic.

**Auth.** Requires valid `lupfr_admin_session` cookie.

**Env.** `LUPFR_VERCEL_API_TOKEN`, `LUPFR_VERCEL_PROJECT_ID`, optional `LUPFR_VERCEL_TEAM_ID`.

**Responses.** `200` JSON (`configured`, `daily`, `topPaths`, `totals`, `since`, `until`, optional `error`); `401` / `503` as other admin APIs.

---

## GET /admin/api/contacts

**Purpose.** Authenticated JSON list of dual-written phone-list contacts from Supabase (newest first). Includes optional `sheetUrl` from `ADMIN_CONTACTS_SHEET_URL`.

**Auth.** Requires valid `lupfr_admin_session` cookie.

**Responses.** `200` `{ configured, contacts, sheetUrl, error? }`; `401` / `503` as other admin APIs.

---

## GET /admin/api/contacts/export

**Purpose.** Authenticated CSV of Supabase contacts.

**Responses.** `200` `text/csv`; `401`; `503` when Supabase unset / admin unset.

---

## GET /admin/api/telemetry

**Purpose.** Authenticated recent first-party telemetry events + simple `byName` counts for Recharts.

**Auth.** Requires valid `lupfr_admin_session` cookie.

**Responses.** `200` `{ configured, events, byName, error? }`; `401` / `503` as other admin APIs.

## Portal admin server actions (`/admin`, step 4)

Not public HTTP APIs: Next.js server actions in `app/admin/(authed)/(portal)/actions.ts`, called by the `/admin` portal pages. Each one re-checks the admin session first (a replay without a valid `lupfr_admin_session` changes nothing), validates `FormData`, writes through the portal service-role client and records an `audit_log` row. They return `{ ok: true, message?, redirectTo? }` or `{ ok: false, error }`.

| Area | Actions |
|------|---------|
| Clients + members | `createClientAction`, `updateClientAction`, `addMemberAction` (invite / link + email; 20/hour), `removeMemberAction` |
| Events | `createEventAction` (+ `event_private`), `updateEventAction`, `deleteEventAction` (`confirm` must be `DELETE`), `cycleStepAction`, `setRequestStatusAction` |
| To-dos | `addTodoAction` (owner, optional `client_label`), `toggleTodoAdminAction`, `deleteTodoAction` |
| Payments (installments) | `addInstallmentAction`, `updateInstallmentAction`, `deleteInstallmentAction`, `markInstallmentPaidAction` (check / Zelle / other; scheduled rows only, guarded in the DB) |
| Stripe | `sendInvoiceAction` (bill-to email + required due date; 30/hour), `voidInvoiceAction` (invoiced rows: Stripe + local, refused if paid in Stripe; never-invoiced scheduled rows: local only, same DB guard as edit/delete) |
| Contract | `createContractUploadAction` (one-time signed upload target), `confirmContractUploadAction` (PDF in `client-docs/{client_id}/agreement/` → contract signed) |
| Messages | `postAdminMessageAction` (`author_role='lupfr'`, null `author_id`) |
| Documents | `addDocumentLinkAction` (https only; category agreement/shared/internal), `setDocumentStatusAction` (agreements), `deleteDocumentAction` |
| Settings | `setShowPricesAction` |
