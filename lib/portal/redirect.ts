import { SITE_URL } from "@/lib/site"

export const PORTAL_HOME_PATH = "/client" as const
export { PORTAL_LOGIN_PATH } from "@/lib/portal/paths"
import { PORTAL_LOGIN_PATH } from "@/lib/portal/paths"
export const PORTAL_CONFIRM_PATH = "/client/auth/confirm" as const

const PRODUCTION_HOSTS = new Set(["lupfr.com", "www.lupfr.com"])

/**
 * Origin used for the magic-link `emailRedirectTo`. The request host is only trusted when it is
 * production, localhost, or a Vercel preview of this project; anything else falls back to
 * SITE_URL. Supabase additionally rejects redirect URLs missing from the Auth allow-list.
 */
export function portalAuthOrigin(host: string | null, proto: string | null): string {
  const h = (host ?? "").trim().toLowerCase()
  if (!h || !/^[a-z0-9.-]+(:\d{1,5})?$/.test(h)) return SITE_URL
  const hostname = h.replace(/:\d+$/, "")
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return `${proto === "https" ? "https" : "http"}://${h}`
  }
  if (PRODUCTION_HOSTS.has(hostname)) return SITE_URL
  if (/^[a-z0-9-]+\.vercel\.app$/.test(hostname) && process.env.VERCEL_ENV === "preview") {
    return `https://${hostname}`
  }
  return SITE_URL
}

/**
 * Magic-link landing URL. No query string: the email template appends
 * `?token_hash=…&type=email` to `{{ .RedirectTo }}`, and the confirm route always lands on /client.
 */
export function portalConfirmUrl(origin: string): string {
  return new URL(PORTAL_CONFIRM_PATH, origin).toString()
}
