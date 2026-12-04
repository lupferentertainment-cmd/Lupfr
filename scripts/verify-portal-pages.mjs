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
 *   - hidden prices never reach the page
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
const created = { users: [], clients: [] }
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
  ["next_action", "column name"], ["value_note", "column name"],
  [B_MARK, "client B data"],
  [INTERNAL_HOST, "internal document link"],
]

async function makeClient(label, { marker, nice }) {
  const [c] = must(await admin.from("clients").insert({ name: nice, type: `${SECRET} client type` }).select(), `client ${label}`)
  created.clients.push(c.id)
  const steps = ["done", "done", "done", "doing", "doing", "todo", "todo", "todo"]
  const [ev] = must(await admin.from("events").insert({
    client_id: c.id, name: `${marker ? `${marker} ` : ""}Harbor Lights Gala`, brand: "SEA//SIDE", sales_stage: "booked", date: day(45),
    start_time: "7:00 PM", end_time: "11:30 PM", venue: "Pier 27 Cruise Terminal", address: "Pier 27, The Embarcadero, San Francisco, CA",
    guests: "180", brief: "Sunset boarding, live DJ set, champagne toast at 9.", arrival_notes: "Boarding opens 6:30 PM at the north gangway.",
    dress_code: "Cocktail · navy & gold", age_policy: "21+", ticket_url: "https://example.com/tickets", day_of_contact: "Producer on site · events@lupfr.com",
    steps,
  }).select(), "event")
  const [ev2] = must(await admin.from("events").insert({
    client_id: c.id, name: `${marker ? `${marker} ` : ""}Spring Rooftop Launch`, brand: "HIGH//RISE", sales_stage: "discovery", date: day(140),
    time_note: "Evening", location: "Los Angeles", steps: ["done", "doing", "todo", "todo", "todo", "todo", "todo", "todo"],
  }).select(), "event 2")
  for (const e of [ev, ev2]) {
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
  must(await admin.from("payments").insert([
    { client_id: c.id, label: "Deposit", amount: 3000, due: day(-20), paid: true },
    { client_id: c.id, label: "Second installment", amount: 4500, due: day(15) },
    { client_id: c.id, label: "Final balance", amount: 2500, due: day(40) },
  ], { defaultToNull: false }), "payments")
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
let prevShowPrices = null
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
    check("documents: needs-signature pill", g.text.toUpperCase().includes("NEEDS YOUR SIGNATURE"))
    check("documents: javascript: link not rendered as a link", (await page.locator('a[href^="javascript:"]').count()) === 0)
    if (process.env.PORTAL_DEBUG) console.log("js-link context:", g.dom.slice(Math.max(0, g.dom.indexOf("javascript:alert") - 200), g.dom.indexOf("javascript:alert") + 40))
  }

  // 5. Payments: totals.
  {
    const g = await grab(page, "/client/payments")
    check("payments: paid $3,000 of $10,000", g.text.includes("$3,000") && g.text.includes("$10,000"))
    check("payments: remaining $7,000", g.text.includes("$7,000"))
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

  // 8. Hidden prices never reach the page.
  {
    prevShowPrices = must(await admin.from("portal_settings").select("show_prices").eq("id", true).single(), "settings").show_prices
    const shown = await grab(page, "/client")
    check("prices: visible when enabled", priceLabels.some((p) => shown.raw.includes(p)))
    must(await admin.from("portal_settings").update({ show_prices: false }).eq("id", true), "hide prices")
    const hidden = await grab(page, "/client")
    check("prices: none in HTML/RSC when hidden", !priceLabels.some((p) => hidden.raw.includes(p) || hidden.dom.includes(p)))
    check("prices: copy says producer will quote", hidden.text.includes("Your producer will quote each one."))
    must(await admin.from("portal_settings").update({ show_prices: prevShowPrices }).eq("id", true), "restore prices")
    prevShowPrices = null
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
          if (key === "overview") await p.screenshot({ path: `${SHOTS}/${key}-390-full.png`, fullPage: true })
        }
      }
    }
    await phone.close()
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
  if (prevShowPrices !== null) await admin.from("portal_settings").update({ show_prices: prevShowPrices }).eq("id", true)
  for (const id of created.users) await admin.auth.admin.deleteUser(id).catch(() => {})
  if (created.clients.length) await admin.from("clients").delete().in("id", created.clients)
}

console.log(`verify-portal-pages: ${passed} passed, ${failures.length} failed`)
for (const f of failures) console.log(`  FAIL ${f}`)
process.exit(failures.length ? 1 : 0)
