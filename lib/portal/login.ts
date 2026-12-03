import { enforceRateLimit } from "@/lib/rate-limit"
import { portalAuthOrigin, portalConfirmUrl } from "@/lib/portal/redirect"

export type PortalLoginState =
  | { status: "idle" }
  | { status: "sent"; email: string }
  | { status: "error"; message: string }

/** Minimal OTP surface so the flow is unit-testable without Supabase. */
export type OtpClient = {
  auth: {
    signInWithOtp: (args: {
      email: string
      options: { shouldCreateUser: boolean; emailRedirectTo: string }
    }) => Promise<{ error: { status?: number; code?: string } | null }>
  }
}

export const PORTAL_LOGIN_IP_LIMIT = 5
export const PORTAL_LOGIN_EMAIL_LIMIT = 3
export const PORTAL_LOGIN_WINDOW_MS = 15 * 60_000

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i

export function normalizePortalEmail(value: unknown): string | null {
  if (typeof value !== "string") return null
  const email = value.trim().toLowerCase()
  if (email.length < 6 || email.length > 254 || !EMAIL_RE.test(email)) return null
  return email
}

export function clientIpFromHeaders(get: (name: string) => string | null): string {
  const forwarded = get("x-forwarded-for")?.split(",")[0]?.trim()
  return forwarded || get("x-real-ip")?.trim() || "unknown-ip"
}

/**
 * Request a magic link. Invite-only (`shouldCreateUser: false`), and the answer is identical
 * whether or not the email belongs to a portal user, so the form cannot be used to discover
 * who is a client. Supabase-side errors are logged without the email address.
 */
export async function requestPortalMagicLink(input: {
  email: unknown
  ip: string
  host: string | null
  proto: string | null
  client: OtpClient | null
}): Promise<PortalLoginState> {
  const email = normalizePortalEmail(input.email)
  if (!email) return { status: "error", message: "Enter a valid email address." }

  const limited =
    enforceRateLimit({ key: `portal-login-ip:${input.ip}`, limit: PORTAL_LOGIN_IP_LIMIT, windowMs: PORTAL_LOGIN_WINDOW_MS }) ??
    enforceRateLimit({ key: `portal-login-email:${email}`, limit: PORTAL_LOGIN_EMAIL_LIMIT, windowMs: PORTAL_LOGIN_WINDOW_MS })
  if (limited) return { status: "error", message: "Too many sign-in requests. Wait a few minutes and try again." }

  if (!input.client) return { status: "error", message: "The client portal is unavailable right now." }

  const emailRedirectTo = portalConfirmUrl(portalAuthOrigin(input.host, input.proto))
  try {
    const { error } = await input.client.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo },
    })
    if (error) console.warn("[portal] magic-link request not sent", { status: error.status, code: error.code })
  } catch (err) {
    console.warn("[portal] magic-link request failed", err instanceof Error ? err.name : "unknown")
  }
  return { status: "sent", email }
}
