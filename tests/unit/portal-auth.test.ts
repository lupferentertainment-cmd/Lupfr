import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { portalAuthOrigin, portalConfirmUrl } from "@/lib/portal/redirect"
import { normalizePortalEmail, requestPortalMagicLink, clientIpFromHeaders, type OtpClient } from "@/lib/portal/login"
import { isSameOriginPost, parseOtpType, parseTokenHash } from "@/lib/portal/verify"
import {
  getPortalPublicConfig, getPortalServiceConfig, hasPortalAuthCookie, isPortalConfigured, portalCookieOptions, PORTAL_AUTH_COOKIE_PREFIX,
} from "@/lib/portal/env"
import { isPortalPath } from "@/lib/portal/session-proxy"
import { isPortalPathname } from "@/lib/portal/paths"

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), "utf8")

describe("portalAuthOrigin / portalConfirmUrl", () => {
  const prevEnv = process.env.VERCEL_ENV
  afterEach(() => {
    if (prevEnv === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = prevEnv
  })

  it("trusts production and localhost hosts", () => {
    expect(portalAuthOrigin("lupfr.com", "https")).toBe("https://lupfr.com")
    expect(portalAuthOrigin("www.lupfr.com", "https")).toBe("https://lupfr.com")
    expect(portalAuthOrigin("localhost:3000", null)).toBe("http://localhost:3000")
    expect(portalAuthOrigin("127.0.0.1:3000", "https")).toBe("https://127.0.0.1:3000")
  })

  it("only trusts *.vercel.app on preview deployments", () => {
    delete process.env.VERCEL_ENV
    expect(portalAuthOrigin("lupfr-git-dev-x.vercel.app", "https")).toBe("https://lupfr.com")
    process.env.VERCEL_ENV = "preview"
    expect(portalAuthOrigin("lupfr-git-dev-x.vercel.app", "https")).toBe("https://lupfr-git-dev-x.vercel.app")
  })

  it("falls back to SITE_URL for spoofed or malformed hosts", () => {
    for (const host of ["evil.test", "lupfr.com.evil.test", "a b", "", null, "evil.test/@lupfr.com"]) {
      expect(portalAuthOrigin(host, "https")).toBe("https://lupfr.com")
    }
  })

  it("builds a query-free confirm URL (the email template appends ?token_hash=…)", () => {
    expect(portalConfirmUrl("https://lupfr.com")).toBe("https://lupfr.com/portal/auth/confirm")
  })
})

describe("requestPortalMagicLink", () => {
  let n = 0
  const uniq = () => `t${Date.now()}-${n++}`
  const client = (error: { status?: number; code?: string } | null = null) => {
    const signInWithOtp = vi.fn(async () => ({ error }))
    return { client: { auth: { signInWithOtp } } as OtpClient, signInWithOtp }
  }
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  it("is invite-only and redirects to the confirm page", async () => {
    const { client: c, signInWithOtp } = client()
    const res = await requestPortalMagicLink({ email: " Will@Example.COM ", ip: uniq(), host: "lupfr.com", proto: "https", client: c })
    expect(res).toEqual({ status: "sent", email: "will@example.com" })
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: "will@example.com",
      options: { shouldCreateUser: false, emailRedirectTo: "https://lupfr.com/portal/auth/confirm" },
    })
  })

  it("answers identically for unknown emails (no account enumeration) and does not log the email", async () => {
    const known = await requestPortalMagicLink({ email: "a@example.com", ip: uniq(), host: null, proto: null, client: client().client })
    const unknown = await requestPortalMagicLink({
      email: "b@example.com", ip: uniq(), host: null, proto: null,
      client: client({ status: 422, code: "otp_disabled" }).client,
    })
    expect({ ...unknown, email: "a@example.com" }).toEqual(known)
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("b@example.com")
  })

  it("still answers 'sent' when Supabase throws", async () => {
    const c = { auth: { signInWithOtp: vi.fn(async () => { throw new Error("network") }) } } as unknown as OtpClient
    expect((await requestPortalMagicLink({ email: "c@example.com", ip: uniq(), host: null, proto: null, client: c })).status).toBe("sent")
  })

  it("still answers 'sent' when Supabase throws a non-Error", async () => {
    const c = { auth: { signInWithOtp: vi.fn(async () => { throw "boom" }) } } as unknown as OtpClient
    expect((await requestPortalMagicLink({ email: "e@example.com", ip: uniq(), host: null, proto: null, client: c })).status).toBe("sent")
  })

  it("rejects invalid emails without calling Supabase", async () => {
    const { client: c, signInWithOtp } = client()
    for (const email of ["", "nope", "a@b", 42, null, `${"a".repeat(250)}@x.com`]) {
      expect((await requestPortalMagicLink({ email, ip: uniq(), host: null, proto: null, client: c })).status).toBe("error")
    }
    expect(signInWithOtp).not.toHaveBeenCalled()
  })

  it("rate-limits per email (3 / 15 min) across IPs, and per IP (5 / 15 min) across emails", async () => {
    const { client: c, signInWithOtp } = client()
    const email = `${uniq()}@example.com`
    const results = []
    for (let i = 0; i < 4; i++) results.push((await requestPortalMagicLink({ email, ip: uniq(), host: null, proto: null, client: c })).status)
    expect(results).toEqual(["sent", "sent", "sent", "error"])
    const ip = uniq()
    const byIp = []
    for (let i = 0; i < 6; i++) byIp.push((await requestPortalMagicLink({ email: `${uniq()}@example.com`, ip, host: null, proto: null, client: c })).status)
    expect(byIp).toEqual(["sent", "sent", "sent", "sent", "sent", "error"])
    expect(signInWithOtp).toHaveBeenCalledTimes(8)
  })

  it("reports unavailable when the portal is not configured", async () => {
    expect(await requestPortalMagicLink({ email: "d@example.com", ip: uniq(), host: null, proto: null, client: null })).toMatchObject({ status: "error" })
  })

  it("helpers: email normalization + client IP", () => {
    expect(normalizePortalEmail("  X@Y.Co ")).toBe("x@y.co")
    expect(clientIpFromHeaders((h) => (h === "x-forwarded-for" ? "1.2.3.4, 5.6.7.8" : null))).toBe("1.2.3.4")
    expect(clientIpFromHeaders(() => null)).toBe("unknown-ip")
  })
})

describe("verify helpers", () => {
  it("accepts only portal OTP types and well-formed token hashes", () => {
    expect(parseOtpType("email")).toBe("email")
    expect(parseOtpType("invite")).toBe("invite")
    for (const t of ["recovery", "signup", "email_change", "", null]) expect(parseOtpType(t)).toBeNull()
    expect(parseTokenHash("pkce_0123456789abcdef0123")).toBe("pkce_0123456789abcdef0123")
    for (const t of ["short", "has space 0123456789", "<script>0123456789", null]) expect(parseTokenHash(t)).toBeNull()
  })

  it("requires a same-origin POST (login CSRF guard)", () => {
    expect(isSameOriginPost("https://lupfr.com", "lupfr.com")).toBe(true)
    expect(isSameOriginPost("http://localhost:3000", "localhost:3000")).toBe(true)
    expect(isSameOriginPost("https://evil.test", "lupfr.com")).toBe(false)
    expect(isSameOriginPost(null, "lupfr.com")).toBe(false)
    expect(isSameOriginPost("null", "lupfr.com")).toBe(false)
  })
})

describe("portal env", () => {
  const keys = [
    "PORTAL_SUPABASE_URL", "NEXT_PUBLIC_PORTAL_SUPABASE_URL", "NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY", "PORTAL_SUPABASE_SERVICE_ROLE_KEY",
  ] as const
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
  afterEach(() => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  it("only accepts the portal project URL (never the contacts/telemetry project)", () => {
    process.env.NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY = "anon"
    process.env.PORTAL_SUPABASE_URL = "https://fdkmdaroowygygbsxues.supabase.co"
    expect(getPortalPublicConfig()).toEqual({ url: "https://fdkmdaroowygygbsxues.supabase.co", anonKey: "anon" })
    process.env.PORTAL_SUPABASE_URL = "https://wteradopcqalpetjadkh.supabase.co"
    expect(getPortalPublicConfig()).toBeNull()
    process.env.PORTAL_SUPABASE_URL = "https://fdkmdaroowygygbsxues.supabase.co.evil.test"
    expect(getPortalPublicConfig()).toBeNull()
  })

  it("falls back to the public URL, rejects malformed URLs, and gates the service config", () => {
    delete process.env.PORTAL_SUPABASE_URL
    delete process.env.PORTAL_SUPABASE_SERVICE_ROLE_KEY
    process.env.NEXT_PUBLIC_PORTAL_SUPABASE_URL = "https://fdkmdaroowygygbsxues.supabase.co"
    process.env.NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY = "anon"
    expect(isPortalConfigured()).toBe(true)
    expect(getPortalServiceConfig()).toBeNull()
    process.env.PORTAL_SUPABASE_SERVICE_ROLE_KEY = "service"
    expect(getPortalServiceConfig()).toEqual({ url: "https://fdkmdaroowygygbsxues.supabase.co", serviceRoleKey: "service" })
    process.env.NEXT_PUBLIC_PORTAL_SUPABASE_URL = "not a url"
    expect(isPortalConfigured()).toBe(false)
    delete process.env.NEXT_PUBLIC_PORTAL_SUPABASE_URL
    expect(getPortalPublicConfig()).toBeNull()
  })

  it("session cookies are httpOnly + Lax, Secure only in production", () => {
    expect(portalCookieOptions()).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" })
    vi.stubEnv("NODE_ENV", "production")
    expect(portalCookieOptions().secure).toBe(true)
    vi.unstubAllEnvs()
  })

  it("recognises the portal session cookie (incl. chunks) only", () => {
    expect(hasPortalAuthCookie([`${PORTAL_AUTH_COOKIE_PREFIX}.0`])).toBe(true)
    expect(hasPortalAuthCookie(["sb-wteradopcqalpetjadkh-auth-token", "lupfr_admin_session"])).toBe(false)
  })

  it("path helpers", () => {
    expect(isPortalPath("/portal")).toBe(true)
    expect(isPortalPath("/portal/login/")).toBe(true)
    expect(isPortalPath("/portalx")).toBe(false)
    expect(isPortalPath("/")).toBe(false)
    expect(isPortalPathname("/portal/x")).toBe(true)
    expect(isPortalPathname("/admin")).toBe(false)
    expect(isPortalPathname(null)).toBe(false)
  })
})

describe("portal static contracts", () => {
  it("proxy only refreshes sessions inside the /portal branch and never gates auth", () => {
    const proxy = read("proxy.ts")
    expect(proxy).toMatch(/if \(isPortalPath\(request\.nextUrl\.pathname\)\) \{\s*return refreshPortalSession\(request\)/)
    expect(proxy).not.toMatch(/redirect\([^)]*portal\/login/)
    // /docs blocking still runs before any rewrite or portal handling.
    expect(proxy.indexOf("if (!shouldBlock(")).toBeLessThan(proxy.indexOf("isPortalPath(request"))
  })

  it("gate uses getUser() (server-validated), never getSession()", () => {
    expect(read("lib/portal/viewer.ts")).toContain("supabase.auth.getUser()")
    for (const rel of ["lib/portal/viewer.ts", "lib/portal/supabase/server.ts", "app/portal/(authed)/layout.tsx", "app/portal/auth/verify/route.ts"]) {
      expect(read(rel), rel).not.toContain("getSession(")
    }
  })

  it("portal pages are dynamic + noindex; robots disallows /portal for every agent", () => {
    const layout = read("app/portal/layout.tsx")
    expect(layout).toContain('dynamic = "force-dynamic"')
    expect(layout).toMatch(/index: false/)
    const robots = read("public/robots.txt")
    expect(robots.match(/Disallow: \/portal$/gm)?.length).toBe(robots.match(/^User-agent:/gm)?.length)
  })

  it("magic link is spent only by POST with an Origin check; the GET page never calls verifyOtp", () => {
    expect(read("app/portal/auth/confirm/page.tsx")).not.toContain("verifyOtp")
    const verify = read("app/portal/auth/verify/route.ts")
    expect(verify).toContain("export async function POST")
    expect(verify).not.toContain("export async function GET")
    expect(verify).toContain("isSameOriginPost(")
  })

  it("repo Magic Link template uses the token_hash link and the events@ contact (no ConfirmationURL)", () => {
    const tpl = read("supabase/templates/magic_link.html")
    expect(tpl).toContain('href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email"')
    expect(tpl).not.toContain("ConfirmationURL")
    expect(tpl).toContain("events@lupfr.com")
    expect(tpl).not.toContain("hello@lupfr.com")
    expect(tpl.trimEnd().endsWith("</p>")).toBe(true)
  })

  it("never uses the service-role key or the contacts/telemetry client in portal pages", () => {
    for (const rel of [
      "lib/portal/supabase/server.ts", "lib/portal/viewer.ts", "lib/portal/session-proxy.ts",
      "app/portal/login/actions.ts", "app/portal/auth/verify/route.ts", "app/portal/(authed)/layout.tsx",
    ]) {
      const src = read(rel)
      expect(src, rel).not.toContain("SERVICE_ROLE")
      expect(src, rel).not.toContain("supabase-server")
    }
  })

  it("marketing chrome is suppressed on /portal", () => {
    for (const rel of ["components/cookie-consent.tsx", "components/escape-back.tsx", "components/prefetch-home-route.tsx", "components/phone-list-popup.tsx"]) {
      expect(read(rel), rel).toContain("isPortalPathname(")
    }
  })
})
