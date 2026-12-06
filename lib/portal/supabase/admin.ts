import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { getPortalServiceConfig } from "@/lib/portal/env"

/**
 * Portal SERVICE-ROLE client (bypasses RLS). Server-only: import it only from
 * `lib/portal/admin/*` and `app/admin/(authed)/(portal)/*` (only after `requireAdminSession()`), and from the
 * Stripe webhook route `app/api/stripe/webhook/route.ts` (only after the Stripe signature check), and the client
 * contract download `app/api/portal/contract/[eventId]/route.ts` (only after the caller's own RLS session proves the
 * event is theirs; it reads one path and signs a 60s URL) — `tests/unit/portal-admin.test.ts` enforces the list.
 * Never import it from a "use client" file or anything under app/client.
 */
let cached: SupabaseClient | null = null

export function getPortalAdminClient(): SupabaseClient | null {
  if (typeof window !== "undefined") throw new Error("portal admin client is server-only")
  if (cached) return cached
  const config = getPortalServiceConfig()
  if (!config) return null
  cached = createClient(config.url, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  return cached
}
