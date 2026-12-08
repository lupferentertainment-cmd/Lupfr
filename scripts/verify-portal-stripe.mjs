#!/usr/bin/env bun
/**
 * Client portal admin × Stripe TEST mode — real browser against a LOCAL dev server + the live portal project.
 *
 *   # same test-only admin env as verify-portal-admin, plus a TEST Stripe key in .env.local:
 *   ADMIN_PASSWORD=… ADMIN_SESSION_SECRET=… ADMIN_TOTP_SECRET=<base32> bunx next dev -p 3100
 *   ADMIN_PASSWORD=… ADMIN_TOTP_SECRET=… bun scripts/verify-portal-stripe.mjs http://localhost:3100 [screenshot-dir]
 *
 * On a throwaway client/event: Send invoice (overdue → 7 days; future → days until due), Void from the ⋯ menu,
 * signed-contract PDF upload. Checks the portal rows AND the Stripe invoices. Refuses to run unless
 * STRIPE_SECRET_KEY is a test key. Deletes the client (cascade), its files and the Stripe test customer at the end.
 */
import { chromium } from "playwright"
import { createClient } from "@supabase/supabase-js"
import Stripe from "stripe"
import { createHmac } from "node:crypto"
import { mkdirSync } from "node:fs"

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "")
const OUT = process.argv[3] ?? null
const REF = "fdkmdaroowygygbsxues"
const KEY = process.env.STRIPE_SECRET_KEY?.trim() ?? ""
if (!/^(sk|rk)_test_/.test(KEY)) {
  console.error("verify-portal-stripe: refusing to run — STRIPE_SECRET_KEY must be a Stripe TEST key.")
  process.exit(1)
}
const url = process.env.PORTAL_SUPABASE_URL?.trim()
if (!url?.includes(REF) || !process.env.PORTAL_SUPABASE_SERVICE_ROLE_KEY || !process.env.ADMIN_PASSWORD || !process.env.ADMIN_TOTP_SECRET) {
  console.error(`verify-portal-stripe: PORTAL_SUPABASE_URL (${REF}), PORTAL_SUPABASE_SERVICE_ROLE_KEY, ADMIN_PASSWORD and ADMIN_TOTP_SECRET required.`)
  process.exit(1)
}
if (OUT) mkdirSync(OUT, { recursive: true })
const stripe = new Stripe(KEY, { apiVersion: "2026-11-18.endive" })
const db = createClient(url, process.env.PORTAL_SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

let passed = 0
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`)
  if (ok) passed++
  else failed++
}
const must = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`)
  return data
}

function b32(s) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = 0
  let v = 0
  const out = []
  for (const ch of s.replace(/[\s=-]/g, "").toUpperCase()) {
    v = (v << 5) | A.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      out.push((v >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}
function totp() {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const h = createHmac("sha1", b32(process.env.ADMIN_TOTP_SECRET)).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0")
}
const pacificToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date())
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
const shot = async (locator, name) => { if (OUT) await locator.screenshot({ path: `${OUT}/${name}.png` }) }

const client = must(await db.from("clients").insert({ name: "ZZ Stripe test client (delete me)", type: "Test" }).select().single(), "client")
const customerIds = new Set()
const browser = await chromium.launch()
try {
  const event = must(await db.from("events").insert({ client_id: client.id, name: "Stripe test event", date: "2027-02-01" }).select().single(), "event")
  const [dep, bal] = must(await db.from("payment_installments").insert([
    { event_id: event.id, label: "Test deposit", amount_cents: 50000, due_date: "2026-12-01", status: "scheduled", method: "stripe" },
    { event_id: event.id, label: "Test balance", amount_cents: 125000, due_date: "2027-01-20", status: "scheduled", method: "stripe" },
  ]).select().order("due_date"), "installments")
  const eventUrl = `${BASE}/admin/events/${event.id}` // deal page (portal v2 phase 2)
  const acts = async () => must(await db.from("activity_log").select("type, message").eq("event_id", event.id).order("created_at"), "activity")

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const p = await ctx.newPage()
  await p.goto(`${BASE}/admin/login`)
  await p.locator('input[name="username"]').fill(process.env.ADMIN_USERNAME?.trim() || "will@lupfr.com")
  await p.locator('input[name="password"]').fill(process.env.ADMIN_PASSWORD)
  await p.locator('input[name="code"]').fill(totp())
  await p.getByRole("button", { name: /^Sign in$/i }).click()
  await p.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 30000 })

  if (OUT) {
    // iPhone view of the Send invoice sheet (opened, not submitted).
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    await phone.addCookies(await ctx.cookies())
    const m = await phone.newPage()
    await m.goto(eventUrl, { waitUntil: "networkidle" })
    await m.locator('[data-admin-open="send-invoice"]').first().click()
    await m.waitForTimeout(400)
    await m.screenshot({ path: `${OUT}/send-sheet-390.png` })
    await phone.close()
  }

  // ---- 1. Send invoice on the overdue deposit (no portal member → the bill-to email is typed)
  await p.goto(eventUrl, { waitUntil: "networkidle" })
  check("Send invoice is filled (deposit has a due date)", (await p.locator('[data-admin-open="send-invoice"]').getAttribute("class")).includes("pri"))
  await p.locator('[data-admin-open="send-invoice"]').click()
  const form = p.locator('dialog[open] form[data-admin-form="send-invoice"]')
  check("sheet explains the 7-day rule for a past due date", await form.locator("[data-admin-past-due]").isVisible())
  check("sheet shows Stripe test mode", await form.locator('[data-admin-stripe-mode="test"]').isVisible())
  check("bill-to email not prefilled without a portal member", (await form.locator('input[name="email"]').inputValue()) === "")
  await form.locator('input[name="email"]').fill("will@lupfr.com")
  await form.getByRole("button", { name: "Send invoice" }).click()
  await p.locator('[data-admin-action="open-invoice"]').waitFor({ timeout: 60000 })
  const sentDep = must(await db.from("payment_installments").select("*").eq("id", dep.id).single(), "dep")
  check("deposit status invoiced", sentDep.status === "invoiced")
  check("stores invoice id / hosted url / pdf url / livemode=false",
    sentDep.stripe_invoice_id?.startsWith("in_") && sentDep.hosted_invoice_url?.startsWith("https://")
    && sentDep.invoice_pdf_url?.startsWith("https://") && sentDep.livemode === false)
  check("scheduled due date unchanged", sentDep.due_date === "2026-12-01")
  const inv = await stripe.invoices.retrieve(sentDep.stripe_invoice_id)
  customerIds.add(typeof inv.customer === "string" ? inv.customer : inv.customer.id)
  check("Stripe: open, send_invoice, $500", inv.status === "open" && inv.collection_method === "send_invoice" && inv.amount_due === 50000, `${inv.status} ${inv.amount_due}`)
  check("Stripe: metadata {event_id, installment_id}", inv.metadata.event_id === event.id && inv.metadata.installment_id === dep.id)
  check("Stripe: card + us_bank_account", JSON.stringify(inv.payment_settings.payment_method_types) === '["card","us_bank_account"]')
  const dueDays = Math.round((inv.due_date - inv.status_transitions.finalized_at) / 86400)
  check("Stripe: past due → due 7 days after sending", dueDays === 7, `${dueDays}d`)
  check("Stripe: billed to the typed email", inv.customer_email === "will@lupfr.com")
  check("client.stripe_customer_id saved", must(await db.from("clients").select("stripe_customer_id").eq("id", client.id).single(), "c").stripe_customer_id === inv.customer)
  check("activity: client-safe invoice.sent", (await acts()).some((a) => a.type === "invoice.sent" && a.message === "Invoice sent: Test deposit"))
  // Owner rule (0006): invoiced rows show + judge overdue by the Stripe due date; the original stays in the details.
  const pacificOf = (unix) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(unix * 1000))
  check("invoice due date stored (Pacific day of Stripe's due date)", sentDep.invoice_due_date === pacificOf(inv.due_date), sentDep.invoice_due_date)
  const depRow = p.locator(`[data-admin-installment="${dep.id}"]`)
  check("re-invoiced row is no longer overdue", (await depRow.getAttribute("data-status")) === "invoiced")
  check("Payments box: no overdue rows left", (await p.locator('[data-admin-payments-card] [data-status="overdue"]').count()) === 0)
  await p.locator(`[data-admin-open="installment-menu-${dep.id}"]`).click()
  check("details keep 'Originally due Dec 1, 2026'", (await p.locator("dialog[open] [data-admin-original-due]").innerText()).includes("Originally due Dec 1, 2026"))
  await p.keyboard.press("Escape")
  await shot(p.locator("[data-admin-payments-card]"), "invoiced-card-1440")

  // ---- 2. Void it from the ⋯ menu
  await p.locator(`[data-admin-open="installment-menu-${dep.id}"]`).click()
  const vf = p.locator(`dialog[open] form[data-admin-form="void-invoice-${dep.id}"]`)
  await vf.locator('input[name="confirm"]').check()
  await vf.getByRole("button", { name: "Void invoice" }).click()
  await p.waitForFunction((id) => document.querySelector(`[data-admin-installment="${id}"]`)?.getAttribute("data-status") === "void", dep.id, { timeout: 60000 })
  check("deposit void locally", must(await db.from("payment_installments").select("status").eq("id", dep.id).single(), "d").status === "void")
  check("deposit void in Stripe", (await stripe.invoices.retrieve(sentDep.stripe_invoice_id)).status === "void")
  check("activity: admin-only invoice.voided", (await acts()).some((a) => a.type === "invoice.voided"))

  // ---- 3. The balance is next now (future due date → days until due, same customer)
  await p.goto(eventUrl, { waitUntil: "networkidle" })
  const balSend = p.locator(`[data-admin-installment="${bal.id}"] [data-admin-open="send-invoice"]`)
  check("next action moved to the balance", (await balSend.count()) === 1)
  await balSend.click()
  const f2 = p.locator('dialog[open] form[data-admin-form="send-invoice"]')
  await f2.locator('input[name="email"]').fill("will@lupfr.com")
  await f2.getByRole("button", { name: "Send invoice" }).click()
  await p.locator('[data-admin-action="open-invoice"]').waitFor({ timeout: 60000 })
  const sentBal = must(await db.from("payment_installments").select("*").eq("id", bal.id).single(), "bal")
  const inv2 = await stripe.invoices.retrieve(sentBal.stripe_invoice_id)
  const expected = daysBetween(pacificToday(), "2027-01-20")
  const got = Math.round((inv2.due_date - inv2.status_transitions.finalized_at) / 86400)
  check("Stripe: future due date → days until due", got === expected, `${got}d vs ${expected}d`)
  check("same Stripe customer reused", inv2.customer === inv.customer)

  // ---- 3b. Client paid this INVOICED balance by Zelle → Mark paid closes the Stripe invoice out of band (2026-12-06)
  await p.goto(eventUrl, { waitUntil: "networkidle" })
  await p.locator(`[data-admin-open="installment-menu-${bal.id}"]`).click()
  const mp = p.locator(`dialog[open] form[data-admin-form="mark-paid-${bal.id}"]`)
  check("invoiced row offers Mark paid (Zelle preselected, explains the Stripe close)", (await mp.count()) === 1
    && (await mp.locator('select[name="method"]').inputValue()) === "zelle" && (await mp.locator("[data-admin-markpaid-note]").innerText()).includes("paid outside Stripe"))
  await mp.getByRole("button", { name: "Mark paid" }).click()
  await p.waitForFunction((id) => document.querySelector(`[data-admin-installment="${id}"]`)?.getAttribute("data-status") === "paid", bal.id, { timeout: 60000 })
  const paidBal = must(await db.from("payment_installments").select("status, method, stripe_invoice_id, amount_paid_cents").eq("id", bal.id).single(), "bal paid")
  check("row paid by Zelle, invoice id kept", paidBal.status === "paid" && paidBal.method === "zelle" && paidBal.stripe_invoice_id === inv2.id, JSON.stringify(paidBal))
  const closed = await stripe.invoices.retrieve(inv2.id)
  check("Stripe invoice closed: paid, no charge (Pay link no longer takes money)", closed.status === "paid" && closed.amount_remaining === 0, `${closed.status} ${closed.amount_remaining}`)
  check("activity: one client-safe Payment received", (await acts()).filter((a) => a.type === "payment.received" && a.message === "Payment received: Test balance").length === 1)
  // ---- 4. Signed contract PDF upload, with a chosen "Signed on" day (not the upload day)
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n")
  const pDay = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(iso))
  // One compact row (2026-12-07): the Signed on field exists only inside the Upload / Replace PDF step.
  check("contract row: no date field outside the upload step", (await p.locator('[data-admin-contract] input[type="date"]:visible').count()) === 0)
  await p.locator('[data-admin-open="contract-upload"]').click()
  const signedOnInput = p.locator("dialog[open] [data-admin-contract-signed-on]")
  check("upload: Signed on defaults to today (Pacific)", (await signedOnInput.inputValue()) === pacificToday())
  await signedOnInput.fill("2026-11-18")
  await p.locator("[data-admin-contract-file]").setInputFiles({ name: "signed.pdf", mimeType: "application/pdf", buffer: pdf })
  await p.locator("[data-admin-contract-link]").waitFor({ timeout: 60000 })
  const ev = must(await db.from("events").select("contract_status, signed_at, signed_contract_path").eq("id", event.id).single(), "ev")
  check("contract signed on the chosen day, not the upload day", ev.contract_status === "signed" && pDay(ev.signed_at) === "2026-11-18", ev.signed_at)
  const signedAct = async () => must(await db.from("activity_log").select("id, created_at").eq("event_id", event.id).eq("type", "contract.signed"), "act")
  const act0 = await signedAct()
  check("one Contract signed entry (insert-only log; the client timeline shows it on signed_at's day)", act0.length === 1)
  const pill = await p.locator("[data-admin-contract-state]").innerText()
  check("row shows Signed Nov 18, 2026", /signed nov 18, 2026/i.test(pill), pill)
  check("row has View PDF + Replace PDF", (await p.locator("[data-admin-contract-link]").innerText()) === "View PDF"
    && /replace pdf/i.test(await p.locator('[data-admin-open="contract-upload"]').innerText()))
  // ✎ next to the date: edit it afterwards (no re-upload); a future date is refused.
  await p.locator('[data-admin-open="contract-signed-on"]').click()
  const df = p.locator('dialog[open] form[data-admin-form="contract-signed-on"]')
  check("Signed on edit form prefilled with the stored day", (await df.locator('input[name="signed_on"]').inputValue()) === "2026-11-18")
  await df.locator('input[name="signed_on"]').evaluate((el) => el.removeAttribute("max"))
  await df.locator('input[name="signed_on"]').fill("2099-01-01")
  await df.locator('button[type="submit"]').click()
  await df.locator("[data-admin-error]", { hasText: "not in the future" }).waitFor({ timeout: 15000 })
  check("future Signed on refused, nothing saved", pDay(must(await db.from("events").select("signed_at").eq("id", event.id).single(), "e").signed_at) === "2026-11-18")
  await df.locator('input[name="signed_on"]').fill("2026-11-20")
  await df.locator('button[type="submit"]').click()
  await p.locator("[data-admin-flash]", { hasText: "Nov 20, 2026" }).waitFor({ timeout: 15000 })
  await p.locator("[data-admin-contract-state]", { hasText: "Nov 20, 2026" }).waitFor({ timeout: 15000 })
  await p.locator('[data-admin-open="contract-upload"]').click()
  check("Replace PDF step defaults to the stored signed day", (await p.locator("dialog[open] [data-admin-contract-signed-on]").inputValue()) === "2026-11-20")
  await p.keyboard.press("Escape")
  const ev2 = must(await db.from("events").select("signed_at, signed_contract_path").eq("id", event.id).single(), "e2")
  check("date edited without re-upload (same PDF)", pDay(ev2.signed_at) === "2026-11-20" && ev2.signed_contract_path === ev.signed_contract_path, ev2.signed_at)
  check("activity log untouched by the date edit", JSON.stringify(await signedAct()) === JSON.stringify(act0))
  check("date edit audited", (must(await db.from("audit_log").select("after").eq("row_id", event.id).eq("table_name", "events"), "audit")).some((r) => r.after?.signed_at && pDay(r.after.signed_at) === "2026-11-20"))
  check("path scoped to client-docs/{client}/agreement/", ev.signed_contract_path?.startsWith(`${client.id}/agreement/${event.id}-signed-`))
  const listed = must(await db.storage.from("client-docs").list(`${client.id}/agreement`), "list")
  check("PDF stored in the private bucket", listed.some((o) => `${client.id}/agreement/${o.name}` === ev.signed_contract_path && o.metadata?.mimetype === "application/pdf"))
  check("activity: client-safe contract.signed", (await acts()).some((a) => a.type === "contract.signed"))
  const link = await p.locator("[data-admin-contract-link]").getAttribute("href")
  check("admin link is a short-lived signed URL", link.includes("/storage/v1/object/sign/client-docs/") && link.includes("token="))
  const anon = await fetch(`${url}/storage/v1/object/public/client-docs/${ev.signed_contract_path}`)
  check("not publicly readable", anon.status >= 400, String(anon.status))
  await shot(p.locator("[data-admin-contract]"), "contract-card-1440")
} catch (err) {
  check(`crashed: ${err.message}`, false)
} finally {
  await browser.close()
  const objs = (await db.storage.from("client-docs").list(`${client.id}/agreement`)).data ?? []
  if (objs.length) await db.storage.from("client-docs").remove(objs.map((o) => `${client.id}/agreement/${o.name}`))
  await db.from("clients").delete().eq("id", client.id)
  for (const c of customerIds) await stripe.customers.del(c).catch(() => {})
  const left = (await db.from("clients").select("id").eq("id", client.id)).data ?? []
  console.log(`cleanup: test client ${left.length ? "STILL PRESENT" : "deleted"}, ${objs.length} file(s) removed, ${customerIds.size} Stripe test customer(s) deleted`)
}
console.log(`verify-portal-stripe: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
