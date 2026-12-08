#!/usr/bin/env bun
/**
 * Client portal ADMIN (/admin) — real browser against a LOCAL dev server + the live portal project.
 *
 *   # test-only admin credentials, dry-run invites (no email is ever sent):
 *   ADMIN_PASSWORD=… ADMIN_SESSION_SECRET=… ADMIN_TOTP_SECRET=<base32> PORTAL_INVITE_DRY_RUN=1 bunx next dev -p 3100
 *   ADMIN_PASSWORD=… ADMIN_TOTP_SECRET=… bun scripts/verify-portal-admin.mjs http://localhost:3100 [screenshot-dir]
 *
 * Drives the admin UI end to end on a throwaway client: 2FA login (wrong code, replayed code),
 * create/edit client, invite + link + remove members (dry run), create/edit/delete event with
 * admin-only deal fields, tap planning steps, to-dos (client / labelled / internal), link-only
 * documents (agreement status, shared, internal), payments, messages, service-request status,
 * show-prices toggle, dashboard pipeline/attention/inbox. Then signs in AS THE CLIENT and asserts
 * the admin-only data never appears (raw HTML + RSC payload + DOM) while client-facing changes do.
 * Also: a captured admin server-action request replayed without the admin cookie (or with only a
 * portal client cookie) changes nothing; /admin is noindex + private,no-store; admin.localhost host
 * works; no horizontal overflow at 320/390/430. Everything it creates is deleted at the end.
 */
import { createClient } from "@supabase/supabase-js"
import { chromium } from "playwright"
import { createHmac, randomBytes } from "node:crypto"
import { mkdirSync } from "node:fs"

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "")
const SHOTS = process.argv[3] ?? null
const REF = "fdkmdaroowygygbsxues"
const url = process.env.PORTAL_SUPABASE_URL?.trim()
const serviceKey = process.env.PORTAL_SUPABASE_SERVICE_ROLE_KEY?.trim()
const PASSWORD = process.env.ADMIN_PASSWORD?.trim()
const USERNAME = process.env.ADMIN_USERNAME?.trim() || "will@lupfr.com"
const TOTP = process.env.ADMIN_TOTP_SECRET?.trim()
if (!url || !serviceKey || !url.includes(REF)) {
  console.error(`verify-portal-admin: PORTAL_SUPABASE_URL (${REF}) and PORTAL_SUPABASE_SERVICE_ROLE_KEY required.`)
  process.exit(1)
}
if (!PASSWORD || !TOTP) {
  console.error("verify-portal-admin: ADMIN_PASSWORD and ADMIN_TOTP_SECRET (the same test values the dev server runs with) required.")
  process.exit(1)
}
const port = new URL(BASE).port
if (!/^http:\/\/localhost(:\d+)?$/.test(BASE)) {
  console.error("verify-portal-admin: BASE must be http://localhost:<port> (the script also uses admin.localhost:<port>).")
  process.exit(1)
}
const ADMIN_HOST_BASE = `http://admin.localhost${port ? `:${port}` : ""}`

const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
const tag = `adm-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`
const SECRET = `ADMINONLY${randomBytes(4).toString("hex")}`
const INTERNAL_HOST = `internal-${randomBytes(3).toString("hex")}.example.com`
const DEAL = "98765.43"
const created = { users: [], clients: [] }
let passed = 0
const failures = []
const check = (name, ok, detail = "") => (ok ? passed++ : failures.push(`${name}${detail ? ` — ${detail}` : ""}`))
const must = (res, what) => {
  if (res.error) throw new Error(`${what}: ${res.error.message}`)
  return res.data
}
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- TOTP (RFC 6238) for the test secret -----------------------------------------------------
function b32(s) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = 0, value = 0
  const out = []
  for (const ch of s.replace(/[\s=-]/g, "").toUpperCase()) {
    value = (value << 5) | A.indexOf(ch); bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return Buffer.from(out)
}
const counter = () => Math.floor(Date.now() / 30000)
function totp(c = counter()) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(c))
  const h = createHmac("sha1", b32(TOTP)).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0")
}
let lastUsed = -1
/** Codes work once per time step (replay guard) — wait for a fresh step if needed. */
async function freshCode() {
  while (counter() <= lastUsed) await sleep(1000)
  lastUsed = counter()
  return totp(lastUsed)
}

async function adminLogin(page, base, { code } = {}) {
  await page.goto(`${base}${base === ADMIN_HOST_BASE ? "" : "/admin"}/login`)
  await page.locator('input[name="username"]').fill(USERNAME)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.locator('input[name="code"]').fill(code ?? (await freshCode()))
  await page.getByRole("button", { name: /^Sign in$/i }).click()
}

const NEVER = [
  [SECRET, "admin-only marker (deal notes / client type / internal to-dos + documents)"],
  [INTERNAL_HOST, "internal document link"],
  ["98765", "deal value"], ["98,765", "deal value (formatted)"],
  ["qualify", "sales stage"], ["Qualifying", "sales stage label"], ["discovery", "sales stage"], ["Discovery", "sales stage label"],
  ["scoping", "sales stage"], ["Scoping", "sales stage label"], ["booked", "sales stage"], ["Booked", "sales stage label"],
  ["wrapped", "sales stage (raw)"], ["sales_stage", "column name"], ["event_private", "table name"], ["next_action", "column name"],
  ["quoting", "sales stage"], ["Quoting", "sales stage label"], ["archived_at", "column name"],
  ["value_note", "column name"], ["Client sees:", "admin preview label"],
]

async function settle(page) {
  await page.waitForLoadState("load")
  await page.waitForTimeout(700)
}

/** Opens a SheetForm by test id, fills fields, submits, waits for the dialog to close. */
async function sheet(page, id, fill) {
  await page.locator(`[data-admin-open="${id}"]`).first().click()
  const form = page.locator(`dialog[open] form[data-admin-form="${id}"]`)
  await form.waitFor()
  await fill(form)
  await form.locator('button[type="submit"]').click()
  await page.locator(`dialog[open] form[data-admin-form="${id}"]`).waitFor({ state: "detached", timeout: 15000 }).catch(async () => {
    const err = await form.locator("[data-admin-error]").textContent().catch(() => "")
    throw new Error(`sheet ${id} did not close${err ? `: ${err}` : ""}`)
  })
  await settle(page)
}

const browser = await chromium.launch()
try {
  const services = must(await admin.from("services").select("id").eq("active", true).order("sort").limit(1), "services")

  // Existing portal user (no membership yet) to test the "linked" path + the client-side view.
  const existingEmail = `portal-${tag}-existing@example.com`
  const existing = must(await admin.auth.admin.createUser({ email: existingEmail, email_confirm: true }), "existing user").user
  created.users.push(existing.id)

  // ---------------------------------------------------------------- 1. gate, headers, 2FA
  const anon = await browser.newContext()
  const ap = await anon.newPage()
  const res = await ap.goto(`${BASE}/admin`)
  check("unauthenticated /admin lands on login", /\/admin\/login/.test(ap.url()), ap.url())
  const loginRes = await ap.request.get(`${BASE}/admin/login`)
  check("/admin is never cached (no-store)", (loginRes.headers()["cache-control"] ?? "").includes("no-store"), loginRes.headers()["cache-control"])
  check("/admin is noindex", (loginRes.headers()["x-robots-tag"] ?? "").includes("noindex"))
  check("login asks for an authenticator code", (await ap.locator('input[name="code"]').count()) === 1)
  void res
  await adminLogin(ap, BASE, { code: totp(counter() + 5) === "000000" ? "111111" : totp(counter() + 5) })
  await ap.getByRole("alert").waitFor({ timeout: 10000 })
  check("wrong 2FA code rejected", /\/admin\/login/.test(ap.url()))
  await anon.close()

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await ctx.newPage()
  page.setDefaultTimeout(20000)
  const usedCode = await freshCode()
  await adminLogin(page, BASE, { code: usedCode })
  await page.waitForURL(/\/admin\/?$/)
  await settle(page)
  check("login with password + 2FA reaches the portal Dashboard", (await page.locator("[data-admin-board]").count()) === 1)
  check("dashboard: 3 KPI boxes", (await page.locator("[data-admin-kpis] > div").count()) === 3)
  check("dashboard: 4 stage columns (Lead · Quoting · Sent · Signed)",
    (await page.locator("[data-admin-board] .bcol").evaluateAll((els) => els.map((e) => e.getAttribute("data-admin-col")).join())) === "lead,quoting,sent,signed")

  const replay = await browser.newContext()
  const rp = await replay.newPage()
  await adminLogin(rp, BASE, { code: usedCode })
  await rp.getByRole("alert").waitFor({ timeout: 10000 }).catch(() => {})
  check("2FA code can't be replayed", /\/admin\/login/.test(rp.url()), rp.url())
  await replay.close()

  const ws = await (await ctx.request.get(`${BASE}/admin/website`)).text()
  check("website stats moved to /admin/website", ws.includes("Website traffic"))

  // ---------------------------------------------------------------- 2. accounts + people with access
  const flashText = async (p, re) => {
    await p.waitForFunction((src) => new RegExp(src).test(document.querySelector("[data-admin-flash]")?.textContent ?? ""), re.source, { timeout: 15000 })
      .catch(async () => { throw new Error(`flash ${re}: ${await p.locator("[data-admin-flash]").innerText().catch(() => "(none)")}`) })
    return true
  }
  await page.goto(`${BASE}/admin/clients`)
  check("Clients tab active; page says Accounts", /clients/i.test(await page.locator('[aria-label="Portal admin"] a[aria-current="page"]').innerText())
    && /^accounts\.$/i.test((await page.locator("h1").first().innerText()).trim()))
  const firstEmail = `portal-${tag}-first@example.com`
  await sheet(page, "new-client", async (f) => {
    await f.locator('input[name="name"]').fill(`Verify Client ${tag}`)
    await f.locator('input[name="type"]').fill("Corporate")
    await f.locator('input[name="invite_name"]').fill("Verify First")
    await f.locator('input[name="invite_email"]').fill(firstEmail)
    await f.locator('input[name="invite_now"]').check()
  })
  await page.waitForURL(/\/admin\/clients\/[0-9a-f-]{36}$/)
  const clientId = page.url().split("/").pop()
  created.clients.push(clientId)
  check("new account created + opened", (await page.locator(`[data-admin-client-page="${clientId}"]`).count()) === 1)
  check("New account → Invite to portal now: invite sent (dry run), shown after redirect", await flashText(page, /Invite sent to .*first.*dry run/))
  const firstProfile = must(await admin.from("profiles").select("id, full_name").eq("email", firstEmail), "first profile")
  if (firstProfile[0]) created.users.push(firstProfile[0].id)
  check("invited contact is a login on the account, with their name", firstProfile[0]?.full_name === "Verify First"
    && must(await admin.from("client_members").select("user_id").eq("client_id", clientId).eq("user_id", firstProfile[0].id), "m").length === 1)
  const firstRow = page.locator(`[data-admin-member="${firstEmail}"]`)
  check("people row: name, email, Invited status + date", (await firstRow.innerText()).includes("Verify First")
    && (await firstRow.locator('[data-admin-member-status="invited"]').count()) === 1 && /Invited [A-Z][a-z]{2} \d/.test(await firstRow.locator("[data-admin-member-when]").innerText()))
  check("bill-to defaults to the first invited person", (await page.locator("[data-admin-billto-email]").innerText()) === firstEmail
    && (await firstRow.locator("[data-admin-billto-tag]").count()) === 1)

  await sheet(page, "edit-client", async (f) => { await f.locator('input[name="type"]').fill(`${SECRET} type`) })
  check("account type saved (admin-only)", must(await admin.from("clients").select("type").eq("id", clientId).single(), "type").type === `${SECRET} type`)

  const invite = (email, name = "") => sheet(page, "add-member", async (f) => {
    await f.locator('input[name="name"]').fill(name)
    await f.locator('input[name="email"]').fill(email)
  })
  const newEmail = `portal-${tag}-new@example.com`
  await invite(newEmail, "Verify New")
  check("Invite to portal (name + email): invite sent (dry run)", await flashText(page, /Invite sent to .*new.*dry run/))
  const newProfile = must(await admin.from("profiles").select("id, full_name").eq("email", newEmail), "new profile")
  if (newProfile[0]) created.users.push(newProfile[0].id)
  check("invited person is a login with their name", newProfile.length === 1 && newProfile[0].full_name === "Verify New"
    && must(await admin.from("client_members").select("user_id").eq("client_id", clientId).eq("user_id", newProfile[0].id), "m").length === 1)

  await invite(existingEmail.toUpperCase())
  check("existing portal user linked (sign-in link, dry run)", await flashText(page, /already had a portal login/))
  await invite(existingEmail)
  check("inviting twice says already has access", await flashText(page, /already has access/))
  {
    await page.locator('[data-admin-open="add-member"]').click()
    const f = page.locator('dialog[open] form[data-admin-form="add-member"]')
    check("reopened sheet doesn't show the previous result", (await f.locator("[data-admin-ok], [data-admin-error]").count()) === 0)
    await f.evaluate((el) => { el.noValidate = true })
    await f.locator('input[name="email"]').fill("not-an-email")
    await f.locator('button[type="submit"]').click()
    await f.locator("[data-admin-error]", { hasText: "valid email" }).waitFor({ timeout: 15000 })
      .catch(async () => { throw new Error(`invalid email: ${await f.innerText()} | ${await f.locator('input[name="email"]').evaluate((el) => `${el.type} ${el.validity.valid}`)}`) })
    check("invalid email rejected server-side", true)
    await f.getByRole("button", { name: "Cancel" }).click()
  }

  const newRow = page.locator(`[data-admin-member="${newEmail}"]`)
  await newRow.locator('[data-admin-action="member-resend"]').click()
  await newRow.locator("[data-admin-ok]").waitFor({ timeout: 15000 })
  check("Resend to someone who never signed in re-sends the invite (dry run)", /Invite re-sent to .*dry run/.test(await newRow.locator("[data-admin-ok]").innerText()))

  const apEmail = `ap-${tag}@example.com`
  await sheet(page, "billing-email", async (f) => { await f.locator('input[name="billing_email"]').fill(apEmail) })
  check("bill-to override saved + shown", must(await admin.from("clients").select("billing_email").eq("id", clientId).single(), "b").billing_email === apEmail
    && (await page.locator("[data-admin-billto-email]").innerText()) === apEmail && (await page.locator("[data-admin-billto-tag]").count()) === 0)
  await sheet(page, "billing-email", async (f) => { await f.locator('input[name="billing_email"]').fill("") })
  check("blank bill-to goes back to the first invited person", must(await admin.from("clients").select("billing_email").eq("id", clientId).single(), "b").billing_email === null
    && (await page.locator("[data-admin-billto-email]").innerText()) === firstEmail)

  await settle(page)
  page.once("dialog", (d) => d.accept())
  await newRow.locator('[data-admin-action="member-remove"]').click()
  await page.locator(`[data-admin-member="${newEmail}"]`).waitFor({ state: "detached", timeout: 15000 }).catch(() => {})
  await settle(page)
  check("remove person", must(await admin.from("client_members").select("user_id").eq("client_id", clientId), "members").length === 2
    && (await page.locator(`[data-admin-member="${newEmail}"]`).count()) === 0)

  // ---------------------------------------------------------------- 3. events + deal fields
  await page.goto(`${BASE}/admin/clients/${clientId}/events`)
  await sheet(page, "new-event", async (f) => {
    await f.locator('input[name="name"]').fill("Riverside Launch Night")
    await f.locator('select[name="sales_stage"]').selectOption("signed")
    await f.locator('select[name="brand"]').selectOption("OUT//SIDE")
    await f.locator('input[name="date"]').fill(day(45))
    await f.locator('input[name="value"]').fill(`$${DEAL}`)
    await f.locator("summary", { hasText: "Event details" }).click()
    await f.locator('input[name="venue"]').fill("Pier 70 Warehouse")
    await f.locator('input[name="start_time"]').fill("8:00 PM")
    await f.locator('input[name="ticket_url"]').fill("https://example.com/tickets")
    await f.locator("summary", { hasText: "Deal notes" }).click()
    await f.locator('input[name="value_note"]').fill(`${SECRET} value note`)
    await f.locator('textarea[name="next_action"]').fill(`${SECRET} next action`)
    await f.locator('textarea[name="status"]').fill(`${SECRET} status note`)
    await f.locator('input[name="contact"]').fill(`${SECRET} contact`)
    await f.locator('input[name="owner"]').fill(`${SECRET} owner`)
  })
  // New events open their deal page /admin/events/<id> (portal v2 phase 2).
  await page.waitForURL(/\/admin\/events\/[0-9a-f-]{36}$/)
  const eventId = new URL(page.url()).pathname.split("/").pop()
  const ev = must(await admin.from("events").select("sales_stage, brand, date, venue").eq("id", eventId).single(), "event")
  const priv = must(await admin.from("event_private").select("value, next_action").eq("event_id", eventId).single(), "event_private")
  check("event created with stage/brand/date/venue", ev.sales_stage === "signed" && ev.brand === "OUT//SIDE" && ev.date === day(45) && ev.venue === "Pier 70 Warehouse")
  check("deal value + notes saved to event_private", Number(priv.value) === Number(DEAL) && priv.next_action === `${SECRET} next action`)
  check("admin sees stage + client phase preview", (await page.locator("[data-admin-stage-pill]").innerText()).toUpperCase() === "SIGNED" && /CONFIRMED/i.test(await page.locator("[data-admin-client-phase]").innerText()))
  check("admin sees deal value", (await page.locator("[data-admin-value]").innerText()).includes("98,765.43"))

  await page.locator('[data-admin-action="step-0"]').click()
  await settle(page)
  await page.locator('[data-admin-action="step-1"]').click()
  await settle(page)
  await page.locator('[data-admin-action="step-1"]').click()
  await settle(page)
  const steps = must(await admin.from("events").select("steps").eq("id", eventId).single(), "steps").steps
  check("tap steps cycles statuses independently", steps[0] === "doing" && steps[1] === "done" && steps[2] === "todo", steps.join(","))

  await sheet(page, "edit-event", async (f) => {
    const opts = await f.locator('select[name="sales_stage"] option').allInnerTexts()
    check("stage dropdown = Lead / Quoting / Sent / Signed", opts.join(",") === "Lead,Quoting,Sent,Signed", opts.join(","))
    await f.locator('select[name="sales_stage"]').selectOption("quoting")
  })
  check("edit: quoting → client sees Planning", /PLANNING/i.test(await page.locator("[data-admin-client-phase]").innerText()))
  await sheet(page, "edit-event", async (f) => { await f.locator('select[name="sales_stage"]').selectOption("signed") })
  check("edit keeps deal notes", must(await admin.from("event_private").select("owner").eq("event_id", eventId).single(), "p").owner === `${SECRET} owner`)

  must(await admin.from("service_requests").insert({ event_id: eventId, service_id: services[0].id, tier: "elevated", requested_by: existing.id }), "seed request")
  await page.reload()
  await settle(page)
  await page.locator('[data-admin-select="request-status"]').selectOption("confirmed")
  await page.waitForTimeout(1200)
  check("service request status → confirmed", must(await admin.from("service_requests").select("status").eq("event_id", eventId).single(), "sr").status === "confirmed")

  // ---------------------------------------------------------------- 3b. deal page (phase 2): tracker, boxes, tasks, Now note
  const dealUrl = `${BASE}/admin/events/${eventId}`
  check("deal page: Deals tab active", (await page.locator('[aria-label="Portal admin"] a[aria-current="page"]').innerText()).toUpperCase().startsWith("DEALS"))
  const track = await page.locator("[data-admin-deal-track] li").evaluateAll((els) => els.map((e) => `${e.textContent}:${e.dataset.state}`))
  check("deal tracker: signed, payments current", track.join(",") === "Lead:done,Quote:done,Signed:done,Payments:cur,Event:todo", track.join(","))
  check("deal boxes: Package / Payments / Event details", (await page.locator("[data-admin-deal-boxes] > div").count()) === 3
    && (await page.locator("[data-admin-event-details]").innerText()).includes("Pier 70 Warehouse"))
  await sheet(page, "add-task", async (f) => {
    await f.locator('input[name="title"]').fill(`${SECRET} order step and repeat`)
    await f.locator('input[name="due"]').fill(day(20))
    await f.locator('select[name="kind"]').selectOption("money_out")
  })
  const task = must(await admin.from("todos").select("id, kind, event_id, owner").eq("client_id", clientId).eq("event_id", eventId), "task")[0]
  check("+ Task: saved on the deal with type Money out, owner Admin", task?.kind === "money_out" && task.owner === "lupfr")
  const taskRow = page.locator(`[data-admin-todo="${task.id}"]`)
  check("task row: phase group + Money out tag, no amount", (await taskRow.locator(".tag").innerText()).toUpperCase() === "MONEY OUT"
    && (await page.locator(`[data-admin-task-phase="t30"] [data-admin-todo="${task.id}"]`).count()) === 1
    && (await page.locator('[data-admin-tasks] input[name="amount"]').count()) === 0)
  await page.locator(`[data-admin-open="task-menu-${task.id}"]`).click()
  const tf = page.locator(`dialog[open] form[data-admin-form="edit-task-${task.id}"]`)
  await tf.locator('select[name="kind"]').selectOption("checklist")
  await tf.locator('input[name="due"]').fill(day(44))
  await tf.locator('button[type="submit"]').click()
  await tf.waitFor({ state: "detached", timeout: 15000 })
  await settle(page)
  const edited = must(await admin.from("todos").select("kind, due").eq("id", task.id).single(), "task")
  check("task ⋯ edit: type + due saved, row moves to T–7", edited.kind === "checklist" && edited.due === day(44)
    && (await page.locator(`[data-admin-task-phase="t7"] [data-admin-todo="${task.id}"]`).count()) === 1)
  const nowForm = page.locator('form[data-admin-form="now-note"]')
  await nowForm.locator('input[name="now_note"]').fill(`Venue locked ${tag}`)
  await nowForm.locator('button[type="submit"]').click()
  await page.waitForTimeout(1500)
  check("Now note saved + audited", must(await admin.from("events").select("now_note").eq("id", eventId).single(), "now").now_note === `Venue locked ${tag}`
    && must(await admin.from("audit_log").select("after").eq("row_id", eventId).eq("table_name", "events").order("created_at", { ascending: false }).limit(1), "a")[0]?.after?.now_note === `Venue locked ${tag}`)
  await page.goto(`${BASE}/admin/clients/${clientId}/events?event=${eventId}`)
  await page.waitForURL(dealUrl)
  check("old ?event= link redirects to the deal page", page.url() === dealUrl)
  await page.goto(`${BASE}/admin/events?q=${encodeURIComponent("Riverside Launch")}`)
  const listRow = page.locator(`[data-admin-deal-table] [data-admin-event="${eventId}"]`)
  check("deals list: search finds the deal, row links to the deal page", (await listRow.count()) === 1 && (await listRow.getAttribute("href")) === `/admin/events/${eventId}`)
  check("deals list: next step = the open task", (await listRow.locator("[data-admin-next]").innerText()).includes("order step and repeat"))
  await page.goto(`${BASE}/admin/events?stage=lead&q=${encodeURIComponent("Riverside Launch")}`)
  check("deals list: Lead chip hides the signed deal", (await page.locator(`[data-admin-event="${eventId}"]`).count()) === 0)
  await page.goto(dealUrl)
  await settle(page)

  // ---------------------------------------------------------------- 4. to-dos
  await page.goto(`${BASE}/admin/clients/${clientId}/todos`)
  await sheet(page, "add-todo", async (f) => {
    await f.locator('input[name="title"]').fill("Send the final guest list")
    await f.locator('select[name="owner"]').selectOption("client")
    await f.locator('input[name="due"]').fill(day(20))
  })
  await sheet(page, "add-todo", async (f) => {
    await f.locator('input[name="title"]').fill(`${SECRET} chase venue deposit`)
    await f.locator('input[name="client_label"]').fill("Confirm venue walkthrough")
  })
  await sheet(page, "add-todo", async (f) => { await f.locator('input[name="title"]').fill(`${SECRET} renegotiate DJ fee`) })
  // The deal-page task from 3b has an event_id; these three are account-level.
  const todos = must(await admin.from("todos").select("id, title, owner, client_label, done").eq("client_id", clientId).is("event_id", null), "todos")
  check("3 to-dos added (client / labelled / internal)", todos.length === 3)
  const clientTodo = todos.find((t) => t.owner === "client")
  await page.locator(`[data-admin-todo="${clientTodo.id}"] [data-admin-action="todo-toggle"]`).click()
  await settle(page)
  check("admin ticks a to-do", must(await admin.from("todos").select("done").eq("id", clientTodo.id).single(), "t").done === true)
  await page.locator(`[data-admin-todo="${clientTodo.id}"] [data-admin-action="todo-toggle"]`).click()
  await settle(page)

  // ---------------------------------------------------------------- 5. documents (links only)
  await page.goto(`${BASE}/admin/clients/${clientId}/documents`)
  await sheet(page, "doc-add-agreement", async (f) => {
    await f.locator('input[name="name"]').fill("Event agreement")
    await f.locator('input[name="link"]').fill("https://example.com/agreement")
    await f.locator('select[name="status"]').selectOption("awaiting_signature")
  })
  await sheet(page, "doc-add-shared", async (f) => {
    await f.locator('input[name="name"]').fill("Run of show")
    await f.locator('input[name="link"]').fill("https://example.com/run-of-show")
  })
  await sheet(page, "doc-add-internal", async (f) => {
    await f.locator('input[name="name"]').fill(`${SECRET} venue contract`)
    await f.locator('input[name="link"]').fill(`https://${INTERNAL_HOST}/contract`)
  })
  const docs = must(await admin.from("documents").select("id, category, status, link").eq("client_id", clientId), "docs")
  check("3 document links (agreement / shared / internal)", docs.length === 3 && docs.find((d) => d.category === "internal")?.link.includes(INTERNAL_HOST))
  const agreement = docs.find((d) => d.category === "agreement")
  check("agreement starts awaiting signature", agreement.status === "awaiting_signature")
  await page.locator(`[data-admin-doc="${agreement.id}"] [data-admin-select="doc-status"]`).selectOption("signed")
  await page.waitForTimeout(1200)
  check("agreement status → signed", must(await admin.from("documents").select("status").eq("id", agreement.id).single(), "d").status === "signed")

  // ---------------------------------------------------------------- 6. payments + messages
  // Installments per event (migration 0005). Stripe Send invoice / Void are exercised separately against Stripe
  // TEST mode (docs/TESTING.md); this run never calls Stripe.
  await page.goto(`${BASE}/admin/clients/${clientId}/payments`)
  await sheet(page, "add-installment", async (f) => {
    await f.locator('input[name="label"]').fill("Deposit")
    await f.locator('input[name="amount"]').fill("3,000")
    await f.locator('input[name="due_date"]').fill(day(-10))
  })
  await sheet(page, "add-installment", async (f) => {
    await f.locator('input[name="label"]').fill("Final balance")
    await f.locator('input[name="amount"]').fill("4500")
    await f.locator('input[name="due_date"]').fill(day(20))
  })
  const installments = must(await admin.from("payment_installments").select("id, label, events!inner(client_id)").eq("events.client_id", clientId), "inst")
  check("2 installments added (no legacy payments rows)", installments.length === 2
    && must(await admin.from("payments").select("id").eq("client_id", clientId), "legacy").length === 0)
  const deposit = installments.find((i) => i.label === "Deposit")
  const depRow = page.locator(`[data-admin-installment="${deposit.id}"]`)
  check("late deposit shows as overdue", (await depRow.getAttribute("data-status")) === "overdue")
  check("only the next unpaid installment has Send invoice", (await page.locator('[data-admin-open="send-invoice"]').count()) === 1
    && (await depRow.locator('[data-admin-open="send-invoice"]').count()) === 1)
  check("summary line: Contracted $7,500", (await page.locator("[data-admin-payment-summary]").first().innerText()).includes("Contracted $7,500"))
  await page.locator(`[data-admin-open="installment-menu-${deposit.id}"]`).click()
  const paidForm = page.locator(`dialog[open] form[data-admin-form="mark-paid-${deposit.id}"]`)
  await paidForm.locator('select[name="method"]').selectOption("zelle")
  await paidForm.locator('button[type="submit"]').click()
  await paidForm.waitFor({ state: "detached", timeout: 15000 })
  await settle(page)
  const paid = must(await admin.from("payment_installments").select("status, method, amount_paid_cents").eq("id", deposit.id).single(), "p")
  check("mark paid (Zelle, $3,000, no Stripe)", paid.status === "paid" && paid.method === "zelle" && Number(paid.amount_paid_cents) === 300000)
  await page.locator(`[data-admin-open="installment-menu-${deposit.id}"]`).click()
  check("paid installment is locked (no edit form)", (await page.locator(`dialog[open] form[data-admin-form="edit-installment-${deposit.id}"]`).count()) === 0)
  await page.keyboard.press("Escape")
  const acts = must(await admin.from("activity_log").select("type, message, events!inner(client_id)").eq("events.client_id", clientId), "acts")
  check("client-safe 'Payment received' activity", acts.some((a) => a.type === "payment.received" && a.message === "Payment received: Deposit"))

  await page.goto(`${BASE}/admin/clients/${clientId}/messages`)
  const msgForm = page.locator('form[data-admin-form="admin-message"]')
  await msgForm.locator('button[type="submit"]:not([disabled])').waitFor()
  await msgForm.locator("textarea").fill(`Walkthrough is set for Tuesday. ${tag}`)
  await msgForm.locator('button[type="submit"]').click()
  await page.locator("[data-admin-messages]", { hasText: tag }).waitFor()
  const m = must(await admin.from("messages").select("author_role, author_id").eq("client_id", clientId), "msgs")
  check("admin message stored as LUPFR", m.length === 1 && m[0].author_role === "lupfr" && m[0].author_id === null)
  must(await admin.from("messages").insert({ client_id: clientId, author_role: "client", author_id: existing.id, text: `Can we add a photo booth? ${tag}` }), "client msg")

  // ---------------------------------------------------------------- 7. dashboard, inbox, settings
  await page.goto(`${BASE}/admin`)
  await settle(page)
  check("dashboard: signed deal tile in the Signed column", (await page.locator(`[data-admin-col="signed"] [data-admin-deal="${eventId}"]`).count()) === 1)
  check("dashboard: Tasks tab counts the open LUPFR to-dos", Number(await page.locator('[data-admin-nav-count="todos"]').innerText().catch(() => "0")) >= 2)
  // Stage menu (keyboard alternative to drag): move to Quoting, saved + audited, then Undo puts it back.
  const stageOf = async () => must(await admin.from("events").select("sales_stage").eq("id", eventId).single(), "stage").sales_stage
  await page.locator(`[data-admin-tile-menu="${eventId}"]`).click()
  await page.locator('dialog[open] [data-admin-move="quoting"]').click()
  await page.locator(`[data-admin-col="quoting"] [data-admin-deal="${eventId}"]`).waitFor({ timeout: 15000 })
  await page.locator("[data-admin-undo]").waitFor({ timeout: 15000 })
  check("stage menu: moved to Quoting (saved)", (await stageOf()) === "quoting")
  const stageAudit = must(await admin.from("audit_log").select("before, after").eq("row_id", eventId).eq("table_name", "events").order("created_at", { ascending: false }).limit(1), "audit")
  check("stage change audited", stageAudit[0]?.before?.sales_stage === "signed" && stageAudit[0]?.after?.sales_stage === "quoting")
  await page.locator("[data-admin-undo]").click()
  await page.locator(`[data-admin-col="signed"] [data-admin-deal="${eventId}"]`).waitFor({ timeout: 15000 })
  await page.waitForTimeout(1500)
  check("undo: back to Signed", (await stageOf()) === "signed")
  // Drag and drop between columns.
  await page.locator(`[data-admin-deal="${eventId}"] .tlink`).dragTo(page.locator('[data-admin-col="sent"]'))
  await page.waitForTimeout(2000)
  check("drag to Sent column saves the stage", (await stageOf()) === "sent")
  await page.locator(`[data-admin-tile-menu="${eventId}"]`).click()
  await page.locator('dialog[open] [data-admin-move="signed"]').click()
  await page.waitForTimeout(2000)
  // Archive (lost): off the board, still in Deals → Archived, restorable.
  await page.goto(`${BASE}/admin`)
  await settle(page)
  await page.locator(`[data-admin-tile-menu="${eventId}"]`).click()
  await page.locator("dialog[open] [data-admin-archive]").click()
  await page.waitForTimeout(2000)
  check("archive: saved", Boolean(must(await admin.from("event_private").select("archived_at").eq("event_id", eventId).single(), "arch").archived_at))
  await page.goto(`${BASE}/admin`)
  check("archive: off the board", (await page.locator(`[data-admin-deal="${eventId}"]`).count()) === 0)
  await page.goto(`${BASE}/admin/events?stage=archived`)
  check("archive: listed under Deals → Archived", (await page.locator(`[data-admin-deal-table] [data-admin-event="${eventId}"]`).count()) === 1)
  await page.goto(`${BASE}/admin/events`)
  check("archive: not in the All list", (await page.locator(`[data-admin-event="${eventId}"]`).count()) === 0)
  // Restore from the deal page ⋯ menu.
  await page.goto(`${BASE}/admin/events/${eventId}`)
  check("deal page shows Archived (lost)", (await page.locator("[data-admin-archived]").count()) === 1)
  await page.locator('[data-admin-open="deal-menu"]').click()
  await page.locator('dialog[open] [data-admin-action="restore-deal"]').click()
  await page.waitForTimeout(2000)
  check("restore: back on the board", !must(await admin.from("event_private").select("archived_at").eq("event_id", eventId).single(), "arch").archived_at)

  await page.goto(`${BASE}/admin/inbox?f=unread`)
  const row = page.locator(`[data-admin-thread="${clientId}"]`)
  check("inbox: unread conversation listed, bold", (await row.count()) === 1 && (await row.getAttribute("data-unread")) === "true")
  check("inbox: row shows client name + preview", (await row.innerText()).includes(`photo booth? ${tag}`))
  await page.goto(`${BASE}/admin/inbox?q=${encodeURIComponent("photo booth")}`)
  check("inbox: search finds the message", (await page.locator(`[data-admin-thread="${clientId}"]`).count()) === 1)
  await page.goto(`${BASE}/admin/inbox?q=${encodeURIComponent(`no-such-text-${tag}`)}`)
  check("inbox: search with no match", (await page.locator("[data-admin-thread]").count()) === 0)
  await page.goto(`${BASE}/admin/inbox/${clientId}`)
  await page.locator("[data-admin-messages]", { hasText: "photo booth" }).waitFor()
  await page.waitForTimeout(1500)
  check("thread: opening marks it read", Boolean(must(await admin.from("admin_thread_reads").select("last_read_at").eq("client_id", clientId), "reads")[0]))
  await page.goto(`${BASE}/admin/inbox?f=unread`)
  check("inbox: read thread leaves the Unread filter", (await page.locator(`[data-admin-thread="${clientId}"]`).count()) === 0)
  await page.goto(`${BASE}/admin/events?stage=signed&brand=OUT%2F%2FSIDE`)
  check("events filter (stage + brand)", (await page.locator(`[data-admin-event="${eventId}"]`).count()) === 1)
  await page.goto(`${BASE}/admin/todos?f=open&by=owner`)
  check("to-dos grouped by owner", (await page.locator(`[data-admin-todo="${clientTodo.id}"]`).count()) === 1)

  // Settings rows are shared with Production clients: this check NEVER saves them (owner, 2026-12-07). It checks the
  // forms show the live values and submits only input the server refuses, then proves the row is unchanged.
  // Valid saves are covered by the unit tests of the parsers + the action's static guards.
  await page.goto(`${BASE}/admin/settings`)
  const liveShow = must(await admin.from("portal_settings").select("show_prices").eq("id", true).single(), "s").show_prices
  check("settings: show prices form reflects the live value (not submitted)",
    (await page.locator('form[data-admin-form="show-prices"] input[name="show_prices"]').isChecked()) === liveShow)
  {
    const cols = "zelle, zelle_name, note, zelle_max_cents"
    const before = must(await admin.from("payment_settings").select(cols).eq("id", true).single(), "zelle")
    const zf = page.locator('form[data-admin-form="zelle-settings"]')
    check("settings: Zelle form shows the live recipient", (await zf.locator('input[name="zelle"]').inputValue()) === (before.zelle ?? ""))
    const refused = async (field, value, text) => {
      await page.goto(`${BASE}/admin/settings`)
      await zf.locator(`[name="${field}"]`).fill(value)
      await zf.locator('button[type="submit"]').click()
      await zf.locator("[data-admin-error]", { hasText: text }).waitFor({ timeout: 15000 })
      const now = must(await admin.from("payment_settings").select(cols).eq("id", true).single(), "z")
      return JSON.stringify(now) === JSON.stringify(before)
    }
    check("settings: invalid Zelle recipient refused, live row unchanged", await refused("zelle", "not a recipient", "email address or a 10-digit"))
    check("settings: invalid hide-above amount refused, live row unchanged", await refused("zelle_max", "abc", "dollar amount"))
  }

  // ---------------------------------------------------------------- 8. server actions refuse non-admins
  {
    await page.goto(`${BASE}/admin/clients/${clientId}/todos`)
    await settle(page)
    const captured = new Promise((resolve) => page.on("request", (r) => { if (r.method() === "POST" && r.headers()["next-action"]) resolve(r) }))
    await page.locator(`[data-admin-todo="${clientTodo.id}"] [data-admin-action="todo-toggle"]`).click()
    const req = await captured
    await settle(page)
    const before = must(await admin.from("todos").select("done").eq("id", clientTodo.id).single(), "t").done
    const headers = { ...req.headers() }
    delete headers.cookie
    const body = req.postDataBuffer()
    const r1 = await fetch(req.url(), { method: "POST", headers, body })
    await sleep(500)
    check("replayed admin action without session changes nothing", must(await admin.from("todos").select("done").eq("id", clientTodo.id).single(), "t").done === before, `status ${r1.status}`)

    const cctx = await browser.newContext()
    const link = must(await admin.auth.admin.generateLink({ type: "magiclink", email: existingEmail }), "link")
    const cp = await cctx.newPage()
    await cp.goto(`${BASE}/client/auth/confirm?token_hash=${encodeURIComponent(link.properties.hashed_token)}&type=email`)
    await cp.getByRole("button", { name: /continue to portal/i }).click()
    await cp.waitForURL(/\/client$/)
    const portalCookies = (await cctx.cookies()).map((c) => `${c.name}=${c.value}`).join("; ")
    await fetch(req.url(), { method: "POST", headers: { ...headers, cookie: portalCookies }, body })
    await sleep(500)
    check("replayed admin action with only a portal client cookie changes nothing", must(await admin.from("todos").select("done").eq("id", clientTodo.id).single(), "t").done === before)
    await cp.goto(`${BASE}/admin`)
    check("portal client cookie gives no /admin access", /\/admin\/login/.test(cp.url()), cp.url())

    // ---------------------------------------------------------------- 9. the client's view
    const pages = ["/client", "/client/events", "/client/todos", "/client/documents", "/client/payments", "/client/messages"]
    let allText = ""
    for (const path of pages) {
      const r = await cp.goto(`${BASE}${path}`)
      await settle(cp)
      const raw = await r.text()
      const dom = await cp.content()
      allText += await cp.locator("body").innerText()
      for (const [needle, label] of NEVER) {
        check(`client ${path}: never shows ${label} (${needle.startsWith("ADMINONLY") ? "marker" : needle})`, !raw.includes(needle) && !dom.includes(needle))
      }
    }
    check("client sees the event + Confirmed phase", /RIVERSIDE LAUNCH NIGHT/i.test(allText) && /CONFIRMED/i.test(allText))
    check("client sees the label, not the internal title", allText.includes("Confirm venue walkthrough"))
    check("client sees their own to-do", allText.includes("Send the final guest list"))
    check("client sees signed agreement + shared link", /SIGNED/i.test(allText) && allText.includes("Run of show"))
    check("client sees LUPFR's message", allText.includes("Walkthrough is set for Tuesday"))
    // Phase 4: /client/payments reads client_installments / client_payment_summary (RLS: verify-portal-rls).
    await cp.goto(`${BASE}/client/payments`)
    await settle(cp)
    const bal = await cp.locator("[data-portal-balance]").first().innerText()
    check("client payments: Contracted $7,500 · Paid $3,000 · Balance $4,500", bal.includes("$7,500") && bal.includes("$3,000") && bal.includes("$4,500"), bal)
    const rowStates = await cp.locator("[data-portal-installment]").evaluateAll((els) => els.map((e) => e.dataset.status))
    check("client payments: Zelle deposit Paid, final scheduled, no Pay now before an invoice", rowStates.join(",") === "paid,scheduled" && (await cp.locator("[data-portal-pay]").count()) === 0, rowStates.join(","))
    check("client payments: no other manual methods (Zelle is the only secondary option)", !/venmo|instructions|routing/i.test(await cp.locator("main").innerText()))
    await cctx.close()
  }

  // ---------------------------------------------------------------- 9b. accounts after sign-in, New deal invite, screenshots
  {
    await page.goto(`${BASE}/admin/clients/${clientId}`)
    await settle(page)
    const exRow = page.locator(`[data-admin-member="${existingEmail}"]`)
    check("signed-in login shows Active + last sign-in", (await exRow.locator('[data-admin-member-status="active"]').count()) === 1
      && /Last sign-in [A-Z][a-z]{2} \d/.test(await exRow.locator("[data-admin-member-when]").innerText()))
    await exRow.locator('[data-admin-action="member-resend"]').click()
    await exRow.locator("[data-admin-ok]").waitFor({ timeout: 15000 })
    check("Resend to an active login sends a magic sign-in link (dry run)", /Sign-in link sent to .*dry run/.test(await exRow.locator("[data-admin-ok]").innerText()))

    // New deal: ticked with no email → nothing created; ticked with an email → deal + invite.
    await page.goto(`${BASE}/admin/events`)
    await page.locator('[data-admin-open="new-deal"]').click()
    const nd = page.locator('dialog[open] form[data-admin-form="new-deal"]')
    await nd.locator('select[name="client_id"]').selectOption(clientId)
    await nd.locator('input[name="name"]').fill(`Invite Deal ${tag}`)
    await nd.locator('input[name="invite_now"]').check()
    await nd.locator('button[type="submit"]').click()
    await nd.locator("[data-admin-error]", { hasText: "contact's email" }).waitFor()
    check("New deal: invite ticked without email is refused, nothing created",
      must(await admin.from("events").select("id").eq("name", `Invite Deal ${tag}`), "e").length === 0)
    check("New deal: refused form keeps what was typed", (await nd.locator('input[name="name"]').inputValue()) === `Invite Deal ${tag}`
      && (await nd.locator('select[name="client_id"]').inputValue()) === clientId && (await nd.locator('input[name="invite_now"]').isChecked()))
    const dealEmail = `portal-${tag}-deal@example.com`
    await nd.locator('input[name="invite_name"]').fill("Verify Deal")
    await nd.locator('input[name="invite_email"]').fill(dealEmail)
    await nd.locator('button[type="submit"]').click()
    await page.waitForURL(/\/admin\/clients\/[0-9a-f-]{36}\/events\?event=/, { timeout: 15000, waitUntil: "commit" })
      .catch(async () => { throw new Error(`new deal + invite: ${page.url()} ${await nd.innerText().catch(() => "(closed)")}`) })
    check("New deal → Invite to portal now: deal created, invite sent (dry run)", await flashText(page, /Invite sent to .*deal.*dry run/))
    const dealProfile = must(await admin.from("profiles").select("id").eq("email", dealEmail), "deal profile")
    if (dealProfile[0]) created.users.push(dealProfile[0].id)
    check("New deal invite: login added to the deal's account", dealProfile.length === 1
      && must(await admin.from("client_members").select("user_id").eq("client_id", clientId).eq("user_id", dealProfile[0].id), "m").length === 1)

    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true })
      const state = await ctx.storageState()
      for (const [w, h, scale] of [[390, 844, 3], [1440, 900, 1]]) {
        const sctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: w < 500, hasTouch: w < 500, storageState: state })
        const sp = await sctx.newPage()
        await sp.goto(`${BASE}/admin/clients`)
        await settle(sp)
        await sp.screenshot({ path: `${SHOTS}/accounts-list-${w}.png` })
        await sp.locator('[data-admin-open="new-client"]').click()
        await sp.locator('dialog[open] input[name="invite_now"]').check()
        await sp.locator('dialog[open] input[name="invite_name"]').fill("Jordan Lee")
        await sp.locator('dialog[open] input[name="invite_email"]').fill("president@example.edu")
        await sp.waitForTimeout(300)
        await sp.screenshot({ path: `${SHOTS}/new-account-invite-${w}.png` })
        await sp.goto(`${BASE}/admin/clients/${clientId}`)
        await settle(sp)
        const people = sp.locator("[data-admin-members]")
        await people.scrollIntoViewIfNeeded()
        await sp.locator('[data-admin-open="add-member"]').click()
        const f = sp.locator('dialog[open] form[data-admin-form="add-member"]')
        const shotEmail = `portal-${tag}-shot${w}@example.com`
        await f.locator('input[name="name"]').fill(w < 500 ? "Sam Rivera" : "Alex Kim")
        await f.locator('input[name="email"]').fill(shotEmail)
        await sp.waitForTimeout(300)
        await sp.screenshot({ path: `${SHOTS}/invite-sheet-${w}.png` })
        await f.locator('button[type="submit"]').click()
        await flashText(sp, /Invite sent to/)
        const shotProfile = must(await admin.from("profiles").select("id").eq("email", shotEmail), "shot profile")
        if (shotProfile[0]) created.users.push(shotProfile[0].id)
        await sp.waitForTimeout(500)
        await sp.screenshot({ path: `${SHOTS}/invite-sent-${w}.png` })
        await sp.screenshot({ path: `${SHOTS}/account-page-${w}.png`, fullPage: true })
        await people.screenshot({ path: `${SHOTS}/account-people-${w}.png` })
        await sp.locator('[data-admin-open="billing-email"]').click()
        await sp.waitForTimeout(300)
        await sp.screenshot({ path: `${SHOTS}/billto-sheet-${w}.png` })
        await sctx.close()
      }
    }
  }

  // ---------------------------------------------------------------- 10. phones + screenshots
  {
    if (SHOTS) mkdirSync(SHOTS, { recursive: true })
    const state = await ctx.storageState()
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, storageState: state })
    const p = await phone.newPage()
    const adminPages = [
      ["admin-dashboard", "/admin"], ["admin-events", "/admin/events"], ["admin-todos", "/admin/todos"], ["admin-payments", "/admin/payments"],
      ["admin-inbox", "/admin/inbox"], ["admin-clients", "/admin/clients"], ["admin-settings", "/admin/settings"],
      ["admin-client", `/admin/clients/${clientId}`], ["admin-client-events", `/admin/clients/${clientId}/events`],
      ["admin-client-todos", `/admin/clients/${clientId}/todos`], ["admin-client-documents", `/admin/clients/${clientId}/documents`],
      ["admin-client-payments", `/admin/clients/${clientId}/payments`], ["admin-client-messages", `/admin/clients/${clientId}/messages`],
    ]
    for (const width of [320, 390, 430]) {
      await p.setViewportSize({ width, height: 844 })
      for (const [key, path] of adminPages) {
        await p.goto(`${BASE}${path}`)
        await settle(p)
        const mm = await p.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: window.innerWidth }))
        check(`${key} @${width}px: no horizontal overflow`, mm.doc <= mm.vw, `${mm.doc} > ${mm.vw}`)
        if (width === 390) {
          const nav = await p.locator('[aria-label="Portal admin"]').boundingBox()
          check(`${key} @390: top tab strip`, !!nav && nav.y < 120)
          if (SHOTS && ["admin-dashboard", "admin-client", "admin-client-events", "admin-client-todos", "admin-client-documents"].includes(key)) {
            await p.screenshot({ path: `${SHOTS}/${key}-390.png` })
          }
        }
      }
    }
    await phone.close()
  }

  // ---------------------------------------------------------------- 11. admin.localhost host
  {
    const hctx = await browser.newContext()
    const hp = await hctx.newPage()
    await adminLogin(hp, ADMIN_HOST_BASE)
    await hp.waitForURL(new RegExp(`^${ADMIN_HOST_BASE.replace(/[.:/]/g, "\\$&")}(/admin)?/?$`))
    await settle(hp)
    check("admin.localhost: dashboard at /", (await hp.locator("[data-admin-board]").count()) === 1)
    await hp.goto(`${ADMIN_HOST_BASE}/clients/${clientId}/messages`)
    await settle(hp)
    const f = hp.locator('form[data-admin-form="admin-message"]')
    await f.locator("textarea").fill(`From the admin host ${tag}`)
    await f.locator('button[type="submit"]').click()
    await hp.locator("[data-admin-messages]", { hasText: "From the admin host" }).waitFor()
    check("admin.localhost: server action works", must(await admin.from("messages").select("id").eq("client_id", clientId).eq("text", `From the admin host ${tag}`), "m").length === 1)
    await hctx.close()
  }

  // ---------------------------------------------------------------- 12. delete event
  // Delete lives in the deal page ⋯ menu; afterwards the admin lands on the Deals list.
  await page.goto(`${BASE}/admin/events/${eventId}`)
  await page.locator('[data-admin-open="deal-menu"]').click()
  const del = page.locator('dialog[open] form[data-admin-form="delete-event"]')
  await del.locator('input[name="confirm"]').fill("DELETE")
  await del.locator('button[type="submit"]').click()
  await page.waitForURL(`${BASE}/admin/events`, { timeout: 15000 })
  check("delete event (typed DELETE) → back to Deals", must(await admin.from("events").select("id").eq("id", eventId), "gone").length === 0)
  const audits = must(await admin.from("audit_log").select("action, table_name").like("actor", "admin:%").in("row_id", [clientId, eventId]), "audit")
  check("audit_log rows written for admin changes", audits.some((a) => a.table_name === "clients") && audits.some((a) => a.table_name === "events" && a.action === "delete"))
  await ctx.close()
} catch (err) {
  failures.push(`crashed: ${err instanceof Error ? (process.env.PORTAL_DEBUG ? err.stack : err.message) : String(err)}`)
} finally {
  await browser.close()
  for (const id of created.users) await admin.auth.admin.deleteUser(id).catch(() => {})
  if (created.clients.length) await admin.from("clients").delete().in("id", created.clients)
}

console.log(`verify-portal-admin: ${passed} passed, ${failures.length} failed`)
for (const f of failures) console.log(`  FAIL ${f}`)
process.exit(failures.length ? 1 : 0)
