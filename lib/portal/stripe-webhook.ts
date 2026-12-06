import type { SupabaseClient } from "@supabase/supabase-js"
import type Stripe from "stripe"
import { formatCents } from "@/lib/portal/admin/payments"
import { stripeMode } from "@/lib/portal/stripe"
import type { ActivityType, PaymentInstallmentRow } from "@/lib/portal/types"
import { todayInPortalTz } from "@/lib/portal/view-model"

/**
 * Stripe webhook handling (Phase 3, spec: docs/portal/PORTAL_SPEC.md). SERVER ONLY — called by
 * app/api/stripe/webhook/route.ts after the signature check, with the portal service-role client.
 *
 * Rules:
 * - Idempotent: each event id is claimed in `stripe_events` first; a duplicate is a no-op. If handling throws,
 *   the claim is removed and the route answers 500 so Stripe retries.
 * - The webhook only updates installments that already carry THIS invoice id. Send invoice owns the claim
 *   (finalize → claim → email), so `invoice.finalized` racing ahead of the claim must not touch a scheduled row.
 * - Every update has a status precondition, so duplicate or out-of-order events change nothing.
 * - Test and live never mix: the event's livemode must match this server's Stripe mode and the row's livemode.
 * - Logs carry the event id/type only, never the payload (names, emails, amounts).
 */

export const HANDLED_EVENTS = [
  "invoice.finalized", "invoice.sent", "invoice.paid", "invoice.payment_failed", "invoice.voided",
  "invoice.marked_uncollectible", "charge.refunded",
] as const

export type WebhookOutcome = { status: 200 | 500; result: "handled" | "duplicate" | "ignored" | "retry"; note: string }

/** Handling should be retried later (e.g. Send invoice hasn't saved the invoice id yet). */
class RetryLater extends Error {}

type Row = Pick<PaymentInstallmentRow, "id" | "event_id" | "label" | "status" | "stripe_invoice_id" | "livemode">
const ROW_COLUMNS = "id, event_id, label, status, stripe_invoice_id, livemode"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const pacificDay = (unix: number) => todayInPortalTz(new Date(unix * 1000))

function fail(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`)
}

async function logActivity(db: SupabaseClient, eventId: string, type: ActivityType, message: string) {
  const { error } = await db.from("activity_log").insert({ event_id: eventId, actor: "system", type, message: message.slice(0, 500) })
  fail(error, `activity ${type}`)
}

/**
 * The installment for a Stripe invoice. `unclaimed` = metadata points at a row that doesn't carry an invoice id yet
 * (Send invoice still running). A row tied to a DIFFERENT invoice (e.g. one voided after a lost race) → null.
 */
async function findInstallment(
  db: SupabaseClient, invoiceId: string, metadata: Stripe.Metadata | null | undefined,
): Promise<{ row: Row | null; unclaimed: boolean }> {
  const metaId = metadata?.installment_id
  if (metaId && UUID.test(metaId)) {
    const { data, error } = await db.from("payment_installments").select(ROW_COLUMNS).eq("id", metaId).maybeSingle()
    fail(error, "find installment")
    const row = data as Row | null
    if (row?.stripe_invoice_id === invoiceId) return { row, unclaimed: false }
    if (row && row.stripe_invoice_id === null && row.status === "scheduled") return { row: null, unclaimed: true }
  }
  const { data, error } = await db.from("payment_installments").select(ROW_COLUMNS).eq("stripe_invoice_id", invoiceId).maybeSingle()
  fail(error, "find installment by invoice")
  return { row: data as Row | null, unclaimed: false }
}

/** Guarded update: changes the row only if it still has this invoice and one of `from` statuses. Returns rows changed. */
async function guardedUpdate(db: SupabaseClient, row: Row, from: Row["status"][], patch: Record<string, unknown>) {
  const { data, error } = await db.from("payment_installments").update(patch)
    .eq("id", row.id).eq("stripe_invoice_id", row.stripe_invoice_id as string).in("status", from).select("id")
  fail(error, "update installment")
  return data?.length ?? 0
}

async function handleInvoice(db: SupabaseClient, event: Stripe.Event): Promise<string> {
  const invoice = event.data.object as Stripe.Invoice
  if (!invoice.id) return "invoice without id"
  const { row, unclaimed } = await findInstallment(db, invoice.id, invoice.metadata)
  if (!row) {
    // Paid before Send invoice saved the id (seconds-long window): retry so the payment isn't lost.
    if (unclaimed && event.type === "invoice.paid") throw new RetryLater("installment not claimed yet")
    return unclaimed ? "installment not claimed yet (Send invoice owns it)" : "not a portal invoice"
  }
  if (row.livemode !== event.livemode) return "livemode mismatch with installment"

  const urls = {
    ...(invoice.hosted_invoice_url ? { hosted_invoice_url: invoice.hosted_invoice_url } : {}),
    ...(invoice.invoice_pdf ? { invoice_pdf_url: invoice.invoice_pdf } : {}),
  }
  switch (event.type) {
    case "invoice.finalized":
    case "invoice.sent": {
      const n = await guardedUpdate(db, row, ["invoiced"], { ...urls, ...(invoice.due_date ? { invoice_due_date: pacificDay(invoice.due_date) } : {}) })
      return n ? "invoice details refreshed" : `no change (status ${row.status})`
    }
    case "invoice.paid": {
      const paidUnix = invoice.status_transitions?.paid_at ?? event.created
      const amount = invoice.amount_paid > 0 ? invoice.amount_paid : invoice.amount_due
      const n = await guardedUpdate(db, row, ["invoiced"], {
        ...urls, status: "paid", method: "stripe", paid_at: new Date(paidUnix * 1000).toISOString(), amount_paid_cents: amount,
      })
      if (!n) return `no change (status ${row.status})`
      await logActivity(db, row.event_id, "payment.received", `Payment received: ${row.label}`)
      return "marked paid"
    }
    case "invoice.payment_failed": {
      if (row.status !== "invoiced") return `ignored (status ${row.status})`
      await logActivity(db, row.event_id, "payment.failed", `Payment failed: ${row.label}`)
      return "payment failure logged"
    }
    case "invoice.voided":
    case "invoice.marked_uncollectible": {
      const n = await guardedUpdate(db, row, ["invoiced"], { status: "void" })
      if (!n) return `no change (status ${row.status})` // e.g. already voided by the admin's Void action
      const how = event.type === "invoice.voided" ? "voided" : "marked uncollectible"
      await logActivity(db, row.event_id, "invoice.voided", `Invoice ${how} in Stripe: ${row.label}`)
      return `void (${how})`
    }
    default:
      return "unhandled invoice event"
  }
}

async function handleRefund(db: SupabaseClient, stripe: Stripe, event: Stripe.Event): Promise<string> {
  const charge = event.data.object as Stripe.Charge
  const paymentIntent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id
  if (!paymentIntent) return "charge without payment intent"
  // Charges no longer carry `invoice` in this API version; invoice payments link the payment intent to its invoice.
  const payments = await stripe.invoicePayments.list({ payment: { type: "payment_intent", payment_intent: paymentIntent }, limit: 1 })
  const link = payments.data[0]?.invoice
  const invoiceId = typeof link === "string" ? link : link?.id
  if (!invoiceId) return "not an invoice payment"
  const { row } = await findInstallment(db, invoiceId, null)
  if (!row) return "not a portal invoice"
  if (row.livemode !== event.livemode) return "livemode mismatch with installment"

  const full = charge.refunded || charge.amount_refunded >= charge.amount
  if (full) {
    const n = await guardedUpdate(db, row, ["paid"], { status: "refunded" })
    if (!n) return `no change (status ${row.status})`
    await logActivity(db, row.event_id, "payment.refunded", `Payment refunded: ${row.label}`)
    return "refunded"
  }
  if (row.status !== "paid") return `ignored (status ${row.status})`
  await logActivity(db, row.event_id, "payment.partial_refund", `Partial refund: ${row.label} (${formatCents(charge.amount_refunded)} refunded so far)`)
  return "partial refund logged"
}

export async function processStripeEvent(db: SupabaseClient, stripe: Stripe, event: Stripe.Event): Promise<WebhookOutcome> {
  if (!(HANDLED_EVENTS as readonly string[]).includes(event.type)) return { status: 200, result: "ignored", note: "event type not handled" }
  if ((stripeMode() === "live") !== event.livemode) return { status: 200, result: "ignored", note: "livemode mismatch with this server" }

  const { error: claimError } = await db.from("stripe_events").insert({ id: event.id, type: event.type, livemode: event.livemode })
  if (claimError) {
    if ((claimError as { code?: string }).code === "23505") return { status: 200, result: "duplicate", note: "already processed" }
    console.error(`[stripe webhook] ${event.id} ${event.type}: could not record event (${claimError.message})`)
    return { status: 500, result: "retry", note: "could not record event" }
  }
  try {
    const note = event.type === "charge.refunded" ? await handleRefund(db, stripe, event) : await handleInvoice(db, event)
    return { status: 200, result: "handled", note }
  } catch (err) {
    // Release the claim so Stripe's retry is processed, then ask Stripe to retry.
    const { error } = await db.from("stripe_events").delete().eq("id", event.id)
    if (error) console.error(`[stripe webhook] ${event.id}: could not release claim (${error.message})`)
    const reason = err instanceof RetryLater ? err.message : err instanceof Error ? err.message.slice(0, 200) : "unknown error"
    console.error(`[stripe webhook] ${event.id} ${event.type}: retry (${reason})`)
    return { status: 500, result: "retry", note: err instanceof RetryLater ? err.message : "handler error" }
  }
}
