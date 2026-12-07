import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { memberStatus, resolveBillTo, wantsInvite } from "@/lib/portal/admin/accounts"
import { semesterGroups, semesterOf } from "@/lib/portal/view-model"

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8")

describe("accounts: member status", () => {
  it("Active with last sign-in once signed in; otherwise Invited with when", () => {
    expect(memberStatus({ last_sign_in_at: "2026-12-04T18:00:00Z", invited_at: "2026-12-01T00:00:00Z" })).toEqual({ state: "active", at: "2026-12-04T18:00:00Z" })
    expect(memberStatus({ invited_at: "2026-12-01T00:00:00Z", created_at: "2026-11-30T00:00:00Z" })).toEqual({ state: "invited", at: "2026-12-01T00:00:00Z" })
    expect(memberStatus({ created_at: "2026-11-30T00:00:00Z" })).toEqual({ state: "invited", at: "2026-11-30T00:00:00Z" })
    expect(memberStatus(null)).toEqual({ state: "invited", at: null })
  })
})

describe("accounts: bill-to", () => {
  const members = [{ email: null }, { email: "first@x.edu" }, { email: "second@x.edu" }]
  it("override wins, else first invited person with an email, else none", () => {
    expect(resolveBillTo("ap@x.edu", members)).toEqual({ email: "ap@x.edu", source: "account" })
    expect(resolveBillTo(null, members)).toEqual({ email: "first@x.edu", source: "first-invited" })
    expect(resolveBillTo(undefined, [])).toBeNull()
  })
  it("invite checkbox", () => {
    expect(wantsInvite("on")).toBe(true)
    expect(wantsInvite("1")).toBe(true)
    expect(wantsInvite(null)).toBe(false)
    expect(wantsInvite("")).toBe(false)
  })
})

describe("client event switcher: semesters", () => {
  it("maps months to Spring / Summer / Fall", () => {
    expect(semesterOf("2027-01-10").label).toBe("Spring 2027")
    expect(semesterOf("2027-05-31").label).toBe("Spring 2027")
    expect(semesterOf("2027-06-01").label).toBe("Summer 2027")
    expect(semesterOf("2026-08-01").label).toBe("Fall 2026")
    expect(semesterOf("2026-12-31").label).toBe("Fall 2026")
  })

  it("upcoming semesters first (soonest first), then Date TBD, then past (most recent first)", () => {
    const ev = (name: string, date: string | null) => ({ name, date })
    const groups = semesterGroups([
      ev("Spring Formal", "2027-04-10"), ev("Fall Kickoff", "2026-09-12"), ev("Winter Formal", "2026-12-12"),
      ev("Spring 2026 Formal", "2026-04-01"), ev("Retreat", null), ev("Rush", "2027-01-20"),
    ], "2026-12-05")
    expect(groups.map((g) => [g.label, g.upcoming, g.events.map((e) => e.name)])).toEqual([
      ["Fall 2026", true, ["Fall Kickoff", "Winter Formal"]],
      ["Spring 2027", true, ["Rush", "Spring Formal"]],
      ["Date TBD", true, ["Retreat"]],
      ["Spring 2026", false, ["Spring 2026 Formal"]],
    ])
    expect(semesterGroups([], "2026-12-05")).toEqual([])
  })
})

describe("accounts: static guards", () => {
  it("billing_email is never selected by client-side code; migration keeps the client grant", () => {
    for (const f of ["lib/portal/data.ts", "app/client/(authed)/page.tsx", "app/client/(authed)/events/page.tsx"]) {
      expect(read(f)).not.toContain("billing_email")
    }
    const sql = read("supabase/migrations/0007_account_billing_email.sql")
    expect(sql).not.toMatch(/^\s*(grant|revoke)\b/im)
    expect(sql).not.toMatch(/^\s*drop\b/im)
  })
  it("nav tab says Clients (PORTAL_DESIGN_V2), the page says Accounts; invite and resend are admin actions behind admin()", () => {
    expect(read("components/portal/admin/admin-nav.tsx")).toContain('href: "/admin/clients", label: "Clients"')
    expect(read("app/admin/(authed)/(portal)/clients/page.tsx")).toMatch(/Accounts/)
    const actions = read("app/admin/(authed)/(portal)/actions.ts")
    for (const name of ["resendMemberAction", "setBillingEmailAction"]) {
      const body = actions.slice(actions.indexOf(`export async function ${name}`))
      expect(body.slice(0, 200)).toContain("await admin()")
    }
  })
})
