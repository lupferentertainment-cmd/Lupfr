import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"
import Stripe from "stripe"
import { processStripeEvent } from "@/lib/portal/stripe-webhook"
import { getPortalStripe, isStripeMissing, stripeErrorMessage, stripeMode } from "@/lib/portal/stripe"

/** Minimal in-memory stand-in for the three tables the webhook touches (supabase-js query-builder shape). */
type Rec = Record<string, unknown>
function fakeDb(rows: Rec[], opts: { failUpdate?: boolean; failClaim?: boolean } = {}) {
  const tables: Record<string, Rec[]> = { payment_installments: rows.map((r) => ({ ...r })), stripe_events: [], activity_log: [] }
  const from = (table: string) => {
    const filters: ((r: Rec) => boolean)[] = []
    let op: "select" | "insert" | "update" | "delete" = "select"
    let payload: Rec = {}
    const run = (single: boolean) => {
      const list = tables[table]
      const hits = () => list.filter((r) => filters.every((f) => f(r)))
      if (op === "insert") {
        if (table === "stripe_events" && opts.failClaim) return { data: null, error: { message: "db down" } }
        if (table === "stripe_events" && list.some((r) => r.id === payload.id)) return { data: null, error: { code: "23505", message: "duplicate key" } }
        list.push({ ...payload })
        return { data: null, error: null }
      }
      if (op === "update") {
        if (opts.failUpdate) return { data: null, error: { message: "update failed" } }
        const changed = hits()
        for (const r of changed) Object.assign(r, payload)
        return { data: changed.map((r) => ({ id: r.id })), error: null }
      }
      if (op === "delete") {
        tables[table] = list.filter((r) => !filters.every((f) => f(r)))
        return { data: null, error: null }
      }
      const found = hits()
      return { data: single ? (found[0] ?? null) : found, error: null }
    }
    const api = {
      select: () => api,
      insert: (row: Rec) => { op = "insert"; payload = row; return api },
      update: (patch: Rec) => { op = "update"; payload = patch; return api },
      delete: () => { op = "delete"; return api },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return api },
      in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return api },
      maybeSingle: () => Promise.resolve(run(true)),
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run(false)).then(ok, bad),
    }
    return api
  }
  return { db: { from } as unknown as SupabaseClient, tables }
}

const fakeStripe = (invoiceId: string | null = "in_paid") =>
  ({ invoicePayments: { list: async () => ({ data: invoiceId ? [{ invoice: invoiceId }] : [] }) } }) as unknown as Stripe

const ROW_ID = "11111111-1111-4111-8111-111111111111"
const installment = (o: Rec = {}): Rec => ({
  id: ROW_ID, event_id: "ev1", label: "Deposit", status: "invoiced", stripe_invoice_id: "in_1", livemode: false, ...o,
})
let seq = 0
const invoiceEvent = (type: string, inv: Rec = {}, o: Rec = {}) => ({
  id: `evt_${++seq}`, type, livemode: false, created: 1_800_000_000,
  data: {
    object: {
      id: "in_1", metadata: { installment_id: ROW_ID }, hosted_invoice_url: "https://invoice.stripe.com/i/x", invoice_pdf: "https://pay.stripe.com/x.pdf",
      due_date: 1_800_600_000, amount_paid: 50000, amount_due: 50000, status_transitions: { paid_at: 1_800_000_100 }, ...inv,
    },
  },
  ...o,
}) as unknown as Stripe.Event
const chargeEvent = (charge: Rec) => ({
  id: `evt_${++seq}`, type: "charge.refunded", livemode: false, created: 1_800_000_000,
  data: { object: { payment_intent: "pi_1", amount: 50000, amount_refunded: 50000, refunded: true, ...charge } },
}) as unknown as Stripe.Event

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123")
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("processStripeEvent", () => {
  it("ignores unhandled types and events from the other Stripe mode (nothing recorded)", async () => {
    const { db, tables } = fakeDb([installment()])
    expect((await processStripeEvent(db, fakeStripe(), invoiceEvent("customer.created"))).result).toBe("ignored")
    expect((await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.paid", {}, { livemode: true }))).result).toBe("ignored")
    expect(tables.stripe_events).toHaveLength(0)
  })

  it("invoice.paid → paid once; a duplicate delivery is a no-op", async () => {
    const { db, tables } = fakeDb([installment()])
    const ev = invoiceEvent("invoice.paid")
    expect(await processStripeEvent(db, fakeStripe(), ev)).toMatchObject({ status: 200, result: "handled", note: "marked paid" })
    expect(tables.payment_installments[0]).toMatchObject({ status: "paid", amount_paid_cents: 50000, method: "stripe", paid_at: new Date(1_800_000_100_000).toISOString() })
    expect(await processStripeEvent(db, fakeStripe(), ev)).toMatchObject({ status: 200, result: "duplicate" })
    expect(tables.activity_log).toEqual([expect.objectContaining({ type: "payment.received", message: "Payment received: Deposit", actor: "system" })])
    // A second paid event for an already-paid row changes nothing.
    expect((await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.paid"))).note).toBe("no change (status paid)")
  })

  it("paid out of band (amount_paid 0) records the amount due; missing paid_at falls back to the event time", async () => {
    const { db, tables } = fakeDb([installment()])
    await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.paid", { amount_paid: 0, amount_due: 42000, status_transitions: { paid_at: null } }))
    expect(tables.payment_installments[0]).toMatchObject({ amount_paid_cents: 42000, paid_at: new Date(1_800_000_000_000).toISOString() })
  })

  it("never touches a row Send invoice hasn't claimed: finalized is left alone, paid asks Stripe to retry", async () => {
    const { db, tables } = fakeDb([installment({ status: "scheduled", stripe_invoice_id: null, livemode: null })])
    const fin = await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.finalized"))
    expect(fin).toMatchObject({ status: 200, result: "handled" })
    expect(fin.note).toContain("not claimed yet")
    expect(tables.payment_installments[0].status).toBe("scheduled")
    const paid = invoiceEvent("invoice.paid")
    expect(await processStripeEvent(db, fakeStripe(), paid)).toMatchObject({ status: 500, result: "retry" })
    expect(tables.stripe_events.map((e) => e.id)).not.toContain(paid.id) // released for Stripe's retry
  })

  it("finds rows by invoice id when metadata is missing; other invoices and modes are ignored", async () => {
    const { db, tables } = fakeDb([installment()])
    expect((await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.sent", { metadata: {} }))).note).toBe("invoice details refreshed")
    expect(tables.payment_installments[0]).toMatchObject({ invoice_due_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), hosted_invoice_url: "https://invoice.stripe.com/i/x" })
    expect((await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.paid", { id: "in_other", metadata: {} }))).note).toBe("not a portal invoice")
    // metadata points at our row but the row carries a different invoice (e.g. one voided after a lost race)
    expect((await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.paid", { id: "in_stale" }))).note).toBe("not a portal invoice")
    const live = fakeDb([installment({ livemode: true })])
    expect((await processStripeEvent(live.db, fakeStripe(), invoiceEvent("invoice.paid"))).note).toBe("livemode mismatch with installment")
    expect((await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.finalized", { id: undefined }))).note).toBe("invoice without id")
  })

  it("finalized without a due date or URLs keeps what is stored", async () => {
    const { db, tables } = fakeDb([installment({ hosted_invoice_url: "https://keep" })])
    await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.finalized", { due_date: null, hosted_invoice_url: null, invoice_pdf: null }))
    expect(tables.payment_installments[0].hosted_invoice_url).toBe("https://keep")
    const paid = fakeDb([installment({ status: "paid" })])
    expect((await processStripeEvent(paid.db, fakeStripe(), invoiceEvent("invoice.finalized"))).note).toBe("no change (status paid)")
  })

  it("payment failed: admin-only log while invoiced, ignored otherwise", async () => {
    const { db, tables } = fakeDb([installment()])
    await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.payment_failed"))
    expect(tables.activity_log).toEqual([expect.objectContaining({ type: "payment.failed", message: "Payment failed: Deposit" })])
    expect(tables.payment_installments[0].status).toBe("invoiced")
    const paid = fakeDb([installment({ status: "paid" })])
    expect((await processStripeEvent(paid.db, fakeStripe(), invoiceEvent("invoice.payment_failed"))).note).toBe("ignored (status paid)")
  })

  it("voided / uncollectible → void with an admin-only entry; already void (admin Void) logs nothing", async () => {
    const { db, tables } = fakeDb([installment()])
    expect((await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.marked_uncollectible"))).note).toBe("void (marked uncollectible)")
    expect(tables.payment_installments[0].status).toBe("void")
    expect((await processStripeEvent(db, fakeStripe(), invoiceEvent("invoice.voided"))).note).toBe("no change (status void)")
    expect(tables.activity_log).toEqual([expect.objectContaining({ type: "invoice.voided", message: "Invoice marked uncollectible in Stripe: Deposit" })])
    const other = fakeDb([installment()])
    expect((await processStripeEvent(other.db, fakeStripe(), invoiceEvent("invoice.voided"))).note).toBe("void (voided)")
  })

  it("refunds: partial logs admin-only, full → refunded + client-safe entry", async () => {
    const { db, tables } = fakeDb([installment({ status: "paid", stripe_invoice_id: "in_paid" })])
    expect((await processStripeEvent(db, fakeStripe(), chargeEvent({ amount_refunded: 10000, refunded: false }))).note).toBe("partial refund logged")
    expect(tables.payment_installments[0].status).toBe("paid")
    expect((await processStripeEvent(db, fakeStripe(), chargeEvent({ payment_intent: { id: "pi_1" } }))).note).toBe("refunded")
    expect(tables.payment_installments[0].status).toBe("refunded")
    expect(tables.activity_log.map((a) => [a.type, a.message])).toEqual([
      ["payment.partial_refund", "Partial refund: Deposit ($100 refunded so far)"], ["payment.refunded", "Payment refunded: Deposit"],
    ])
    expect((await processStripeEvent(db, fakeStripe(), chargeEvent({}))).note).toBe("no change (status refunded)")
    expect((await processStripeEvent(db, fakeStripe(), chargeEvent({ amount_refunded: 5, refunded: false }))).note).toBe("ignored (status refunded)")
  })

  it("refunds that aren't portal invoice payments are ignored", async () => {
    const { db } = fakeDb([installment({ status: "paid", stripe_invoice_id: "in_paid" })])
    expect((await processStripeEvent(db, fakeStripe(), chargeEvent({ payment_intent: null }))).note).toBe("charge without payment intent")
    expect((await processStripeEvent(db, fakeStripe(null), chargeEvent({}))).note).toBe("not an invoice payment")
    expect((await processStripeEvent(db, fakeStripe("in_elsewhere"), chargeEvent({}))).note).toBe("not a portal invoice")
    const live = fakeDb([installment({ status: "paid", stripe_invoice_id: "in_paid", livemode: true })])
    expect((await processStripeEvent(live.db, fakeStripe(), chargeEvent({}))).note).toBe("livemode mismatch with installment")
  })

  it("database trouble: a failed claim or a failed update both ask Stripe to retry (claim released)", async () => {
    const claim = fakeDb([installment()], { failClaim: true })
    expect(await processStripeEvent(claim.db, fakeStripe(), invoiceEvent("invoice.paid"))).toMatchObject({ status: 500, result: "retry" })
    const upd = fakeDb([installment()], { failUpdate: true })
    expect(await processStripeEvent(upd.db, fakeStripe(), invoiceEvent("invoice.paid"))).toMatchObject({ status: 500, result: "retry", note: "handler error" })
    expect(upd.tables.stripe_events).toHaveLength(0)
  })
})

describe("portal Stripe client", () => {
  it("mode: test keys anywhere; live keys only on Vercel Production; anything else is unconfigured", () => {
    expect(stripeMode()).toBe("test")
    vi.stubEnv("STRIPE_SECRET_KEY", "rk_test_abc")
    expect(stripeMode()).toBe("test")
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_abc")
    vi.stubEnv("VERCEL_ENV", "preview")
    expect(stripeMode()).toBeNull()
    expect(getPortalStripe()).toBeNull()
    vi.stubEnv("VERCEL_ENV", "production")
    expect(stripeMode()).toBe("live")
    vi.stubEnv("STRIPE_SECRET_KEY", "pk_test_publishable")
    expect(stripeMode()).toBeNull()
    vi.stubEnv("STRIPE_SECRET_KEY", "")
    expect(stripeMode()).toBeNull()
  })
  it("builds one cached client per key", () => {
    const a = getPortalStripe()
    expect(a).not.toBeNull()
    expect(getPortalStripe()).toBe(a)
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_other")
    expect(getPortalStripe()).not.toBe(a)
  })
  it("turns Stripe errors into short admin messages; other errors stay generic", () => {
    const missing = new Stripe.errors.StripeInvalidRequestError({ message: "No such customer", code: "resource_missing", type: "invalid_request_error" })
    expect(stripeErrorMessage(missing)).toBe("No such customer")
    expect(isStripeMissing(missing)).toBe(true)
    expect(stripeErrorMessage(new Error("boom"))).toBeNull()
    expect(isStripeMissing(new Error("boom"))).toBe(false)
  })
})
