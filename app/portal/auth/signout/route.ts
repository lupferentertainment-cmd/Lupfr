import { NextResponse, type NextRequest } from "next/server"
import { createPortalServerClient } from "@/lib/portal/supabase/server"
import { PORTAL_AUTH_COOKIE_PREFIX } from "@/lib/portal/env"
import { PORTAL_LOGIN_PATH } from "@/lib/portal/redirect"

export async function POST(request: NextRequest) {
  const supabase = await createPortalServerClient()
  if (supabase) await supabase.auth.signOut({ scope: "local" }).catch(() => {})
  const response = NextResponse.redirect(new URL(PORTAL_LOGIN_PATH, request.url), 303)
  // Belt and braces: drop any portal session cookie even if the Supabase call failed.
  for (const { name } of request.cookies.getAll()) {
    if (name.startsWith(PORTAL_AUTH_COOKIE_PREFIX)) response.cookies.delete(name)
  }
  return response
}
