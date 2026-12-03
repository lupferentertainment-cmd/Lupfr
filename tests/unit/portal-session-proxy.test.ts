import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const ssr = vi.hoisted(() => ({ createServerClient: vi.fn() }))
vi.mock("@supabase/ssr", () => ssr)

const URL_KEY = "PORTAL_SUPABASE_URL"
const ANON_KEY = "NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY"

const opts = (m: typeof ssr) => m.createServerClient.mock.calls[0][2] as any

describe("refreshPortalSession", () => {
  const saved = { url: process.env[URL_KEY], anon: process.env[ANON_KEY] }
  beforeEach(() => {
    process.env[URL_KEY] = "https://fdkmdaroowygygbsxues.supabase.co"
    process.env[ANON_KEY] = "anon"
    ssr.createServerClient.mockReset()
  })
  afterEach(() => {
    if (saved.url === undefined) delete process.env[URL_KEY]
    else process.env[URL_KEY] = saved.url
    if (saved.anon === undefined) delete process.env[ANON_KEY]
    else process.env[ANON_KEY] = saved.anon
  })

  it("makes no Supabase call for visitors without a portal session cookie, but still marks the response private + noindex", async () => {
    const { refreshPortalSession } = await import("@/lib/portal/session-proxy")
    const res = await refreshPortalSession(new NextRequest("http://localhost:3000/portal/login"))
    expect(ssr.createServerClient).not.toHaveBeenCalled()
    expect(res.headers.get("X-Robots-Tag")).toMatch(/noindex/)
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
  })

  it("refreshes the session and forwards rotated cookies (httpOnly) when a portal cookie is present", async () => {
    ssr.createServerClient.mockImplementation((_url, _key, opts) => ({
      auth: {
        getClaims: async () => {
          opts.cookies.setAll(
            [{ name: "sb-fdkmdaroowygygbsxues-auth-token", value: "rotated", options: { ...opts.cookieOptions } }],
            { "X-Supabase-Test": "1" },
          )
          return { data: null, error: null }
        },
      },
    }))
    const { refreshPortalSession } = await import("@/lib/portal/session-proxy")
    const req = new NextRequest("http://localhost:3000/portal", {
      headers: { cookie: "sb-fdkmdaroowygygbsxues-auth-token=old" },
    })
    const res = await refreshPortalSession(req)
    expect(ssr.createServerClient).toHaveBeenCalledTimes(1)
    const setCookie = res.headers.get("set-cookie") ?? ""
    expect(setCookie).toContain("sb-fdkmdaroowygygbsxues-auth-token=rotated")
    expect(setCookie.toLowerCase()).toContain("httponly")
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
    expect(res.headers.get("X-Supabase-Test")).toBe("1")
    expect(opts(ssr).cookies.getAll()).toEqual([{ name: "sb-fdkmdaroowygygbsxues-auth-token", value: "rotated" }])
  })

  it("tolerates setAll without cache headers", async () => {
    ssr.createServerClient.mockImplementation((_url, _key, o) => ({
      auth: { getClaims: async () => { o.cookies.setAll([{ name: "sb-fdkmdaroowygygbsxues-auth-token", value: "", options: {} }]); return {} } },
    }))
    const { refreshPortalSession } = await import("@/lib/portal/session-proxy")
    const req = new NextRequest("http://localhost:3000/portal", { headers: { cookie: "sb-fdkmdaroowygygbsxues-auth-token=x" } })
    expect((await refreshPortalSession(req)).headers.get("Cache-Control")).toBe("private, no-store")
  })

  it("survives a Supabase failure (the layout decides access)", async () => {
    ssr.createServerClient.mockImplementation(() => ({ auth: { getClaims: async () => { throw new Error("down") } } }))
    const { refreshPortalSession } = await import("@/lib/portal/session-proxy")
    const req = new NextRequest("http://localhost:3000/portal", { headers: { cookie: "sb-fdkmdaroowygygbsxues-auth-token=x" } })
    expect((await refreshPortalSession(req)).headers.get("X-Robots-Tag")).toMatch(/noindex/)
  })
})
