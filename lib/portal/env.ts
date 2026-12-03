/**
 * Client portal Supabase config. The portal has its OWN Supabase project
 * (fdkmdaroowygygbsxues) and never reads the site's contacts/telemetry project
 * (`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`). See docs/ARCHITECTURE.md → "Client portal".
 */
export const PORTAL_PROJECT_REF = "fdkmdaroowygygbsxues" as const

export type PortalPublicConfig = { url: string; anonKey: string }

/** Dynamic lookup so Next does not inline empty values from the build env. */
function readEnv(name: string): string | null {
  const value = process.env[name]?.trim()
  return value ? value : null
}

/** Refuses any URL that is not the portal project, so a mis-set env can never hit production data. */
function portalUrl(): string | null {
  const url = readEnv("PORTAL_SUPABASE_URL") ?? readEnv("NEXT_PUBLIC_PORTAL_SUPABASE_URL")
  if (!url) return null
  try {
    const host = new URL(url).hostname
    return host === `${PORTAL_PROJECT_REF}.supabase.co` ? url : null
  } catch {
    return null
  }
}

export function getPortalPublicConfig(): PortalPublicConfig | null {
  const url = portalUrl()
  const anonKey = readEnv("NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY")
  return url && anonKey ? { url, anonKey } : null
}

export function getPortalServiceConfig(): { url: string; serviceRoleKey: string } | null {
  const url = portalUrl()
  const serviceRoleKey = readEnv("PORTAL_SUPABASE_SERVICE_ROLE_KEY")
  return url && serviceRoleKey ? { url, serviceRoleKey } : null
}

export function isPortalConfigured(): boolean {
  return getPortalPublicConfig() !== null
}

/** Supabase SSR stores the session in `sb-<ref>-auth-token` (possibly chunked `.0`, `.1`, …). */
export const PORTAL_AUTH_COOKIE_PREFIX = `sb-${PORTAL_PROJECT_REF}-auth-token` as const

export function hasPortalAuthCookie(names: Iterable<string>): boolean {
  for (const name of names) if (name.startsWith(PORTAL_AUTH_COOKIE_PREFIX)) return true
  return false
}

/**
 * Session cookie options. The portal reads Supabase only on the server (no browser client),
 * so the session cookie can be httpOnly — client JS (and any XSS) never sees the tokens.
 */
export function portalCookieOptions() {
  return {
    path: "/",
    sameSite: "lax" as const,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  }
}
