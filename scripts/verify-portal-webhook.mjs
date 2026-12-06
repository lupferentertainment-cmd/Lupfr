#!/usr/bin/env bun
/**
 * Client portal Stripe webhook (POST /api/stripe/webhook) — against a LOCAL dev server + Stripe TEST mode.
 *
 *   # any local-only signing secret, the SAME value for the server and this script (not a Stripe dashboard secret):
 *   export STRIPE_WEBHOOK_SECRET=whsec_local_$(openssl rand -hex 16)
 *   bunx next dev -p 3100            # with a TEST STRIPE_SECRET_KEY + PORTAL_* in .env.local
 *   bun scripts/verify-portal-webhook.mjs http://localhost:3100
 *
 * Creates real Stripe test invoices for a throwaway client/event (pay with a test card, decline, void, partial +
 * full refund), fetches the real events Stripe emitted, re-signs them with the local secret and POSTs them.
 * Also: missing/bad signature, duplicate delivery, test/live mismatch, unhandled type, and an invoice paid before
 * Send invoice claimed its row (must answer 500 so Stripe retries). Deletes everything it created at the end.
 */
import { createClient } from "@supabase/supabase-js"
import Stripe from "stripe"

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "")
const KEY = process.env.STRIPE_SECRET_KEY?.trim() ?? ""
const SECRET = process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? ""
const url = process.env.PORTAL_SUPABASE_URL?.trim()
if (!/^(sk|rk)_test_/.test(KEY)) {
  console.error("verify-portal-webhook: refusing to run — STRIPE_SECRET_KEY must be a Stripe TEST key.")
  process.exit(1)
}
if (!SECRET || !url?.includes("fdkmdaroowygygbsxues") || !process.env.PORTAL_SUPABASE_SERVICE_ROLE_KEY) {
  console.error("verify-portal-webhook: STRIPE_WEBHOOK_SECRET (same as the dev server), PORTAL_SUPABASE_URL and PORTAL_SUPABASE_SERVICE_ROLE_KEY required.")
  process.exit(1)
}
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const deliveredIds = new Set()

async function deliver(event, { signature } = {}) {
  const payload = JSON.stringify(event)
  const header = signature !== undefined ? signature : await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: SECRET })
  deliveredIds.add(event.id)
  const res = await fetch(`${BASE}/api/stripe/webhook`, {
    method: "POST", headers: { "content-type": "application/json", ...(header === null ? {} : { "stripe-signature": header }) }, body: payload,
  })
  return { status: res.status, body: await res.json().catch(() => ({})) }
}

/** The real event Stripe emitted for this object (polls; events can take a few seconds). */
async function stripeEvent(type, match, since) {
  for (let i = 0; i < 30; i++) {
    const list = await stripe.events.list({ type, created: { gte: since }, limit: 100 })
    const found = list.data.find((e) => match(e.data.object))
    if (found) return found
    await sleep(1000)
  }
  throw new Error(`no ${type} event found`)
}

const since = Math.floor(Date.now() / 1000) - 5
const client = must(await db.from("clients").insert({ name: "ZZ Stripe webhook test (delete me)", type: "Test" }).select().single(), "client")
let customer = null
try {
  const event = must(await db.from("events").insert({ client_id: client.id, name: "Webhook test event", date: "2027-03-01" }).select().single(), "event")
  const rows = must(await db.from("payment_installments").insert(["A paid", "B voided", "C declined", "D unclaimed"].map((label, n) => ({
    event_id: event.id, label, amount_cents: 50000 + n * 1000, due_date: "2027-01-15", status: "scheduled", method: "stripe",
  }))).select().order("amount_cents"), "installments")
  const [A, B, C, D] = rows
  customer = await stripe.customers.create({ name: client.name, email: "webhook-test@example.com", metadata: { client_id: client.id } })

  // Mirror Send invoice: draft → item → finalize → claim (D is never claimed).
  const invoices = {}
  for (const row of rows) {
    const draft = await stripe.invoices.create({
      customer: customer.id, collection_method: "send_invoice", days_until_due: 14, auto_advance: false, currency: "usd",
      pending_invoice_items_behavior: "exclude", payment_settings: { payment_method_types: ["card", "us_bank_account"] },
      metadata: { event_id: event.id, installment_id: row.id },
    })
    await stripe.invoiceItems.create({ customer: customer.id, invoice: draft.id, amount: row.amount_cents, currency: "usd", description: row.label })
    const inv = await stripe.invoices.finalizeInvoice(draft.id, { auto_advance: false })
    invoices[row.id] = inv
    if (row !== D) {
      must(await db.from("payment_installments").update({
        status: "invoiced", stripe_invoice_id: inv.id, livemode: false, hosted_invoice_url: inv.hosted_invoice_url, invoice_pdf_url: inv.invoice_pdf,
      }).eq("id", row.id), "claim")
    }
  }
  const row = async (id) => must(await db.from("payment_installments").select("*").eq("id", id).single(), "row")
  const acts = async () => must(await db.from("activity_log").select("type, message").eq("event_id", event.id).order("created_at"), "acts")

  // ---- signature
  const finalizedA = await stripeEvent("invoice.finalized", (o) => o.id === invoices[A.id].id, since)
  check("missing signature → 400", (await deliver(finalizedA, { signature: null })).status === 400)
  check("wrong signature → 400", (await deliver({ ...finalizedA, id: "evt_forged_test" }, { signature: "t=1,v1=deadbeef" })).status === 400)
  check("forged event not recorded", must(await db.from("stripe_events").select("id").eq("id", "evt_forged_test"), "se").length === 0)

  // ---- finalized → details refreshed (incl. Stripe due date)
  const r1 = await deliver(finalizedA)
  check("invoice.finalized → 200 handled", r1.status === 200 && r1.body.result === "handled", JSON.stringify(r1.body))
  check("invoice due date stored from Stripe", (await row(A.id)).invoice_due_date !== null)

  // ---- paid (real test card)
  const pm = await stripe.paymentMethods.attach("pm_card_visa", { customer: customer.id })
  await stripe.invoices.pay(invoices[A.id].id, { payment_method: pm.id })
  const paidA = await stripeEvent("invoice.paid", (o) => o.id === invoices[A.id].id, since)
  const r2 = await deliver(paidA)
  const a = await row(A.id)
  check("invoice.paid → paid, amount, paid_at", r2.status === 200 && a.status === "paid" && Number(a.amount_paid_cents) === A.amount_cents && Boolean(a.paid_at), `${a.status}`)
  const r3 = await deliver(paidA)
  check("duplicate delivery → 200 duplicate", r3.status === 200 && r3.body.result === "duplicate", JSON.stringify(r3.body))
  check("exactly one client-safe 'Payment received: A paid'", (await acts()).filter((x) => x.type === "payment.received" && x.message === "Payment received: A paid").length === 1)

  // ---- refunds: partial, then the rest
  const pay = (await stripe.invoicePayments.list({ invoice: invoices[A.id].id, limit: 1 })).data[0]
  const pi = pay.payment.payment_intent
  await stripe.refunds.create({ payment_intent: typeof pi === "string" ? pi : pi.id, amount: 10000 })
  const partial = await stripeEvent("charge.refunded", (o) => o.payment_intent === (typeof pi === "string" ? pi : pi.id) && o.amount_refunded === 10000, since)
  const r4 = await deliver(partial)
  check("partial refund → still paid, admin-only log", r4.status === 200 && (await row(A.id)).status === "paid"
    && (await acts()).some((x) => x.type === "payment.partial_refund" && x.message.includes("$100")), JSON.stringify(r4.body))
  await stripe.refunds.create({ payment_intent: typeof pi === "string" ? pi : pi.id })
  const full = await stripeEvent("charge.refunded", (o) => o.payment_intent === (typeof pi === "string" ? pi : pi.id) && o.refunded === true, since)
  await deliver(full)
  check("full refund → refunded + client-safe 'Payment refunded'", (await row(A.id)).status === "refunded"
    && (await acts()).some((x) => x.type === "payment.refunded" && x.message === "Payment refunded: A paid"))

  // ---- voided in Stripe
  await stripe.invoices.voidInvoice(invoices[B.id].id)
  await deliver(await stripeEvent("invoice.voided", (o) => o.id === invoices[B.id].id, since))
  check("invoice.voided → void + admin-only log", (await row(B.id)).status === "void" && (await acts()).some((x) => x.type === "invoice.voided" && x.message.includes("B voided")))

  // ---- declined card
  // Test card 4000 0000 0000 0341: attaches fine, every charge fails.
  const declined = await stripe.paymentMethods.attach("pm_card_chargeCustomerFail", { customer: customer.id })
  await stripe.invoices.pay(invoices[C.id].id, { payment_method: declined.id }).catch(() => {})
  await deliver(await stripeEvent("invoice.payment_failed", (o) => o.id === invoices[C.id].id, since))
  check("invoice.payment_failed → stays invoiced, admin-only log", (await row(C.id)).status === "invoiced"
    && (await acts()).some((x) => x.type === "payment.failed" && x.message === "Payment failed: C declined"))

  // ---- invoice for a row Send invoice hasn't claimed yet
  const finalizedD = await stripeEvent("invoice.finalized", (o) => o.id === invoices[D.id].id, since)
  const r5 = await deliver(finalizedD)
  check("finalized before the claim → row left alone", r5.status === 200 && (await row(D.id)).status === "scheduled", JSON.stringify(r5.body))
  const earlyPaid = { ...finalizedD, id: `evt_test_unclaimed_${Date.now()}`, type: "invoice.paid" }
  const r6 = await deliver(earlyPaid)
  check("paid before the claim → 500 so Stripe retries", r6.status === 500 && r6.body.result === "retry", JSON.stringify(r6.body))
  check("…and the event id is released for the retry", must(await db.from("stripe_events").select("id").eq("id", earlyPaid.id), "se").length === 0)
  await stripe.invoices.voidInvoice(invoices[D.id].id)

  // ---- test/live separation + unhandled types
  const live = { ...paidA, id: `evt_test_live_${Date.now()}`, livemode: true }
  const r7 = await deliver(live)
  check("live event on a test server → 200 ignored, not recorded", r7.status === 200 && r7.body.result === "ignored"
    && must(await db.from("stripe_events").select("id").eq("id", live.id), "se").length === 0)
  const other = { id: `evt_test_other_${Date.now()}`, object: "event", type: "customer.created", livemode: false, created: since, data: { object: { id: "cus_x" } } }
  const r8 = await deliver(other)
  check("unhandled event type → 200 ignored", r8.status === 200 && r8.body.result === "ignored")
  check("response never echoes the payload", !JSON.stringify(r2.body).includes("webhook-test@example.com"))
} catch (err) {
  check(`crashed: ${err.message}`, false)
} finally {
  if (deliveredIds.size) await db.from("stripe_events").delete().in("id", [...deliveredIds])
  await db.from("clients").delete().eq("id", client.id)
  if (customer) await stripe.customers.del(customer.id).catch(() => {})
  const left = (await db.from("clients").select("id").eq("id", client.id)).data ?? []
  console.log(`cleanup: test client ${left.length ? "STILL PRESENT" : "deleted"}, ${deliveredIds.size} stripe_events ids removed, Stripe test customer deleted`)
}
console.log(`verify-portal-webhook: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
