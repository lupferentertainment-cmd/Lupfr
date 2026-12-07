# Deployment

**Repository `docs/` vs production site.** The Markdown specs under `docs/` are versioned in **Git** for maintainers; they are **not** exposed as public pages. Vercel only ships the Next.js app: there is no `app/docs` or `public/docs` route. Any request to `/docs` or other blocked doc-like paths is answered with **404** by `proxy.ts` (and blocked in `public/robots.txt`). Keep the GitHub repo private if spec content must not be public outside the team.

## Two environments (staging `dev` → production `main`)

Lean, two-environment model so updates are validated on a staging URL before they reach **lupfr.com**. No third environment, no extra services.

| Branch | Vercel environment | URL | When it deploys |
| --- | --- | --- | --- |
| `dev` | **Preview (staging)** | https://lupfr-git-dev-lupferentertainment-5199s-projects.vercel.app | every push to `dev` |
| `main` | **Production** | lupfr.com | only when `dev` is promoted to `main` |

How it works: `main` is the Vercel **Production Branch** (unchanged). Vercel automatically builds a **Preview deployment** for every other branch, so the `dev` branch is your staging environment for free — there is nothing to crash on production while testing.

**Daily flow:**

1. Do your work on any local branch (including local `main`). Commit normally — the pre-commit hook runs `bun run test`.
2. `bun run ship:dev` — runs the full gate, then **force-pushes HEAD to `origin/dev`**; Vercel builds the staging Preview. `dev` is staging-only and is always overwritten with whatever is ready; divergence from `origin/dev` is not an error. Find the Preview URL in the Vercel project **Deployments** tab (the `dev` branch entry).
3. Open that Preview URL and review the change.
4. When it looks right: `bun run promote:prod` — requires local HEAD to be the exact `origin/dev` commit, **re-runs the canonical full gate (`bun run test`)** against it, then fast-forwards `origin/main` to that validated commit; Vercel deploys production. The script prints the exact commits and asks you to type `yes`. It never force-pushes `main`, so production history is safe.

**Rule:** nothing goes to `origin/main` (production) without first passing through `origin/dev` (staging Preview), a human review step, and a green `bun run test` run on the exact promoted commit. Both deploy paths run the identical full gate: `ship:dev` before staging, `promote:prod` before production. `ship:dev` may be run as many times as needed; `promote:prod` is the gate.

**Preview environment variables.** Make sure the required secrets exist for the **Preview** scope as well as Production (see Environment below), otherwise the `dev` preview's API routes return 500. Internal maintainers can run `bun run _vercel:env:check` when auditing Vercel secrets.

**Preview SEO / Lighthouse.** The branch Preview URL can be protected by Vercel Authentication. A protected Preview returns `401` with `X-Robots-Tag: noindex` before the Next.js app runs, so Lighthouse reports **“Page is blocked from indexing”** even though the app metadata is `index, follow`. For public SEO scoring, audit **`https://lupfr.com`** after `bun run promote:prod`. For a staging audit, create a Vercel **Shareable Link** or enable **Protection Bypass for Automation** and pass `x-vercel-protection-bypass` as a header/query parameter; do not hardcode the bypass secret in repo files.

**Platform.** Vercel. Pushes to `main` trigger automatic deployment. Build command uses Bun: install and `package.json` scripts run under Bun. Vercel's `installCommand` is **`bun install`** and `buildCommand` is **`LUPFR_SKIP_BROWSER_CHECK=1 bun run test && bun run _build`** — Vitest coverage, typecheck, production build, route crawl, and asset crawl run inside the Vercel build so a red gate blocks the deployment (owner request 2026-07-22). **Playwright browser crawls are skipped on Vercel only:** the build sandbox cannot install Chromium system libraries (`playwright install --with-deps` fails; chromium-only then fails at launch with missing `libnspr4.so`). Local pre-commit, `ship:dev`, `promote:prod`, and GitHub Actions still run the full Playwright suite. Internal `_build` plumbing runs data generation, strict TypeScript validation, cleanup, and `bunx --bun next build` (default **Turbopack**) so the **Next.js CLI** runs on **Bun**. The build previously pinned `--webpack` to avoid Turbopack-only client-reference manifest gaps on dynamic App Router routes; on Next 16.1.6 the webpack fallback bundles Next devtools-overlay code into the production root JS (~362 KB gzip vs ~129 KB with Turbopack — a mobile-performance regression), the manifest gap no longer reproduces, and the full gate (dynamic-route smoke, asset crawl, console crawl against `next start`) passes on the Turbopack build. The `EmptyPagesManifestPlugin` webpack guard in `next.config.mjs` is retained for any explicit `--webpack` build.

**Local dev:** If `next dev` returns **500** with `ENOENT` on `.next/dev/routes-manifest.json` (or other missing files under `.next/dev`), restart `bun run dev`. Startup runs `scripts/prepare-dev-cache.mjs`, which removes only the incomplete `.next/dev` cache so Next can rebuild it. `bun run test` and `bun run smoke` use isolated `.next-ci/<run>` output and refuse to start the production build while dev is active, so they no longer delete or race the dev server cache.

**Vercel project (dashboard).** [lupfr — Vercel](https://vercel.com/lupferentertainment-5199s-projects/lupfr) (`lupferentertainment-5199s-projects` / `lupfr`).

**SEA // SIDE microsite — decommissioned (owner decision 2026-07-08).** SEA // SIDE now lives at its own domain and Vercel project, **`seaside.la`** (project `seaside-lupfr`, source repo `~/dev/lupfr-seaside`). The old microsite hosted in this repo is retired: `proxy.ts` **308-redirects** the legacy prod host `seaside.lupfr.com` (and `seaside.localhost` for local dev) — and the primary-host `/seaside` page route — to `https://seaside.la/`, so old links and search ranking transfer to the new site. **Keep `seaside.lupfr.com` attached to the lupfr project** so the redirect fires; detaching it would return `DEPLOYMENT_NOT_FOUND` instead of a clean 308. **The old staging host `dev.seaside.lupfr.com` is retired (owner decision 2026-07-08)** — staging now lives at **`dev.seaside.la`** on the seaside project; it was dropped from `SEASIDE_HOSTS` in `proxy.ts`. **Detach `dev.seaside.lupfr.com` from the lupfr Vercel project** (Settings → Domains) so it no longer serves the main site. The `app/seaside` page + `components/seaside/*` code and `public/seaside/*` assets are retained (still unit-tested) but no longer publicly routed; full code/asset removal is a follow-up. `/seaside` is excluded from `app/sitemap.ts`. **History (pre-2026-07-08):** `seaside.lupfr.com` (prod) and `dev.seaside.lupfr.com` (pinned to the `dev` branch) served the in-repo microsite via a host rewrite to `app/seaside`, promoted staging→prod via `bun run promote:prod`; Vercel Authentication gated the `dev.*` hosts while production stayed public.

**Link local folder ↔ Vercel project (CLI).** After [`vercel login`](https://vercel.com/docs/cli#login), from the repo root (non-interactive): `vercel link --project lupfr --yes --non-interactive --scope lupferentertainment-5199s-projects`. This creates a local `.vercel/project.json` (gitignored) so `vercel env pull`, deploy commands, and previews target this project. It does not replace **Git** connection in the dashboard.

**Connect Git for automatic deploys.** In the [project on Vercel](https://vercel.com/lupferentertainment-5199s-projects/lupfr), open **Settings → Git**. Connect **this** repository and default production branch (e.g. `main`) so each push runs a new deployment. If the overview shows “Connect Git Repository,” complete that flow (authorize the Git provider, pick the repo, confirm). Until Git is connected, you can still deploy with `vercel` / **Deployments → Deploy** from the CLI or dashboard, but there is no push-to-deploy.

**Environment.**

- **Required:** `RESEND_API_KEY` – Resend API key with send permission. Without it, contact and newsletter API routes return 500. Also sends the client-portal message forward (2026-12-07) from `LUPFR Portal <portal@lupfr.com>` to `events@lupfr.com`: any address on the verified `lupfr.com` domain can send at no extra cost, and `portal@` needs no mailbox (send-only, no reply-to). Without the key the forward is skipped (logged); client messages still post.
- **Required:** `GOOGLE_SHEETS_WEBHOOK_URL` – full Google Apps **Web app** deployment URL (the string in **Deploy → Manage deployments →** copy **Web app** URL: `https://script.google.com/macros/s/…/exec` or the current Google URL for your deployment). Set this name in Vercel (not `GOOGLE_SCRIPT_URL`); the Next.js app reads `GOOGLE_SHEETS_WEBHOOK_URL` only. Without it, `/api/phone-list` returns 500.
- **Optional:** `GOOGLE_SHEETS_SECRET` – If your Apps Script checks a shared key, set this; the app adds the secret to the webhook JSON (default key `secret`). Override the JSON property name with **`GOOGLE_SHEETS_SECRET_FIELD`** if your `doPost` reads a different key (e.g. `webhookToken`). If the script enforces a secret and the env is missing in the environment that `next dev` loads (see **`.env.local`**, not only `.env.production.local`), the script may return 401 and `/api/phone-list` will return 502 with `upstreamStatus: 401`.
- **Optional:** `RESEND_TO_EMAIL` – Override recipient for **newsletter internal notifications** only (default: `will@lupfr.com`). Contact form submissions always go to `will@lupfr.com` via `CONTACT_FORM_TO_EMAIL`.
- **Required for admin portal:** `ADMIN_PASSWORD` – shared operator password (env only; never commit). Without it (or without `ADMIN_SESSION_SECRET`), `/admin` fail-closes (login API **503**).
- **Required for admin portal:** `ADMIN_SESSION_SECRET` – ≥32 UTF-8 bytes of random secret used to HMAC-sign `lupfr_admin_session`. Shorter values fail-closed (login **503**), same as missing.
- **Optional:** `ADMIN_USERNAME` – defaults to `will@lupfr.com` when unset.
- **Recommended (admin 2FA):** `ADMIN_TOTP_SECRET` – base32 TOTP secret (≥16 bytes). Once set, `/admin` login also needs the 6-digit authenticator code; a malformed value fails closed. Create it with `bun scripts/admin-totp-setup.mjs` **in your own terminal** (it shows the setup key; never paste it into chat or an AI tool), then `bun scripts/admin-totp-setup.mjs --vercel` copies it to Production + Preview without printing it. Redeploy afterwards.
- **Local only, never on Vercel:** `PORTAL_INVITE_DRY_RUN=1` – portal admin "Add member" creates the user without sending an email (used by `scripts/verify-portal-admin.mjs`). Ignored on Vercel and in production builds.
- **Optional:** `ADMIN_CONTACTS_SHEET_URL` – browser URL for the Google Sheet that stores phone-list / contacts (source of record). Shown as CTA + iframe embed on `/admin`. Distinct from `GOOGLE_SHEETS_WEBHOOK_URL` (Apps Script `/exec` webhook — not a spreadsheet link).
- **Optional (in-admin Vercel traffic):** `LUPFR_VERCEL_API_TOKEN` – Vercel access token that can query Web Analytics for the Lupfr project. Pair with `LUPFR_VERCEL_PROJECT_ID` and `LUPFR_VERCEL_TEAM_ID`. **Do not** name these `VERCEL_PROJECT_ID` / `VERCEL_ORG_ID` — those collide with the Vercel CLI.
- **Optional (contacts + telemetry store):** `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` – server-only. Enables phone-list dual-write, `POST /api/telemetry`, and admin contacts/telemetry panels. Create project + tables (`contacts`, `telemetry_events`) once; RLS enabled with no public policies (service role only).
- **Client portal (separate Supabase project `fdkmdaroowygygbsxues`; never reuse `SUPABASE_*`):** set these four in Vercel **Preview + Production**:
  - `PORTAL_SUPABASE_URL`: server
  - `NEXT_PUBLIC_PORTAL_SUPABASE_URL`: browser, same value
  - `NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY`: browser, limited by RLS
  - `PORTAL_SUPABASE_SERVICE_ROLE_KEY`: server only, never imported into client components

  `PORTAL_SUPABASE_DB_URL` (the Postgres Session pooler URI) is **local-only**, used by `bun scripts/portal-db.mjs`. Never add it to Vercel.
- **Client portal Stripe (admin Send invoice / Void):** `STRIPE_SECRET_KEY` – server only (`lib/portal/stripe.ts`), stored as a Vercel **Secret**, never `NEXT_PUBLIC_`. Use a **test** key (`sk_test_…`) in `.env.local` and Preview. A live key is refused unless `VERCEL_ENV=production` (Production and Preview share the portal database, and every stored Stripe id carries `livemode`). Unset → Send invoice shows "Stripe isn't configured"; everything else works. The Stripe account needs **card** and **ACH Direct Debit (us_bank_account)** enabled.
- **Client portal Stripe webhook:** `STRIPE_WEBHOOK_SECRET` – server only, Vercel **Secret**; the signing secret (`whsec_…`) of the Stripe endpoint that delivers to that deployment's `/api/stripe/webhook`. Unset → the route answers 503 and Stripe keeps retrying (up to 3 days). Setup:
  - **Preview (test mode):** in Stripe **test mode** → Developers → Webhooks → Add endpoint. URL: the stable `dev` branch Preview URL + `/api/stripe/webhook`. If Vercel Authentication protects Previews, Stripe can't get through: create a *Protection Bypass for Automation* secret (Vercel → Project → Settings → Deployment Protection) and append `?x-vercel-protection-bypass=<secret>` to the endpoint URL. Events: `invoice.finalized`, `invoice.sent`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`, `charge.refunded`. Put its signing secret in Vercel **Preview** as `STRIPE_WEBHOOK_SECRET`, together with the test `STRIPE_SECRET_KEY`.
  - **Production (live mode), at promotion only:** the same endpoint in Stripe **live mode** at `https://lupfr.com/api/stripe/webhook` (same events), its signing secret + the live `STRIPE_SECRET_KEY` in Vercel **Production**.
  - **Local:** `stripe listen --forward-to localhost:3000/api/stripe/webhook` prints a `whsec_…` for `.env.local`; or run `scripts/verify-portal-webhook.mjs` with any local secret (docs/TESTING.md).
  - Both modes write the one shared portal database; the handler ignores events whose `livemode` doesn't match the server's key, and rows whose `livemode` doesn't match the event.

**Operator entry.** Primary URL: **`https://admin.lupfr.com`** (attach the hostname in Vercel Domains after Preview OK). `proxy.ts` rewrites `admin.lupfr.com` / `admin.localhost` onto `/admin` (same pattern as the blog host). Apex path **`/admin`** also works on Preview and production. Cookie path strategy: **`Path=/admin` on apex hosts**; **`Path=/` on `admin.*` hosts** so the session is sent for rewritten paths like `/login` on the dedicated host.

Set in Vercel: Project → Settings → Environment Variables.

Verify required vars in Vercel with:

1. `bun run _vercel:env:check`

If missing, add each variable interactively:

1. `vercel env add GOOGLE_SHEETS_WEBHOOK_URL preview`
2. `vercel env add GOOGLE_SHEETS_WEBHOOK_URL production`
3. `vercel env add RESEND_API_KEY preview`
4. `vercel env add RESEND_API_KEY production`
5. `vercel env add ADMIN_PASSWORD preview` (and production)
6. `vercel env add ADMIN_SESSION_SECRET preview` (and production)
7. `vercel env add ADMIN_CONTACTS_SHEET_URL preview` (and production) — paste the Sheet URL Will opens for contacts
8. `vercel env add LUPFR_VERCEL_API_TOKEN preview` (and production)
9. `vercel env add LUPFR_VERCEL_PROJECT_ID preview` (and production)
10. `vercel env add LUPFR_VERCEL_TEAM_ID preview` (and production)
11. `vercel env add SUPABASE_URL preview` (and production)
12. `vercel env add SUPABASE_SERVICE_ROLE_KEY preview` (and production)
13. `vercel env add PORTAL_SUPABASE_URL preview` (and production)
14. `vercel env add NEXT_PUBLIC_PORTAL_SUPABASE_URL preview` (and production)
15. `vercel env add NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY preview` (and production)
16. `vercel env add PORTAL_SUPABASE_SERVICE_ROLE_KEY preview` (and production)
17. `bun scripts/admin-totp-setup.mjs --vercel` (copies `ADMIN_TOTP_SECRET` from `.env.local` to production + preview)

Vercel CLI ≥ 68 needs `--environment <production|preview>` (a bare positional environment is not applied to Preview). Pipe the value on stdin (`… | vercel env add NAME --environment preview --force --yes`) so it never lands in shell history. Store server secrets as **Secret** (`--sensitive`); the two `NEXT_PUBLIC_PORTAL_*` values ship in the browser bundle and Vercel rejects them as Secret, so they are **Config** (`--no-sensitive`). Never add `PORTAL_SUPABASE_DB_URL` or `PORTAL_INVITE_DRY_RUN` to Vercel.

**Supabase one-time setup (if creating a new project).** Dashboard → New project → run SQL for `contacts` + `telemetry_events` (see `lib/supabase-server.ts` / ops notes in CHANGELOG). Copy Project URL + `service_role` key into Vercel Preview + Production. Historical Sheet rows are not auto-imported — paste `ADMIN_CONTACTS_SHEET_URL` for legacy viewing.

**Client portal database (project `fdkmdaroowygygbsxues`).** Schema changes ship as numbered files in `supabase/migrations/`. Apply them from a developer machine, never from Vercel builds:
1. Put the Session pooler URI in `.env.local` as `PORTAL_SUPABASE_DB_URL`.
2. `bun scripts/portal-db.mjs migrate` applies pending files, each in its own transaction. It refuses any other project ref.
3. `bun scripts/portal-db.mjs seed` is idempotent and loads the catalog plus the gitignored local leads.
4. `bun scripts/verify-portal-rls.mjs` must pass before any portal deploy. Also run `bun scripts/verify-portal-pages.mjs` against a local dev server (never against a deployed URL; the script refuses non-localhost).

Apply migrations **before** pushing code that depends on them.

**Client portal auth (portal project dashboard, one-time).** Required before magic links work outside the local verify script:
1. **Authentication → URL Configuration.** Site URL `https://lupfr.com`. Redirect URLs: `https://lupfr.com/**`, `http://localhost:3000/**`, and the Vercel preview pattern `https://*-<team-slug>.vercel.app/**`. A redirect URL not on this list is replaced by the Site URL, which breaks the link.
2. **Authentication → Emails → SMTP Settings** (custom SMTP via Resend): host `smtp.resend.com`, port `465`, username `resend`, password = a **dedicated send-only Resend API key** for `lupfr.com` (not `RESEND_API_KEY`, so either can be revoked alone), sender **`events@lupfr.com`** (a real mailbox, so replies reach LUPFR; `hello@lupfr.com` is not a mailbox), sender name `LUPFR Entertainment`.
3. **Authentication → Emails → Templates → Magic Link.** Subject `Your LUPFR client portal sign-in link`; body = **`supabase/templates/magic_link.html`** pasted in full (the repo copy is the source of truth; keep it short — a truncated paste fails every send with `html/template … ends in a non-text context`, surfaced only as a 500 "Error sending magic link email"). The link must be `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email` (not `{{ .ConfirmationURL }}`); the contact line points to `events@lupfr.com`. **Invite template (portal step 4):** same sender, same `events@lupfr.com` contact line, link `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite`.
4. **Authentication → Sign In / Providers.** "Allow new users to sign up" **off** (invite-only). Email provider on; **Email OTP Expiration `900`** seconds (15 minutes).
5. **Authentication → Rate Limits.** After custom SMTP is on, raise "emails sent per hour" (default is tiny) to e.g. 30.

6. **Authentication → Emails → Templates → Invite user** (step 4). Subject `You're invited to the LUPFR client portal`; body = **`supabase/templates/invite.html`** pasted in full. The link must be `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite` (not `{{ .ConfirmationURL }}`), so invites go through the same two-step `/client/auth/confirm`.

**Client URL `/client` (2026-12-03).** No Supabase setting changes: the Redirect URLs (`https://lupfr.com/**`, preview pattern, localhost) already cover `/client/**`, and both email templates use `{{ .RedirectTo }}`. The Invite template body text now says `lupfr.com/client/login`; re-paste `supabase/templates/invite.html` into **Templates → Invite user** when convenient (the old `/portal/login` text still works via the permanent redirect).

Verify locally with `bun scripts/verify-portal-auth.mjs http://localhost:3000` (no email sent) and one real magic link to `will@lupfr.com`; verify invites with one real "Add member" to a `will+…@lupfr.com` address.

**Preview-first flow (Git).**

1. Commit normally; the pre-commit hook runs `bun run test`.
2. `bun run ship:dev` runs `bun run test`, then **force-pushes HEAD to `origin/dev`**; Vercel builds the staging Preview. `dev` is always overwritten — no reconciliation needed.
3. Validate the change on the Preview URL.
4. `bun run promote:prod` requires local HEAD == `origin/dev`, re-runs `bun run test` against that commit, then fast-forwards `origin/main` to it after typed confirmation; Vercel deploys production. Never force-pushes `main`.

If preview or production returns `Google Sheets webhook rejected the request.`, validate the Google Apps Script deployment access is set to allow unauthenticated web app POST calls ("Anyone") and confirm the current deployment URL is authorized by your script policy. In **development** (`next dev`), a non-OK webhook response can include a `debug` object on the JSON: if `upstreamPreview` shows HTML (for example a Google “Page Not Found” page) while `upstreamStatus` is `401` or `404`, the **`GOOGLE_SHEETS_WEBHOOK_URL` is likely stale or mistyped** — open the script, **Deploy → Manage deployments**, create a new web app version if needed, and paste the new **Web app** URL (must end in `/exec` for the current deployment) into Vercel and `.env.local`.

**Google Apps Script (Sheets) — contract for `/api/phone-list`.** The site does **not** call Google from the browser; the Next.js route `app/api/phone-list/route.ts` `POST`s JSON to `GOOGLE_SHEETS_WEBHOOK_URL` with **`Content-Type: text/plain;charset=utf-8`** (body is still a JSON string). That avoids Google’s `/exec` front-end often returning **405** for `application/json` on server-side clients. Your script should expose **Execute as: Me** and **Who has access: Anyone** (or the minimum your org allows for anonymous POST). Implement `doPost(e)` (or the container’s POST handler), parse `e.postData.contents` as JSON (do not require `postData.type === "application/json"`), and append a row to the target sheet. **Payload sent by the app** (all string values; `email` and `phone` are omitted when empty after sanitization): `name`, optional `email`, optional `phone` (at least one of email or phone is required by the API), `source` (e.g. `lupfr.com`), `page` (from `Origin` or `unknown`), `userAgent`, `submittedAt` (ISO 8601). If `GOOGLE_SHEETS_SECRET` is set in the deployment env, the app also sends `secret` in the same JSON. Your `doPost` should compare it to a value stored in Script Properties (or equivalent), not hardcoded in the script source.

**Build.** `generate-data` reads `data/*.yml` and writes `lib/data/generated/*.json`; then Next.js build runs. Ensure all required YAML files exist in `data/` (events, artists, services, partners) so generated JSON is present.

**CI (GitHub Actions).** On every push and pull request, `.github/workflows/ci.yml` installs Chromium via `scripts/install-playwright-chromium.sh` and runs `bun run test` — the same full gate Vercel runs in `buildCommand`.

**Troubleshooting (from README).** If deploy does not trigger: check Git integration and repo access in Vercel; ensure commit author email matches linked Git account; for teams, author must be in Vercel team. Redeploy from dashboard (Deployments → Redeploy) or use a Deploy Hook.

**Internal documentation (`docs/`).** The canonical specs under `docs/*.md` are **versioned in Git** (e.g. private GitHub) for maintainers, Cursor context, and CI alignment — not end-user help pages. The production site does **not** expose them: there is no `app/docs` route, nothing under `public/docs/`, and **`proxy.ts`** returns **404** for `/docs`, `/_docs`, and several bare `/*.md` paths, with `X-Robots-Tag: noindex, nofollow, noarchive`. `bun run test` asserts **`/docs`**, **`/docs/overview`**, **`/README.md`**, **`/api.md`**, and related checks stay **404** after build (see `scripts/verify-routes.sh`). The build still includes the repo tree in the project, but those paths are not browseable on the public hostname.
