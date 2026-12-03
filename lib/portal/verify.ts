import type { EmailOtpType } from "@supabase/supabase-js"

/** OTP types the portal accepts on its confirm page (magic link now; invite in step 4). */
const ALLOWED_TYPES = new Set<EmailOtpType>(["email", "magiclink", "invite"])

export function parseOtpType(value: unknown): EmailOtpType | null {
  return typeof value === "string" && ALLOWED_TYPES.has(value as EmailOtpType) ? (value as EmailOtpType) : null
}

export function parseTokenHash(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,256}$/.test(value) ? value : null
}

/**
 * Login-CSRF guard for the verify POST: the browser's Origin must be this site. Without it a
 * third-party page could sign a visitor into an attacker's portal account.
 */
export function isSameOriginPost(origin: string | null, host: string | null): boolean {
  if (!origin || !host) return false
  try {
    return new URL(origin).host.toLowerCase() === host.trim().toLowerCase()
  } catch {
    return false
  }
}
