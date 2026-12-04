import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { isPortalPathname, PORTAL_LOGIN_PATH } from "@/lib/portal/paths"
import { PORTAL_CONFIRM_PATH, PORTAL_HOME_PATH, PORTAL_LOGIN_PATH as REDIRECT_LOGIN } from "@/lib/portal/redirect"
import { isPortalPath } from "@/lib/portal/session-proxy"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8")

describe("client portal lives at /client (renamed from /portal, 2026-12-03)", () => {
  it("routes, constants and path checks use /client", () => {
    expect([PORTAL_HOME_PATH, PORTAL_LOGIN_PATH, PORTAL_CONFIRM_PATH]).toEqual(["/client", "/client/login", "/client/auth/confirm"])
    expect(REDIRECT_LOGIN).toBe(PORTAL_LOGIN_PATH)
    expect(fs.existsSync(path.join(root, "app/client/login/page.tsx"))).toBe(true)
    expect(fs.existsSync(path.join(root, "app/portal"))).toBe(false)
    for (const p of ["/client", "/client/", "/client/events"]) expect(isPortalPathname(p) && isPortalPath(p), p).toBe(true)
    for (const p of ["/portal", "/clients", "/clientx", "/", "/contact"]) expect(isPortalPathname(p) || isPortalPath(p), p).toBe(false)
  })

  it("old /portal URLs redirect permanently, keeping the rest of the path (and query) for already-sent links", async () => {
    const config = (await import("../../next.config.mjs")).default as { redirects: () => Promise<Array<Record<string, unknown>>> }
    const redirects = await config.redirects()
    expect(redirects).toEqual(expect.arrayContaining([
      { source: "/portal", destination: "/client", permanent: true },
      { source: "/portal/:path*", destination: "/client/:path*", permanent: true },
    ]))
  })

  it("selection cookie is scoped to /client; robots keeps both paths out of search", () => {
    expect(read("app/client/(authed)/actions.ts")).toContain('path: "/client"')
    const robots = read("public/robots.txt")
    expect(robots.match(/^Disallow: \/client$/gm)?.length).toBe(robots.match(/^User-agent:/gm)?.length)
  })

  it("footer and both mobile menus link to the client sign-in", () => {
    expect(read("components/footer.tsx")).toMatch(/href=\{PORTAL_LOGIN_PATH\}[^>]*data-footer-client-login/)
    for (const f of ["components/claude-home-navigation.tsx", "components/navigation.tsx"]) {
      expect(read(f), f).toMatch(/href=\{PORTAL_LOGIN_PATH\}[\s\S]{0,140}?data-mobile-client-login/)
    }
  })

  it("no hard-coded /portal URL is left in app code", () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const rel = path.join(dir, e.name)
        if (e.isDirectory()) walk(rel)
        else if (/\.(ts|tsx)$/.test(e.name)) files.push(rel)
      }
    }
    for (const d of ["app", "components", "lib"]) walk(d)
    const url = /(?<![A-Za-z0-9_@.\-])\/portal(?![A-Za-z0-9_\-.])/
    for (const f of files) expect(url.test(read(f).replace(/\/portal\.css/g, "")), f).toBe(false)
  })
})
