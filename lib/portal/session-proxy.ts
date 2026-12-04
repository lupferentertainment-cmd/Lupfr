import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { getPortalPublicConfig, hasPortalAuthCookie, portalCookieOptions } from "@/lib/portal/env"

export const PORTAL_NOINDEX = "noindex, nofollow, noarchive" as const

export function isPortalPath(pathname: string): boolean {
  const normalized = pathname.toLowerCase().replace(/\/+$/, "") || "/"
  return normalized === "/client" || normalized.startsWith("/client/")
}

/**
 * proxy.ts hook for /client/*: refreshes the Supabase session cookie (server components
 * cannot write cookies) and marks every portal response private + noindex. Requests without
 * a portal auth cookie make no Supabase call. This is NOT the auth gate — the
 * app/client/(authed) layout re-checks the user with getUser() on every render.
 */
export async function refreshPortalSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request })
  const config = getPortalPublicConfig()
  if (config && hasPortalAuthCookie(request.cookies.getAll().map((c) => c.name))) {
    const supabase = createServerClient(config.url, config.anonKey, {
      cookieOptions: portalCookieOptions(),
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list, headers) => {
          for (const { name, value } of list) request.cookies.set(name, value)
          response = NextResponse.next({ request })
          for (const { name, value, options } of list) response.cookies.set(name, value, options)
          for (const [key, value] of Object.entries(headers ?? {})) response.headers.set(key, value)
        },
      },
    })
    try {
      await supabase.auth.getClaims()
    } catch {
      // Network/auth hiccup: let the layout decide (it redirects to login if the user is invalid).
    }
  }
  response.headers.set("X-Robots-Tag", PORTAL_NOINDEX)
  response.headers.set("Cache-Control", "private, no-store")
  return response
}
