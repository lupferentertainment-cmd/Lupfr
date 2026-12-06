import Stripe from "stripe"

/**
 * Portal Stripe client. SERVER ONLY: import it only from `app/admin/(authed)/(portal)/*` (admin actions, after
 * `admin()`), `components/portal/admin/*` server components, and the Phase 3 webhook route. Never from a
 * "use client" file or anything under app/client. `STRIPE_SECRET_KEY` is never NEXT_PUBLIC_.
 *
 * Production and Preview share one portal database, so a live key is refused anywhere except a Vercel Production
 * deployment, and every stored Stripe id carries `livemode` (migration 0005).
 */

/** Pinned so a Stripe account default upgrade can't change response shapes under us. */
export const STRIPE_API_VERSION = "2026-11-18.endive" as const

export type StripeMode = "test" | "live"

function secretKey(): string | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim()
  return key ? key : null
}

/** Which Stripe mode this server would use, or null when Stripe isn't configured (or a live key is refused). */
export function stripeMode(): StripeMode | null {
  const key = secretKey()
  if (!key) return null
  if (/^(sk|rk)_test_/.test(key)) return "test"
  if (/^(sk|rk)_live_/.test(key)) return process.env.VERCEL_ENV === "production" ? "live" : null
  return null
}

let cached: { key: string; client: Stripe } | null = null

export function getPortalStripe(): Stripe | null {
  if (typeof window !== "undefined") throw new Error("portal Stripe client is server-only")
  const key = secretKey()
  if (!key || !stripeMode()) return null
  if (cached?.key === key) return cached.client
  cached = {
    key,
    client: new Stripe(key, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 1, appInfo: { name: "lupfr-portal" } }),
  }
  return cached.client
}

/** Stripe error → a short message that is safe to show the admin (never the key or request internals). */
export function stripeErrorMessage(err: unknown): string | null {
  if (err instanceof Stripe.errors.StripeError) return err.message.slice(0, 300)
  return null
}

export function isStripeMissing(err: unknown): boolean {
  return err instanceof Stripe.errors.StripeError && err.code === "resource_missing"
}
