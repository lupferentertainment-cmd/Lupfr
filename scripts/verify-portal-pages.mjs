#!/usr/bin/env bun
/**
 * Client portal pages — real browser against a running app + the live portal project.
 *
 *   bun run dev
 *   bun scripts/verify-portal-pages.mjs [http://localhost:3000] [screenshot-dir]
 *
 * Creates throwaway clients A, B and C with a full fixture (events, admin-only event_private
 * fields, internal to-dos and documents, payments, messages), signs in through generateLink (no
 * email is sent) and checks, for client A:
 *   - all six pages render (Overview, Events, To-dos, Documents, Payments, Messages)
 *   - MUST NEVER APPEAR (raw HTML incl. the RSC payload, and the hydrated DOM): deal value,
 *     sales stage names, status notes, owner, next action, contact, value note, the client
 *     `type`, internal to-do titles, internal documents, and anything of client B
 *   - the phase pill is client-facing (Planning / Confirmed / Event week / Wrapped)
 *   - ticking a to-do, posting a message, requesting + removing a service work
 *   - service prices never reach the page (whatever show_prices says)
 *   - the client switcher only offers the member's own clients
 *   - no horizontal overflow at 320 / 390 / 430 px; iPhone screenshots at 390 px
 * Everything it creates is deleted at the end (also on failure).
 */
import { createClient } from "@supabase/supabase-js"
import { chromium } from "playwright"
import { mkdirSync } from "node:fs"
import { randomBytes } from "node:crypto"

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "")
const SHOTS = process.argv[3] ?? null
const REF = "fdkmdaroowygygbsxues"
const url = process.env.PORTAL_SUPABASE_URL?.trim()
const serviceKey = process.env.PORTAL_SUPABASE_SERVICE_ROLE_KEY?.trim()
if (!url || !serviceKey || !url.includes(REF)) {
  console.error(`verify-portal-pages: PORTAL_SUPABASE_URL (${REF}) and PORTAL_SUPABASE_SERVICE_ROLE_KEY required.`)
  process.exit(1)
}
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error("verify-portal-pages: BASE must be a local server (http://localhost:<port>).")
  process.exit(1)
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
const tag = `pages-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`
const SECRET = `ADMINONLY${randomBytes(4).toString("hex")}` // marker inside every admin-only value
const B_MARK = `BONLY${randomBytes(4).toString("hex")}` // marker inside every client-B value
const DEAL_VALUE = 98765.43
const INTERNAL_HOST = `internal-${randomBytes(3).toString("hex")}.example.com` // host of every internal document link
const created = { users: [], clients: [], files: [] }
const CONTRACT_PDF = `%PDF-1.4\n% LUPFR verify-portal-pages ${tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`
let passed = 0
const failures = []
const check = (name, ok, detail = "") => (ok ? passed++ : failures.push(`${name}${detail ? ` — ${detail}` : ""}`))
const must = (res, what) => {
  if (res.error) throw new Error(`${what}: ${res.error.message}`)
  return res.data
}
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

/** Strings client A must never receive, with a label for the report. */
const NEVER = [
  [SECRET, "admin-only marker (status/owner/next action/contact/value note/client type/internal to-dos+docs)"],
  ["98765", "deal value"], ["98,765", "deal value (formatted)"],
  ["qualify", "sales stage"], ["Qualifying", "sales stage label"], ["discovery", "sales stage"], ["Discovery", "sales stage label"],
  ["scoping", "sales stage"], ["Scoping", "sales stage label"], ["booked", "sales stage"], ["Booked", "sales stage label"],
  ["wrapped", "sales stage (raw)"], ["sales_stage", "column name"], ["event_private", "table name"],
  // Lead / Quoting / Sent / Signed (2026-12-07). "Sent" and "Signed" are normal client words for contracts, so those
  // two are guarded structurally (verify-portal-rls: no sales_stage in client_events; unit test: client code never
  // reads the stage). "Quoting" never appears in client copy; archived_at is the admin-only lost flag.
  ["quoting", "sales stage"], ["Quoting", "sales stage label"], ["archived_at", "column name"],
  ["next_action", "column name"], ["value_note", "column name"],
  [B_MARK, "client B data"],
  [INTERNAL_HOST, "internal document link"],
]

async function makeClient(label, { marker, nice }) {
  const [c] = must(await admin.from("clients").insert({ name: nice, type: `${SECRET} client type` }).select(), `client ${label}`)
  created.clients.push(c.id)
  const steps = ["done", "done", "done", "doing", "doing", "todo", "todo", "todo"]
  const [ev] = must(await admin.from("events").insert({
    client_id: c.id, name: `${marker ? `${marker} ` : ""}Harbor Lights Gala`, brand: "SEA//SIDE", sales_stage: "signed", date: day(45),
    start_time: "7:00 PM", end_time: "11:30 PM", venue: "Pier 27 Cruise Terminal", address: "Pier 27, The Embarcadero, San Francisco, CA",
    guests: "180", brief: "Sunset boarding, live DJ set, champagne toast at 9.", arrival_notes: "Boarding opens 6:30 PM at the north gangway.",
    dress_code: "Cocktail · navy & gold", age_policy: "21+", ticket_url: "https://example.com/tickets", day_of_contact: "Producer on site · events@lupfr.com",
    steps,
  }).select(), "event")
  const [ev2] = must(await admin.from("events").insert({
    client_id: c.id, name: `${marker ? `${marker} ` : ""}Spring Rooftop Launch`, brand: "HIGH//RISE", sales_stage: "quoting", date: day(140),
    time_note: "Evening", location: "Los Angeles", steps: ["done", "doing", "todo", "todo", "todo", "todo", "todo", "todo"],
  }).select(), "event 2")
  // A wrapped event ~110 days ago: the switcher puts its (past) semester after the upcoming ones.
  const [ev3] = must(await admin.from("events").insert({
    client_id: c.id, name: `${marker ? `${marker} ` : ""}Fall Kickoff Mixer`, brand: "IN//SIDE", sales_stage: "signed", date: day(-110),
    time_note: "Night", location: "Los Angeles", steps: ["done", "done", "done", "done", "done", "done", "done", "done"],
  }).select(), "event 3")
  for (const e of [ev, ev2, ev3]) {
    must(await admin.from("event_private").insert({
      event_id: e.id, value: DEAL_VALUE, value_note: `${SECRET} value note`, contact: `${SECRET} contact`,
      owner: `${SECRET} owner`, status: `${SECRET} status note`, next_action: `${SECRET} next action`,
    }), "event_private")
  }
  const [mine] = must(await admin.from("todos").insert([
    { client_id: c.id, event_id: ev.id, title: `${marker ? `${marker} ` : ""}Send final guest list`, owner: "client", due: day(20) },
  ]).select(), "client todo")
  must(await admin.from("todos").insert([
    { client_id: c.id, event_id: ev.id, title: `${SECRET} chase venue deposit refund`, client_label: "Confirm venue walkthrough", owner: "lupfr", due: day(10) },
    { client_id: c.id, event_id: ev.id, title: `${SECRET} renegotiate DJ fee`, owner: "lupfr" },
    { client_id: c.id, event_id: ev.id, title: "Approve the run of show", owner: "client", done: true },
  ], { defaultToNull: false }), "todos")
  // Phase 4: Stripe installments (paid with receipt, invoiced with a Pay link, scheduled, and a void row that
  // must never show), client-safe + admin-only activity, and a signed contract PDF in the private bucket.
  const inv = `in_test${randomBytes(6).toString("hex")}`
  must(await admin.from("payment_installments").insert([
    { event_id: ev.id, label: "Deposit", amount_cents: 300_000, due_date: day(-20), status: "paid", method: "stripe",
      stripe_invoice_id: `${inv}a`, livemode: false, amount_paid_cents: 300_000, paid_at: new Date(Date.now() - 19 * 86_400_000).toISOString(),
      hosted_invoice_url: "https://invoice.stripe.com/i/test-deposit", invoice_pdf_url: "https://pay.stripe.com/invoice/test-deposit/pdf" },
    { event_id: ev.id, label: "Second installment", amount_cents: 450_000, due_date: day(10), invoice_due_date: day(15), status: "invoiced",
      method: "stripe", stripe_invoice_id: `${inv}b`, livemode: false, hosted_invoice_url: "https://invoice.stripe.com/i/test-second" },
    { event_id: ev.id, label: "Final balance", amount_cents: 250_000, due_date: day(40), status: "scheduled" },
    { event_id: ev.id, label: `${marker || SECRET} voided`.slice(0, 80), amount_cents: 99_900, due_date: day(5), status: "void" },
  ], { defaultToNull: false }), "installments")
  must(await admin.from("activity_log").insert([
    { event_id: ev.id, actor: "system", type: "payment.received", message: "Payment received: Deposit", created_at: new Date(Date.now() - 19 * 86_400_000).toISOString() },
    { event_id: ev.id, actor: "admin", type: "invoice.sent", message: "Invoice sent: Second installment" },
    // Uploaded today, signed 2026-11-10 (signed_at below): the timeline shows + orders it on the signed day.
    { event_id: ev.id, actor: "admin", type: "contract.signed", message: "Contract signed" },
    { event_id: ev.id, actor: "admin", type: "admin.note", message: `${SECRET} admin-only note` },
    { event_id: ev.id, actor: "system", type: "payment.failed", message: `${SECRET} payment failed` },
  ], { defaultToNull: false }), "activity")
  const contractPath = `${c.id}/agreement/${ev.id}-signed-test.pdf`
  must(await admin.storage.from("client-docs").upload(contractPath, new Blob([CONTRACT_PDF], { type: "application/pdf" }), { contentType: "application/pdf" }), "contract upload")
  created.files.push(contractPath)
  must(await admin.from("events").update({ contract_status: "signed", signed_at: "2026-11-10T12:00:00-08:00", signed_contract_path: contractPath }).eq("id", ev.id), "contract signed")
  must(await admin.from("documents").insert([
    { client_id: c.id, event_id: ev.id, category: "agreement", name: "Event agreement", kind: "Agreement", status: "awaiting_signature" },
    { client_id: c.id, event_id: ev.id, category: "shared", name: "Run of show (draft)", kind: "Plan", link: "https://example.com/run-of-show" },
    { client_id: c.id, event_id: ev.id, category: "shared", name: "Unsafe link doc", kind: "Link", link: "javascript:alert(1)" },
    { client_id: c.id, event_id: ev.id, category: "internal", name: `${SECRET} venue contract`, kind: "Contract", link: `https://${INTERNAL_HOST}/${SECRET}` },
    { client_id: c.id, event_id: ev.id, category: "internal", name: "Talent agreement", kind: "Link", link: `https://${INTERNAL_HOST}/talent` },
  ], { defaultToNull: false }), "documents")
  must(await admin.from("messages").insert([
    { client_id: c.id, author_role: "lupfr", text: `${marker ? `${marker} ` : ""}Venue is locked in — walkthrough options coming this week.` },
  ]), "messages")
  return { client: c, event: ev, event2: ev2, todo: mine }
}

async function makeUser(label, clientIds) {
  const email = `portal-${tag}-${label}@example.com`
  const { user } = must(await admin.auth.admin.createUser({ email, email_confirm: true }), `user ${label}`)
  created.users.push(user.id)
  if (clientIds.length) must(await admin.from("client_members").insert(clientIds.map((id) => ({ client_id: id, user_id: user.id }))), "members")
  return { id: user.id, email }
}

async function signIn(ctx, email) {
  const data = must(await admin.auth.admin.generateLink({ type: "magiclink", email }), "generateLink")
  const page = await ctx.newPage()
  await page.goto(`${BASE}/client/auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=email`)
  await page.getByRole("button", { name: /continue to portal/i }).click()
  await page.waitForURL(/\/client$/)
  return page
}

const PAGES = [
  ["overview", "/client"], ["events", "/client/events"], ["todos", "/client/todos"],
  ["documents", "/client/documents"], ["payments", "/client/payments"], ["messages", "/client/messages"],
]

/** Raw server HTML (includes the RSC flight payload) + hydrated DOM text/HTML. */
async function grab(page, path) {
  const res = await page.goto(`${BASE}${path}`)
  await page.waitForLoadState("networkidle")
  const raw = await res.text()
  return { status: res.status(), raw, dom: await page.content(), text: await page.locator("body").innerText() }
}

function assertNever(name, blobs) {
  for (const [needle, label] of NEVER) {
    const hit = blobs.some((b) => b.includes(needle))
    check(`${name}: never shows ${label} (${needle.startsWith("ADMINONLY") || needle.startsWith("BONLY") ? "marker" : needle})`, !hit)
  }
}

const browser = await chromium.launch()
try {
  const A = await makeClient("A", { marker: "", nice: "Bayview Social Club" })
  const B = await makeClient("B", { marker: B_MARK, nice: `${B_MARK} Northgate Collective` })
  const [C] = must(await admin.from("clients").insert({ name: `Second Account ${tag}` }).select(), "client C")
  created.clients.push(C.id)
  const userA = await makeUser("a", [A.client.id])
  await makeUser("b", [B.client.id])
  const userM = await makeUser("multi", [A.client.id, C.id])
  const services = must(await admin.from("services").select("id, category, tiers").eq("active", true).order("sort"), "services")
  const priceLabels = [...new Set(services.flatMap((s) => s.tiers.map((t) => t.price_label)).filter(Boolean))]
  const firstCore = services.find((s) => s.category === "core")

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await signIn(ctx, userA.email)

  // 1. Every page renders and never leaks.
  for (const [key, path] of PAGES) {
    const g = await grab(page, path)
    check(`${key}: 200`, g.status === 200, String(g.status))
    check(`${key}: portal shell`, g.dom.includes('data-portal-state="ok"'))
    check(`${key}: shows client A`, g.text.includes("Bayview Social Club"))
    assertNever(key, [g.raw, g.dom])
  }

  // 2. Phase pill is client-facing; A's booked event = Confirmed, discovery event = Planning.
  {
    const g = await grab(page, "/client")
    const phase = (await page.locator("[data-portal-phase]").first().innerText()).trim()
    check("overview: phase pill client-facing", ["PLANNING", "CONFIRMED", "EVENT WEEK", "WRAPPED"].includes(phase.toUpperCase()), phase)
    check("overview: booked event shows Confirmed", phase.toUpperCase() === "CONFIRMED", phase)
    const daysText = (await page.locator("[data-portal-days]").innerText()).trim()
    const todayPT = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date())
    const expectDays = Math.round((Date.parse(`${day(45)}T12:00:00Z`) - Date.parse(`${todayPT}T12:00:00Z`)) / 86_400_000)
    check("overview: days to go inline (Pacific-time count)", new RegExp(`^${expectDays}\\s+days to go$`, "i").test(daysText), JSON.stringify(daysText))
    check("overview: no big countdown block", (await page.locator(".count").count()) === 0)
    check("sign out is a small text link", (await page.locator('[data-portal-signout].lnk').count()) === 1 && (await page.locator('[data-portal-signout].btn').count()) === 0)
    check("overview: next move = client to-do", (await page.locator("[data-portal-next]").innerText()).includes("Send final guest list"))
    check("overview: to-do box labelled 'Your to-do'", g.text.toUpperCase().includes("YOUR TO-DO") && !/your next move/i.test(g.text))
    check("overview: payment box labelled 'Next payment'", (await page.locator("[data-portal-next-label]").innerText()).trim().toUpperCase() === "NEXT PAYMENT")
    check("overview: LUPFR note shown", g.text.includes("Venue is locked in"))
    check("overview: tracker 8 steps", (await page.locator("[data-portal-tracker] li").count()) === 8)
    const ev2 = await grab(page, `/client/events?event=${A.event2.id}`)
    check("events: second event via tab", ev2.text.toUpperCase().includes("SPRING ROOFTOP LAUNCH"))
    check("events: discovery event shows Planning", (await page.locator("[data-portal-phase]").first().innerText()).trim().toUpperCase() === "PLANNING")
    assertNever("events?event=2", [ev2.raw, ev2.dom])
    const other = await grab(page, `/client/events?event=${B.event.id}`)
    check("events: other client's event id ignored", !other.raw.includes(B_MARK) && other.text.toUpperCase().includes("HARBOR LIGHTS GALA"))
  }

  // 3. To-dos: labels only for LUPFR items; tick a client to-do.
  {
    const g = await grab(page, "/client/todos")
    check("todos: LUPFR label shown", g.text.includes("Confirm venue walkthrough"))
    check("todos: unlabeled LUPFR to-do hidden", (await page.locator('[data-portal-todos="ours"] .row').count()) === 1)
    await page.locator(`[data-portal-todo-toggle="${A.todo.id}"]`).click()
    await page.waitForLoadState("networkidle")
    await page.waitForTimeout(500)
    const t = must(await admin.from("todos").select("done").eq("id", A.todo.id).single(), "reread todo")
    check("todos: tick marks done", t.done === true)
    await page.locator(`[data-portal-todo-toggle="${A.todo.id}"]`).click()
    await page.waitForTimeout(800)
    check("todos: tick again reopens", must(await admin.from("todos").select("done").eq("id", A.todo.id).single(), "reread").done === false)
  }

  // 4. Documents: no internal, unsafe link not clickable, signature pill.
  {
    const g = await grab(page, "/client/documents")
    check("documents: agreement + 2 shared", (await page.locator("[data-portal-doc]").count()) === 3)
    // No e-sign (owner, 2026-12-05): plain muted text, not a badge.
    const awaiting = page.locator("[data-portal-doc-status]", { hasText: "Awaiting signature — your producer will send it" })
    check("documents: awaiting signature is plain text, not a pill", (await awaiting.count()) === 1 && (await awaiting.evaluate((el) => !el.classList.contains("pill") && el.tagName === "SMALL")))
    check("documents: no 'Needs your signature' call to action", !/needs your signature|sign now/i.test(g.text))
    check("documents: javascript: link not rendered as a link", (await page.locator('a[href^="javascript:"]').count()) === 0)
    if (process.env.PORTAL_DEBUG) console.log("js-link context:", g.dom.slice(Math.max(0, g.dom.indexOf("javascript:alert") - 200), g.dom.indexOf("javascript:alert") + 40))
  }

  // 5. Payments (Phase 4): strip, next step, balance, schedule, Pay now / Receipt, contract, timeline.
  // Zelle (0008): payment_settings is ONE row shared with Production clients — read only, never written here
  // (owner, 2026-12-07). The checks follow whatever is live; the rendering itself (collapsed box, memo, note, limit)
  // is covered with fixed settings in tests/components/portal-zelle.behavior.test.tsx.
  const live = must(await admin.from("payment_settings").select("zelle, zelle_name, note, zelle_max_cents").eq("id", true).single(), "zelle settings")
  {
    const g = await grab(page, "/client/payments")
    const bal = await page.locator(`[data-portal-payments="${A.event.id}"] [data-portal-balance]`).innerText()
    check("payments: contracted $10,000 · paid $3,000 · balance $7,000", bal.includes("$10,000") && bal.includes("$3,000") && bal.includes("$7,000"), bal)
    const strip = await page.locator(`[data-portal-status="${A.event.id}"] [data-portal-strip]`).evaluateAll((els) => els.map((e) => `${e.dataset.portalStrip}:${e.dataset.state}`))
    check("payments: strip Signed+Deposit done, Payments current, Event future", strip.join(",") === "signed:done,deposit:done,payments:current,event:future", strip.join(","))
    const labels = (await page.locator(`[data-portal-status="${A.event.id}"] .cx-strip`).innerText()).toUpperCase()
    check("payments: strip labels", ["SIGNED", "DEPOSIT", "PAYMENTS", "EVENT"].every((l) => labels.includes(l)), labels)
    const stripDates = await page.locator(`[data-portal-status="${A.event.id}"] [data-portal-strip-date]`).evaluateAll((els) => els.map((e) => `${e.closest("[data-portal-strip]").dataset.portalStrip}:${e.textContent}`))
    check('strip: Signed shows the contract "Signed on" day only', stripDates.join(",") === "signed:Nov 10", stripDates.join(","))
    check("contract row: Signed Nov 10 (signed_at, not upload time)", (await page.locator(`[data-portal-contract="${A.event.id}"]`).innerText()).includes("Signed Nov 10"))
    const nextText = (await page.locator(`[data-portal-status="${A.event.id}"] [data-portal-next-text]`).innerText()).trim()
    const d15 = new Date(`${day(15)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
    check("payments: next step = Second installment due <invoice due date>", nextText === `Second installment due ${d15}`, nextText)
    check("payments: next step Pay › → hosted invoice", (await page.locator(`[data-portal-status="${A.event.id}"] [data-portal-next-pay]`).getAttribute("href")) === "https://invoice.stripe.com/i/test-second")
    const rows = await page.locator(`[data-portal-payments="${A.event.id}"] [data-portal-installment]`).evaluateAll((els) => els.map((e) => e.dataset.status))
    check("payments: 3 rows in due order, void hidden", rows.join(",") === "paid,invoiced,scheduled", rows.join(","))
    check("payments: exactly one Pay now, on the invoiced row", (await page.locator("[data-portal-pay]").count()) === 1 && (await page.locator("[data-portal-pay]").getAttribute("href")) === "https://invoice.stripe.com/i/test-second")
    check("payments: Receipt on the paid row (invoice PDF)", (await page.locator("[data-portal-receipt]").getAttribute("href")) === "https://pay.stripe.com/invoice/test-deposit/pdf")
    check("payments: scheduled row shows status, no link", (await page.locator('[data-status="scheduled"] a').count()) === 0)
    check("payments: no other manual methods or bank details", !/venmo|routing|account number|instructions|mail a check/i.test(g.text) && !/pay_to|mail_to/.test(g.raw))
    // Zelle follows the LIVE settings: unpaid rows (invoiced $4,500, scheduled $2,500) at/below the limit, never paid.
    const pay = `[data-portal-payments="${A.event.id}"]`
    const on = Boolean(live.zelle?.trim())
    const max = live.zelle_max_cents == null ? Infinity : Number(live.zelle_max_cents)
    const expectZ = on ? [["invoiced", 450_000], ["scheduled", 250_000]].filter(([, c]) => c <= max).map(([s]) => s) : []
    const zRows = await page.locator(`${pay} [data-portal-zelle]`).evaluateAll((els) => els.map((e) => e.closest("[data-status]").dataset.status))
    check(`zelle (live: ${on ? `on${max === Infinity ? "" : `, hidden above ${max / 100}`}` : "off"}): rows match the settings, never on paid`, zRows.join(",") === expectZ.join(","), zRows.join(","))
    check("zelle: Pay now stays the primary button", (await page.locator(`${pay} [data-status="invoiced"] [data-portal-pay]`).getAttribute("class")).includes("pri"))
    if (expectZ.length) {
      const zr = page.locator(`${pay} [data-status="${expectZ[0]}"]`)
      check("zelle: collapsed by default", !(await zr.locator("details[data-portal-zelle]").evaluate((d) => d.open)))
      await zr.locator("details[data-portal-zelle] summary").click()
      check("zelle: recipient from payment_settings", (await zr.locator("[data-portal-zelle-to]").innerText()).includes(live.zelle.trim()))
      const label = expectZ[0] === "invoiced" ? "Second installment" : "Final balance"
      check("zelle: memo = event name — installment label", (await zr.locator("[data-portal-zelle-memo]").innerText()).trim() === `${A.event.name} — ${label}`)
      if (live.note?.trim()) check("zelle: note from payment_settings", (await zr.locator("[data-portal-zelle-note]").innerText()).trim() === live.note.trim())
    }
    check("zelle: overview Next payment box stays Stripe-only", await (async () => { await grab(page, "/client"); return (await page.locator("[data-portal-zelle]").count()) === 0 })())
    if (SHOTS && expectZ.includes("invoiced")) {
      const phone = await browser.newContext({
        viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, storageState: await page.context().storageState(),
      })
      const pp = await phone.newPage()
      await pp.goto(`${BASE}/client/payments`)
      await pp.waitForLoadState("load")
      const row = pp.locator(`${pay} [data-status="invoiced"]`)
      await row.locator("details[data-portal-zelle] summary").click()
      // Screen as the client sees it: Schedule card from its top, Zelle open under Pay now (tab bar stays fixed).
      await pp.evaluate((sel) => { const el = document.querySelector(sel); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 70) }, pay)
      await pp.waitForTimeout(300)
      await pp.screenshot({ path: `${SHOTS}/payments-zelle-390.png` })
      await pp.addStyleTag({ content: ".pt nav{display:none!important}" })
      await pp.locator(pay).screenshot({ path: `${SHOTS}/payments-zelle-card-390.png` })
      await phone.close()
    }
    await grab(page, "/client/payments")
    check("payments: discovery event without contract/schedule skipped", (await page.locator(`[data-portal-payments="${A.event2.id}"]`).count()) === 0)
    check("payments: contract signed + download", (await page.locator(`[data-portal-contract="${A.event.id}"] [data-portal-contract-download]`).count()) === 1)

    const ev = await grab(page, "/client/events")
    check("events: status strip + next step", (await page.locator(`[data-portal-status="${A.event.id}"] [data-portal-next-step]`).count()) === 1)
    const tl = await page.locator("[data-portal-activity]").evaluateAll((els) => els.map((e) => e.dataset.portalActivity))
    check("events: timeline shows client-safe entries only (newest first; Contract signed on its Signed on day)",
      tl.join(",") === "invoice.sent,payment.received,contract.signed", tl.join(","))
    const signedTl = await page.locator('[data-portal-activity="contract.signed"] time').innerText()
    check("events: Contract signed entry dated Nov 10 (not the upload day)", signedTl.trim() === "Nov 10", signedTl)
    assertNever("events (timeline)", [ev.raw, ev.dom])
    await grab(page, `/client/events?event=${A.event2.id}`)
    check("events 2: unsigned contract is the next step", (await page.locator("[data-portal-next-text]").innerText()).trim() === "Your contract is being prepared"
      && (await page.locator("[data-portal-next-label]").innerText()).trim().toUpperCase() === "NEXT STEP")
    const groups = await page.locator("[data-portal-semester]").evaluateAll((els) => els.map((g) => ({
      label: g.dataset.portalSemester, past: g.classList.contains("past"), names: [...g.querySelectorAll(".chip")].map((c) => c.textContent.trim()),
    })))
    check("events: switcher grouped by semester, upcoming first, past last",
      groups.length >= 2 && groups.every((g) => /^(Spring|Summer|Fall) \d{4}$/.test(g.label))
      && groups[0].names[0].includes("Harbor Lights Gala") && !groups[0].past
      && groups.at(-1).past && groups.at(-1).names.some((n) => n.includes("Fall Kickoff Mixer"))
      && groups.flatMap((g) => g.names).length === 3, JSON.stringify(groups))
    const ov = await grab(page, "/client")
    check("overview: strip + remaining $7,000", (await page.locator("[data-portal-status]").count()) === 1 && (await page.locator("[data-portal-remaining]").innerText()).trim() === "$7,000")
    assertNever("overview (phase 4)", [ov.raw, ov.dom])

    // Contract download: own event → 303 to a short-lived signed URL serving the PDF; anything else → 404.
    const r = await page.request.get(`${BASE}/api/portal/contract/${A.event.id}`, { maxRedirects: 0 })
    const loc = r.headers()["location"] ?? ""
    check("contract: own event → 303 signed URL, no-store", r.status() === 303 && loc.includes("/storage/v1/object/sign/client-docs/") && /no-store/.test(r.headers()["cache-control"] ?? ""), `${r.status()} ${loc.slice(0, 60)}`)
    const pdf = loc ? await (await fetch(loc)).text() : ""
    check("contract: signed URL serves the uploaded PDF", pdf.includes(tag))
    for (const [label, id] of [["other client's event", B.event.id], ["own event without a contract", A.event2.id], ["unknown id", "00000000-0000-4000-8000-000000000000"], ["not a uuid", "x"]]) {
      const res = await page.request.get(`${BASE}/api/portal/contract/${id}`, { maxRedirects: 0 })
      check(`contract: ${label} → 404`, res.status() === 404, String(res.status()))
    }
    const anon = await browser.newContext()
    const out = await anon.request.get(`${BASE}/api/portal/contract/${A.event.id}`, { maxRedirects: 0 })
    check("contract: signed out → 404", out.status() === 404, String(out.status()))
    await anon.close()
    const docs = await grab(page, "/client/documents")
    check("documents: signed contract row links to the download route", (await page.locator(`[data-portal-signed-contract="${A.event.id}"] a`).getAttribute("href")) === `/api/portal/contract/${A.event.id}`)
    check("documents: no storage path in the page", !docs.raw.includes("/agreement/") && !docs.dom.includes("/agreement/"))
  }

  // 6. Messages: post one.
  {
    await grab(page, "/client/messages")
    const text = `Can we add a photo booth? ${tag}`
    await page.locator("[data-portal-message-form] textarea").fill(text)
    await page.getByRole("button", { name: /post/i }).click()
    await page.locator("[data-portal-messages]", { hasText: text }).waitFor({ timeout: 15000 })
    const html = await page.locator("[data-portal-messages]").innerText()
    check("messages: posted message appears as You", html.includes(text) && /You ·/.test(html))
    const rows = must(await admin.from("messages").select("author_role, author_id").eq("client_id", A.client.id).eq("text", text), "msg")
    check("messages: stored as client author", rows.length === 1 && rows[0].author_role === "client" && rows[0].author_id === userA.id)
  }

  // 7. Services: request + remove (first core service).
  {
    await grab(page, "/client")
    await page.locator(`[data-portal-service-request="${firstCore.id}"]`).click()
    await page.locator(`[data-portal-service-remove="${firstCore.id}"]`).waitFor({ timeout: 15000 })
    const live = must(await admin.from("service_requests").select("id, status, tier").eq("event_id", A.event.id).eq("service_id", firstCore.id), "sr")
    check("services: request stored", live.length === 1 && live[0].status === "requested" && live[0].tier === "starter")
    await page.locator(`[data-portal-service-remove="${firstCore.id}"]`).click()
    await page.locator(`[data-portal-service-request="${firstCore.id}"]`).waitFor({ timeout: 15000 })
    const after = must(await admin.from("service_requests").select("status").eq("event_id", A.event.id).eq("service_id", firstCore.id), "sr2")
    check("services: remove sets removed", after.length === 1 && after[0].status === "removed")
  }

  // 8. No service prices anywhere in /client (owner, 2026-12-05), whatever the admin show_prices setting says.
  // portal_settings is shared with Production: read only (owner, 2026-12-07). "Whatever the setting" is proven by the
  // unit guard that loadServices never selects price_label; here we check the live value.
  {
    const showPrices = must(await admin.from("portal_settings").select("show_prices").eq("id", true).single(), "settings").show_prices
    for (const setting of [showPrices]) {
      for (const path of ["/client", "/client/events"]) {
        const g = await grab(page, path)
        check(`prices: no service price in ${path} HTML/RSC (show_prices=${setting})`, !priceLabels.some((p) => g.raw.includes(p) || g.dom.includes(p)))
        check(`prices: no minimums or "indicative" copy in ${path} (show_prices=${setting})`, !/full-service|minimum|\$1,500|indicative|price_label/i.test(g.raw)
          && !/\$5,000(?!\s*per day)(?![^<]{0,60}per day)/.test(g.raw.replaceAll("$1,000–$5,000 per day", "")))
      }
    }
    const g = await grab(page, "/client")
    check("prices: copy says producer will quote", g.text.includes("Your producer will quote each one."))
    check("services: pass-through note, no dollar amounts", (await page.locator("[data-portal-services-note]").innerText()).trim() === "Venue, food, alcohol, transportation and talent are quoted separately.")
    check("services: tiers, descriptions and Add to event still there", (await page.locator(".svc .seg button").count()) >= 3 && (await page.locator("[data-portal-service-request]").count()) > 0)
  }

  // 9. Phone layouts + screenshots (B data never present at any size).
  {
    if (SHOTS) mkdirSync(SHOTS, { recursive: true })
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
    const p = await signIn(phone, userA.email)
    for (const width of [320, 390, 430]) {
      await p.setViewportSize({ width, height: 844 })
      for (const [key, path] of PAGES) {
        await p.goto(`${BASE}${path}`)
        await p.waitForLoadState("networkidle")
        const m = await p.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: window.innerWidth }))
        check(`${key} @${width}px: no horizontal overflow`, m.doc <= m.vw, `${m.doc} > ${m.vw}`)
        const nav = await p.locator('nav[aria-label="Client portal"]').boundingBox()
        check(`${key} @${width}px: bottom tab bar`, !!nav && nav.y + nav.height >= 844 - 2 && nav.y > 700, JSON.stringify(nav))
        check(`${key} @${width}px: exactly one fixed tab bar`, (await p.locator(".pt nav").count()) === 1)
        if (key === "events") {
          const tabs = await p.locator("[data-portal-event-tabs]").boundingBox()
          check(`events @${width}px: event tabs in page flow (not fixed)`, !!tabs && tabs.y < 400, JSON.stringify(tabs))
        }
        if (key === "overview") {
          const track = await p.locator("[data-portal-tracker]").boundingBox()
          check(`overview @${width}px: planning tracker starts on the first screen`, !!track && track.y < 760, JSON.stringify(track))
        }
        if (SHOTS && width === 390) {
          await p.screenshot({ path: `${SHOTS}/${key}-390.png` })
          if (["overview", "events", "payments", "documents"].includes(key)) {
            // Full-page capture: park the fixed tab bar at the page bottom so it doesn't land mid-image.
            const styleEl = await p.addStyleTag({ content: ".pt nav{position:absolute!important;bottom:auto!important;top:calc(100% - 80px)!important}.pt{position:relative}" })
            await p.screenshot({ path: `${SHOTS}/${key}-390-full.png`, fullPage: true })
            await styleEl.evaluate((el) => el.remove())
          }
        }
      }
    }
    await phone.close()
    if (SHOTS) {
      await page.setViewportSize({ width: 1440, height: 900 })
      for (const [key, path] of PAGES.filter(([k]) => ["overview", "events", "payments", "documents"].includes(k))) {
        await page.goto(`${BASE}${path}`)
        await page.waitForLoadState("networkidle")
        await page.screenshot({ path: `${SHOTS}/${key}-1440-full.png`, fullPage: true })
      }
    }
  }

  // 10. Client switcher: only own clients; a foreign id is ignored.
  {
    const mctx = await browser.newContext()
    const p = await signIn(mctx, userM.email)
    const options = await p.locator("#portal-client option").evaluateAll((os) => os.map((o) => o.value))
    check("switcher: offers exactly the member's clients", options.length === 2 && options.includes(A.client.id) && options.includes(C.id))
    await p.locator("#portal-client").selectOption(C.id)
    await p.getByRole("button", { name: "Switch" }).click()
    await p.waitForLoadState("networkidle")
    check("switcher: switches to C", (await p.locator(".crumb").innerText()).includes("Second Account"))
    await p.evaluate((bid) => {
      const sel = document.querySelector("#portal-client")
      const o = document.createElement("option")
      o.value = bid
      o.textContent = "tampered"
      sel.appendChild(o)
      sel.value = bid
    }, B.client.id)
    await p.getByRole("button", { name: "Switch" }).click()
    await p.waitForLoadState("networkidle")
    const raw = await (await p.goto(`${BASE}/client`)).text()
    check("switcher: foreign client id ignored", !raw.includes(B_MARK))
    await mctx.close()
  }
  await ctx.close()
} catch (err) {
  failures.push(`crashed: ${err instanceof Error ? err.message : String(err)}`)
} finally {
  await browser.close()
  for (const id of created.users) await admin.auth.admin.deleteUser(id).catch(() => {})
  if (created.clients.length) await admin.from("clients").delete().in("id", created.clients)
  if (created.files.length) await admin.storage.from("client-docs").remove(created.files)
}

console.log(`verify-portal-pages: ${passed} passed, ${failures.length} failed`)
for (const f of failures) console.log(`  FAIL ${f}`)
process.exit(failures.length ? 1 : 0)
