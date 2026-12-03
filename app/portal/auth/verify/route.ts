import { NextResponse, type NextRequest } from "next/server"
import { createPortalServerClient } from "@/lib/portal/supabase/server"
import { PORTAL_HOME_PATH, PORTAL_LOGIN_PATH } from "@/lib/portal/redirect"
import { isSameOriginPost, parseOtpType, parseTokenHash } from "@/lib/portal/verify"

function to(request: NextRequest, path: string) {
  // 303 so the browser follows with GET after the form POST.
  return NextResponse.redirect(new URL(path, request.url), 303)
}

export async function POST(request: NextRequest) {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host")
  if (!isSameOriginPost(request.headers.get("origin"), host)) {
    return new NextResponse("Forbidden", { status: 403 })
  }
  const failed = `${PORTAL_LOGIN_PATH}?error=link`
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return to(request, failed)
  }
  const tokenHash = parseTokenHash(form.get("token_hash"))
  const type = parseOtpType(form.get("type"))
  if (!tokenHash || !type) return to(request, failed)

  const supabase = await createPortalServerClient()
  if (!supabase) return to(request, failed)
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
  if (error) {
    console.warn("[portal] magic-link verify failed", { status: error.status, code: error.code })
    // Re-submitted link (double tap / Back): the token is spent but this browser is already
    // signed in, so continue instead of showing "expired".
    const { data } = await supabase.auth.getUser()
    return to(request, data?.user ? PORTAL_HOME_PATH : failed)
  }
  return to(request, PORTAL_HOME_PATH)
}
