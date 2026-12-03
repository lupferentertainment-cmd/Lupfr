import { createServerClient } from "@supabase/ssr"
import { cookies } from "next/headers"
import { getPortalPublicConfig, portalCookieOptions } from "@/lib/portal/env"

/**
 * Portal Supabase client for server components, route handlers and server actions.
 * Uses the ANON key + the signed-in user's session cookie, so every query runs under RLS.
 * Returns null when PORTAL_* env is missing.
 */
export async function createPortalServerClient() {
  const config = getPortalPublicConfig()
  if (!config) return null
  const store = await cookies()
  return createServerClient(config.url, config.anonKey, {
    cookieOptions: portalCookieOptions(),
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options)
        } catch {
          // Server components cannot set cookies; proxy.ts refreshes the session on /portal requests.
        }
      },
    },
  })
}
