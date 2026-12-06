import { NextResponse } from "next/server"
import type Stripe from "stripe"
import { getPortalStripe } from "@/lib/portal/stripe"
import { processStripeEvent } from "@/lib/portal/stripe-webhook"
import { getPortalAdminClient } from "@/lib/portal/supabase/admin"

/**
 * POST /api/stripe/webhook — Stripe → client portal (Phase 3). Contract: docs/API.md.
 * Verifies the Stripe signature over the RAW body with STRIPE_WEBHOOK_SECRET before anything else, then hands the
 * event to lib/portal/stripe-webhook.ts (idempotent, guarded updates). 400 bad signature · 503 not configured ·
 * 500 retry · 200 otherwise (including ignored/duplicate events). Responses never echo the payload.
 */
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MAX_BODY_BYTES = 1_000_000

const reply = (status: number, body: Record<string, unknown>) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } })

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim()
  const stripe = getPortalStripe()
  const db = getPortalAdminClient()
  if (!secret || !stripe || !db) {
    console.error("[stripe webhook] not configured (STRIPE_WEBHOOK_SECRET / STRIPE_SECRET_KEY / portal service role)")
    return reply(503, { error: "Webhook not configured." })
  }
  const signature = request.headers.get("stripe-signature")
  if (!signature) return reply(400, { error: "Missing signature." })
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return reply(413, { error: "Payload too large." })

  const raw = await request.text()
  if (raw.length > MAX_BODY_BYTES) return reply(413, { error: "Payload too large." })
  let event: Stripe.Event
  try {
    // Async variant: works on Node (Vercel) and on Bun/Web Crypto (local `bunx --bun next dev`).
    event = await stripe.webhooks.constructEventAsync(raw, signature, secret)
  } catch {
    return reply(400, { error: "Invalid signature." })
  }

  const outcome = await processStripeEvent(db, stripe, event)
  return reply(outcome.status, { received: true, result: outcome.result })
}
