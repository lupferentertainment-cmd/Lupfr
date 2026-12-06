import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { HANDLED_EVENTS } from "@/lib/portal/stripe-webhook"
import { CLIENT_SAFE_ACTIVITY_TYPES } from "@/lib/portal/types"

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), "utf8")
const route = read("app/api/stripe/webhook/route.ts")
const handler = read("lib/portal/stripe-webhook.ts")

describe("Stripe webhook (Phase 3, static guards)", () => {
  it("handles exactly the spec's events", () => {
    expect([...HANDLED_EVENTS].sort()).toEqual([
      "charge.refunded", "invoice.finalized", "invoice.marked_uncollectible", "invoice.paid", "invoice.payment_failed", "invoice.sent",
      "invoice.voided",
    ])
  })

  it("verifies the signature over the raw body before touching the database", () => {
    const raw = route.indexOf("await request.text()")
    const verify = route.indexOf("await stripe.webhooks.constructEventAsync(raw, signature, secret)")
    const process = route.indexOf("processStripeEvent(db, stripe, event)")
    expect(raw).toBeGreaterThan(-1)
    expect(verify).toBeGreaterThan(raw)
    expect(process).toBeGreaterThan(verify)
    expect(route).not.toMatch(/request\.json\(\)/)
    expect(route).toContain('return reply(400, { error: "Invalid signature." })')
    expect(route).toContain('if (!signature) return reply(400')
    expect(route).toContain('export const runtime = "nodejs"')
    // Secrets stay server-side and responses never echo the payload.
    expect(route).not.toMatch(/NEXT_PUBLIC_/)
    expect(route).toContain("{ received: true, result: outcome.result }")
  })

  it("is idempotent: claims the event id first, duplicates are no-ops, failures release the claim and ask for a retry", () => {
    const claim = handler.indexOf('db.from("stripe_events").insert({ id: event.id, type: event.type, livemode: event.livemode })')
    const handle = handler.indexOf("await handleRefund(db, stripe, event) : await handleInvoice(db, event)")
    expect(claim).toBeGreaterThan(-1)
    expect(handle).toBeGreaterThan(claim)
    expect(handler).toContain('code === "23505") return { status: 200, result: "duplicate"')
    expect(handler).toContain('await db.from("stripe_events").delete().eq("id", event.id)')
    expect(handler).toContain('return { status: 500, result: "retry"')
  })

  it("never claims a row Send invoice hasn't claimed; every update is guarded by invoice id + status", () => {
    expect(handler).toContain("if (row?.stripe_invoice_id === invoiceId) return { row, unclaimed: false }")
    expect(handler).toContain('if (unclaimed && event.type === "invoice.paid") throw new RetryLater')
    expect(handler).toContain('.eq("id", row.id).eq("stripe_invoice_id", row.stripe_invoice_id as string).in("status", from)')
    expect(handler).toMatch(/guardedUpdate\(db, row, \["invoiced"\], \{\s*\.\.\.urls, status: "paid"/)
    expect(handler).toContain('guardedUpdate(db, row, ["paid"], { status: "refunded" })')
    expect(handler).toContain('guardedUpdate(db, row, ["invoiced"], { status: "void" })')
  })

  it("keeps test and live apart (server mode and row mode)", () => {
    expect(handler).toContain('if ((stripeMode() === "live") !== event.livemode) return { status: 200, result: "ignored"')
    expect(handler.split("if (row.livemode !== event.livemode)").length - 1).toBe(2)
  })

  it("timeline: client-safe only for payment received / refunded; failures, partial refunds, voids are admin-only", () => {
    const logged = [...handler.matchAll(/logActivity\(db, row\.event_id, "([a-z._]+)"/g)].map((m) => m[1])
    expect(logged.sort()).toEqual(["invoice.voided", "payment.failed", "payment.partial_refund", "payment.received", "payment.refunded"])
    const safe = CLIENT_SAFE_ACTIVITY_TYPES as readonly string[]
    expect(logged.filter((t) => safe.includes(t)).sort()).toEqual(["payment.received", "payment.refunded"])
    expect(handler).toContain("`Payment received: ${row.label}`")
  })

  it("logs only event id/type, never the payload", () => {
    for (const line of handler.split("\n").filter((l) => l.includes("console.error"))) {
      expect(line, line).not.toMatch(/event\.data|invoice\.|charge\.|customer|email/)
    }
  })
})
