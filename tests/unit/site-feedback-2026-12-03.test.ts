import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { PUBLIC_CONTACT_EMAIL } from "@/lib/site"
import { CONTACT_FORM_TO_EMAIL } from "@/lib/resend"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8")

describe("owner site feedback (2026-12-03)", () => {
  it("public contact email is events@; the contact form still delivers internally", () => {
    expect(PUBLIC_CONTACT_EMAIL).toBe("events@lupfr.com")
    expect(CONTACT_FORM_TO_EMAIL).toBe("will@lupfr.com")
    expect(read("lib/phone-list-fallback.ts")).toContain("PUBLIC_CONTACT_EMAIL")
    const publicFiles: string[] = []
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const rel = path.join(dir, e.name)
        if (e.isDirectory()) { if (!/^(admin|portal)$/.test(e.name)) walk(rel) }
        else if (/\.(tsx|ts)$/.test(e.name)) publicFiles.push(rel)
      }
    }
    walk("components"); walk("app")
    for (const f of publicFiles) expect(read(f), f).not.toContain("will@lupfr.com")
  })

  it("desktop nav is a centred 1fr/auto/1fr grid; the phone bar keeps its flex layout", () => {
    const nav = read("components/claude-home-navigation.tsx")
    expect(nav).toContain("lg:grid lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]")
    expect(nav).toContain("flex h-full max-w-[1440px] items-center justify-between")
    expect(nav).toMatch(/xl:text-\[18px\]/)
    expect(nav).toContain('className="font-condensed text-3xl font-bold uppercase text-[#f3efe6]"') // mobile menu unchanged
  })

  it("LUPFR VIP tile focuses on her face", () => {
    expect(read("components/claude-home-services.tsx")).toMatch(/"LUPFR VIP": "50% 12%"/)
  })

  it("brands blurb restyle is desktop-only (>900px) and keeps the copy", () => {
    const brands = read("components/claude-home-brands.tsx")
    expect(brands).toContain("Four experience brands, one crew. Each one built around a different setting.")
    expect(brands).toContain("Explore LUPFR →")
    expect(brands).toContain("min-[901px]:border-l min-[901px]:border-white/10")
  })

  it("footer links to the client portal sign-in", () => {
    expect(read("components/footer.tsx")).toMatch(/href=\{PORTAL_LOGIN_PATH\}[^>]*data-footer-client-login/)
  })
})
