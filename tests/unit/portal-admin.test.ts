import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  base32Decode, base32Encode, checkAdminTotp, getAdminTotpSecret, isAdminTotpRequired, resetAdminTotpReplayGuard, totpCode, totpCounter,
  verifyTotp,
} from "@/lib/admin-totp"
import {
  nextStepStatus, optionalDate, optionalHttpsUrl, optionalMoney, optionalText, parseBool, parseBrand, parseDocCategory, parseDocStatus,
  parseEmail, parseRequestStatus, parseStage, parseStepIndex, parseTodoOwner, requiredText,
} from "@/lib/portal/admin/input"
import {
  STAGE_LABEL, clientName, clientPhasePreview, filterThreads, inboxThreads, inboxTime, isArchived, isProspect, matchesBrand, parseBrandFilter,
  parseInboxFilter, parseStageFilter, parseTodoFilter, todoMatches,
} from "@/lib/portal/admin/view-model"
import { auditRow, writeAudit } from "@/lib/portal/admin/audit"
import type { AdminEvent } from "@/lib/portal/admin/data"
import { SALES_STAGES } from "@/lib/portal/types"

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), "utf8")

describe("admin TOTP (RFC 6238)", () => {
  const rfcKey = Buffer.from("12345678901234567890") // RFC 6238 appendix B SHA-1 key
  const original = process.env.ADMIN_TOTP_SECRET
  afterEach(() => {
    if (original === undefined) delete process.env.ADMIN_TOTP_SECRET
    else process.env.ADMIN_TOTP_SECRET = original
    resetAdminTotpReplayGuard()
  })

  it("matches the RFC 6238 test vectors (6-digit truncation)", () => {
    expect(totpCode(rfcKey, totpCounter(59_000))).toBe("287082")
    expect(totpCode(rfcKey, totpCounter(1_111_111_109_000))).toBe("081804")
    expect(totpCode(rfcKey, totpCounter(2_000_000_000_000))).toBe("279037")
  })

  it("base32 round-trips and tolerates app formatting", () => {
    expect(base32Decode(base32Encode(rfcKey))?.equals(rfcKey)).toBe(true)
    expect(base32Decode("gezd gnbv-gy3t qojq==")?.toString()).toBe("1234567890")
    expect(base32Decode("not base32!")).toBeNull()
    expect(base32Decode("")).toBeNull()
  })

  it("accepts ±1 time step, rejects others and non-digits", () => {
    const t = 1_700_000_000_000
    const c = totpCounter(t)
    expect(verifyTotp(rfcKey, totpCode(rfcKey, c), t)).toBe(c)
    expect(verifyTotp(rfcKey, totpCode(rfcKey, c - 1), t)).toBe(c - 1)
    expect(verifyTotp(rfcKey, totpCode(rfcKey, c + 1), t)).toBe(c + 1)
    expect(verifyTotp(rfcKey, totpCode(rfcKey, c + 3), t)).toBeNull()
    expect(verifyTotp(rfcKey, "12a456", t)).toBeNull()
    expect(verifyTotp(rfcKey, "1234567", t)).toBeNull()
  })

  it("is off when unset, fails closed when malformed, and blocks replays", () => {
    delete process.env.ADMIN_TOTP_SECRET
    expect(isAdminTotpRequired()).toBe(false)
    expect(checkAdminTotp(undefined)).toBe(true)

    process.env.ADMIN_TOTP_SECRET = "too-short!"
    expect(isAdminTotpRequired()).toBe(true)
    expect(getAdminTotpSecret()).toBeNull()
    expect(checkAdminTotp("123456")).toBe(false)

    process.env.ADMIN_TOTP_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" // 20 bytes
    const key = getAdminTotpSecret()!
    const now = Date.now()
    const good = totpCode(key, totpCounter(now))
    expect(checkAdminTotp(123456)).toBe(false)
    expect(checkAdminTotp(good === "000000" ? "111111" : "000000", now)).toBe(false)
    expect(checkAdminTotp(good, now)).toBe(true)
    expect(checkAdminTotp(good, now)).toBe(false) // replay
  })
})

describe("admin form input", () => {
  it("text: trims, blank → null, too long → undefined (rejected, not truncated)", () => {
    expect(optionalText("  hi \r\n there ")).toBe("hi \n there")
    expect(optionalText("   ")).toBeNull()
    expect(optionalText(null)).toBeNull()
    expect(optionalText(5)).toBeUndefined()
    expect(optionalText("x".repeat(11), 10)).toBeUndefined()
    expect(requiredText("  Name ")).toBe("Name")
    expect(requiredText("")).toBeNull()
    expect(requiredText("x".repeat(201))).toBeNull()
  })
  it("dates must be real calendar dates", () => {
    expect(optionalDate("2027-01-18")).toBe("2027-01-18")
    expect(optionalDate("")).toBeNull()
    expect(optionalDate(undefined)).toBeNull()
    for (const bad of ["2027-02-30", "18/01/2027", "2027-1-1", 5]) expect(optionalDate(bad)).toBeUndefined()
  })
  it("money keeps blank budgets blank", () => {
    expect(optionalMoney("$98,765.43")).toBe(98765.43)
    expect(optionalMoney(" 3000 ")).toBe(3000)
    expect(optionalMoney("")).toBeNull()
    expect(optionalMoney(null)).toBeNull()
    for (const bad of ["-5", "1.234", "abc", "99999999999", 7]) expect(optionalMoney(bad)).toBeUndefined()
  })
  it("links are https-only", () => {
    expect(optionalHttpsUrl("https://example.com/a")).toBe("https://example.com/a")
    expect(optionalHttpsUrl("")).toBeNull()
    expect(optionalHttpsUrl("  ")).toBeNull()
    for (const bad of ["http://example.com", "javascript:alert(1)", "nope", 3, `https://x.com/${"a".repeat(2000)}`]) expect(optionalHttpsUrl(bad)).toBeUndefined()
  })
  it("enums and small parsers", () => {
    expect(parseBrand("OUT//SIDE")).toBe("OUT//SIDE")
    expect(parseBrand("")).toBeNull()
    expect(parseBrand("FAKE//SIDE")).toBeUndefined()
    expect(parseStage("quoting")).toBe("quoting")
    expect(parseStage("Quoting")).toBeNull()
    expect(parseDocCategory("internal")).toBe("internal")
    expect(parseDocCategory("secret")).toBeNull()
    expect(parseDocStatus("signed")).toBe("signed")
    expect(parseDocStatus("")).toBeNull()
    expect(parseDocStatus("done")).toBeUndefined()
    expect(parseRequestStatus("confirmed")).toBe("confirmed")
    expect(parseRequestStatus("x")).toBeNull()
    expect(parseTodoOwner("client")).toBe("client")
    expect(parseTodoOwner("admin")).toBeNull()
    expect(parseStepIndex("7")).toBe(7)
    for (const bad of ["8", "-1", "1.5", null]) expect(parseStepIndex(bad)).toBeNull()
    expect([nextStepStatus("todo"), nextStepStatus("doing"), nextStepStatus("done"), nextStepStatus(undefined)]).toEqual(["doing", "done", "todo", "todo"])
    expect(parseBool("on")).toBe(true)
    expect(parseBool(null)).toBe(false)
    expect(parseEmail(" Will+PortalInvite@LUPFR.com ")).toBe("will+portalinvite@lupfr.com")
  })
})

const ev = (o: Partial<AdminEvent>): AdminEvent => ({
  id: "e", client_id: "c", name: "E", start_time: null, end_time: null, venue: null, address: null, arrival_notes: null, dress_code: null,
  age_policy: null, ticket_url: null, day_of_contact: null, brand: null, sales_stage: "lead", date: null, time_note: null, location: null,
  guests: null, brief: null, addons: [], steps: Array(8).fill("todo"), contract_status: "draft", signed_at: null, signed_contract_path: null, now_note: null,
  created_at: "", updated_at: "", private: null, ...o,
})

describe("admin view-model", () => {
  it("stages, prospects and filters", () => {
    expect(SALES_STAGES).toEqual(["lead", "quoting", "sent", "signed"])
    expect(Object.values(STAGE_LABEL)).toEqual(["Lead", "Quoting", "Sent", "Signed"])
    expect(isProspect("sent")).toBe(true)
    expect(isProspect("signed")).toBe(false)
    expect(isArchived(ev({}))).toBe(false)
    expect(isArchived(ev({ private: { value: null, value_note: null, contact: null, owner: null, status: null, next_action: null, archived_at: "2026-12-01" } }))).toBe(true)
    expect(matchesBrand({ brand: null }, null)).toBe(true)
    expect(matchesBrand({ brand: null }, "tbd")).toBe(true)
    expect(matchesBrand(ev({ brand: "SEA//SIDE" }), "OUT//SIDE")).toBe(false)
    expect(parseBrandFilter("tbd")).toBe("tbd")
    expect(parseBrandFilter("HIGH//RISE")).toBe("HIGH//RISE")
    expect(parseBrandFilter(["x"])).toBeNull()
    expect(parseStageFilter("quoting")).toBe("quoting")
    expect(parseStageFilter("archived")).toBe("archived")
    expect(parseStageFilter("wrapped")).toBeNull()
    expect(parseStageFilter("nope")).toBeNull()
    expect(parseStage("signed")).toBe("signed")
    expect(parseStage("booked")).toBeNull()
  })
  it("inbox threads: only conversations with messages, latest first; unread vs. the admin's last visit", () => {
    const msgs = [
      { client_id: "a", author_role: "client" as const, text: "Hello there", created_at: "2026-12-01T00:00:00Z" },
      { client_id: "a", author_role: "lupfr" as const, text: "2", created_at: "2026-12-03T00:00:00Z" },
      { client_id: "b", author_role: "client" as const, text: "Invoice question", created_at: "2026-12-02T00:00:00Z" },
      { client_id: "c", author_role: "lupfr" as const, text: "Welcome!", created_at: "2026-12-04T00:00:00Z" },
    ]
    const t = inboxThreads(msgs)
    expect(t.map((x) => [x.clientId, x.count, x.replyNeeded, x.unread])).toEqual([["c", 1, false, false], ["a", 2, false, true], ["b", 1, true, true]])
    const read = inboxThreads(msgs, new Map([["a", "2026-12-01T00:00:01Z"], ["b", "2026-12-01T00:00:00Z"]]))
    expect(read.map((x) => [x.clientId, x.unread])).toEqual([["c", false], ["a", false], ["b", true]])
    const names: Record<string, string> = { a: "Acme Events", b: "Bay Club", c: "Cove" }
    const nameOf = (id: string) => names[id]
    expect(filterThreads(t, msgs, nameOf, "", "unread").map((x) => x.clientId)).toEqual(["a", "b"])
    expect(filterThreads(t, msgs, nameOf, "bay", "all").map((x) => x.clientId)).toEqual(["b"])
    expect(filterThreads(t, msgs, nameOf, "HELLO", "all").map((x) => x.clientId)).toEqual(["a"])
    expect(filterThreads(t, msgs, nameOf, "welcome", "unread")).toEqual([])
    expect(parseInboxFilter("unread")).toBe("unread")
    expect(parseInboxFilter(["unread"])).toBe("all")
  })
  it("inbox time: clock today, month/day this year, with year before (Pacific)", () => {
    const now = new Date("2026-12-07T20:00:00Z")
    expect(inboxTime("2026-12-07T22:14:00Z", now)).toBe("2:14 PM")
    expect(inboxTime("2026-12-03T20:00:00Z", now)).toBe("Dec 3")
    expect(inboxTime("2025-12-03T20:00:00Z", now)).toBe("Dec 3, 2025")
  })
  it("client phase preview mirrors client_events.phase (0009/0010)", () => {
    const today = "2026-12-03"
    expect(clientPhasePreview("signed", "2026-12-01", today)).toBe("Wrapped")
    expect(clientPhasePreview("quoting", "2026-12-10", today)).toBe("Event week")
    expect(clientPhasePreview("signed", "2027-01-20", today)).toBe("Confirmed")
    expect(clientPhasePreview("sent", "2027-01-20", today)).toBe("Planning")
    expect(clientPhasePreview("lead", null, today)).toBe("Planning")
    for (const file of ["supabase/migrations/0009_stages_additive_archive_inbox.sql", "supabase/migrations/0010_four_sales_stages.sql"]) {
      const sql = read(file)
      for (const phase of ["'Wrapped'", "'Event week'", "'Confirmed'", "'Planning'", "+ 7"]) expect(sql).toContain(phase)
    }
  })
  it("to-do filters, client names", () => {
    expect(parseTodoFilter("complete")).toBe("complete")
    expect(parseTodoFilter(undefined)).toBe("open")
    expect([todoMatches({ done: true }, "open"), todoMatches({ done: true }, "complete"), todoMatches({ done: false }, "all")]).toEqual([false, true, true])
    expect(clientName([{ id: "a", name: "Acme" }], "a")).toBe("Acme")
    expect(clientName([], "zz")).toBe("Unknown client")
  })
})

describe("audit log", () => {
  it("maps entries to audit_log rows and never throws on insert failure", async () => {
    expect(auditRow({ actor: "admin:will@lupfr.com", action: "update", table: "todos", rowId: "1", after: { done: true } })).toEqual({
      actor: "admin:will@lupfr.com", action: "update", table_name: "todos", row_id: "1", before: null, after: { done: true },
    })
    const insert = vi.fn().mockResolvedValue({ error: { message: "boom" } })
    const db = { from: vi.fn(() => ({ insert })) }
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    await writeAudit(db as never, { actor: "a", action: "delete", table: "events", rowId: "e" })
    expect(insert).toHaveBeenCalledOnce()
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe("invites", () => {
  const env = { ...process.env }
  beforeEach(() => { vi.resetModules() })
  afterEach(() => {
    for (const k of ["PORTAL_INVITE_DRY_RUN", "VERCEL", "VERCEL_ENV"]) delete process.env[k]
    Object.assign(process.env, { NODE_ENV: env.NODE_ENV })
  })

  it("invite links land on the main host, never the admin host", async () => {
    const { portalInviteOrigin } = await import("@/lib/portal/admin/invite")
    const { SITE_URL } = await import("@/lib/site")
    expect(portalInviteOrigin("admin.lupfr.com", "https")).toBe(SITE_URL)
    expect(portalInviteOrigin("lupfr.com", "https")).toBe(SITE_URL)
    expect(portalInviteOrigin("admin.localhost:3000", "http")).toBe("http://localhost:3000")
    expect(portalInviteOrigin("evil.example.com", "https")).toBe(SITE_URL)
    expect(portalInviteOrigin(null, null)).toBe(SITE_URL)
  })

  it("dry run only locally (never on Vercel or in production builds)", async () => {
    const { isInviteDryRun } = await import("@/lib/portal/admin/invite")
    process.env.PORTAL_INVITE_DRY_RUN = "1"
    expect(isInviteDryRun()).toBe(true)
    process.env.VERCEL = "1"
    expect(isInviteDryRun()).toBe(false)
    delete process.env.VERCEL
    vi.stubEnv("NODE_ENV", "production")
    expect(isInviteDryRun()).toBe(false)
    vi.unstubAllEnvs()
  })

  function fakeDb(opts: { profile?: string | null; member?: boolean; inviteError?: string; memberError?: string }) {
    const calls: string[] = []
    const chain = (table: string) => {
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.ilike = () => q
      q.eq = () => q
      q.limit = async () => ({ data: opts.profile ? [{ id: opts.profile }] : [], error: null })
      q.then = (res: (v: unknown) => unknown) => res({ data: opts.member ? [{ user_id: opts.profile }] : [], error: null })
      q.insert = async (row: unknown) => { calls.push(`insert:${table}:${JSON.stringify(row)}`); return { error: opts.memberError ? { message: opts.memberError } : null } }
      return q
    }
    const auth = {
      admin: {
        inviteUserByEmail: vi.fn(async (email: string, o: { redirectTo: string }) => {
          calls.push(`invite:${email}:${o.redirectTo}`)
          return opts.inviteError ? { data: { user: null }, error: { message: opts.inviteError } } : { data: { user: { id: "new-user" } }, error: null }
        }),
        generateLink: vi.fn(async () => { calls.push("generateLink"); return { data: { user: { id: "dry-user" } }, error: null } }),
      },
    }
    return { db: { from: chain, auth } as never, calls }
  }

  it("new person: invite email (redirect to /client/auth/confirm), then membership", async () => {
    const { addClientMember } = await import("@/lib/portal/admin/invite")
    const { db, calls } = fakeDb({ profile: null })
    const r = await addClientMember(db, "client-1", "new@example.com", "https://lupfr.com")
    expect(r).toEqual({ status: "invited", dryRun: false, userId: "new-user" })
    expect(calls[0]).toBe("invite:new@example.com:https://lupfr.com/client/auth/confirm")
    expect(calls[1]).toBe('insert:client_members:{"client_id":"client-1","user_id":"new-user"}')
  })

  it("dry run creates the user without email; already-member short-circuits; errors surface", async () => {
    const { addClientMember, InviteError } = await import("@/lib/portal/admin/invite")
    process.env.PORTAL_INVITE_DRY_RUN = "1"
    const dry = fakeDb({ profile: null })
    expect((await addClientMember(dry.db, "c", "n@example.com", "http://localhost:3000")).status).toBe("invited")
    expect(dry.calls[0]).toBe("generateLink")
    const member = fakeDb({ profile: "u1", member: true })
    expect((await addClientMember(member.db, "c", "m@example.com", "http://localhost:3000")).status).toBe("already-member")
    expect(member.calls).toEqual([])
    const linkedDry = fakeDb({ profile: "u2" })
    expect(await addClientMember(linkedDry.db, "c", "l@example.com", "http://localhost:3000")).toEqual({ status: "linked", dryRun: true, userId: "u2" })
    delete process.env.PORTAL_INVITE_DRY_RUN
    await expect(addClientMember(fakeDb({ profile: null, inviteError: "rate limited" }).db, "c", "x@example.com", "https://lupfr.com")).rejects.toBeInstanceOf(InviteError)
    await expect(addClientMember(fakeDb({ profile: "u3", memberError: "fk" }).db, "c", "x@example.com", "https://lupfr.com")).rejects.toThrow(/Couldn't add the member/)
  })

  it("existing user (not a member): membership + magic-link email", async () => {
    const signInWithOtp = vi.fn(async () => ({ error: null }))
    vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { signInWithOtp } }) }))
    vi.doMock("@/lib/portal/env", async (orig) => ({ ...(await orig<object>()), getPortalPublicConfig: () => ({ url: "https://x.supabase.co", anonKey: "anon" }) }))
    const { addClientMember } = await import("@/lib/portal/admin/invite")
    const { db, calls } = fakeDb({ profile: "u9" })
    expect((await addClientMember(db, "c", "old@example.com", "https://lupfr.com")).status).toBe("linked")
    expect(calls).toEqual(['insert:client_members:{"client_id":"c","user_id":"u9"}'])
    expect(signInWithOtp).toHaveBeenCalledWith({ email: "old@example.com", options: { shouldCreateUser: false, emailRedirectTo: "https://lupfr.com/client/auth/confirm" } })
    signInWithOtp.mockResolvedValueOnce({ error: { message: "smtp" } } as never)
    await expect(addClientMember(fakeDb({ profile: "u9" }).db, "c", "old@example.com", "https://lupfr.com")).rejects.toThrow(/sign-in email failed/)
    vi.doUnmock("@supabase/supabase-js")
    vi.doUnmock("@/lib/portal/env")
  })
})

describe("portal admin guards (static)", () => {
  const actions = read("app/admin/(authed)/(portal)/actions.ts")

  it("every exported admin action checks the admin session before reading input or the database", () => {
    expect(actions.startsWith('"use server"')).toBe(true)
    const exported = [...actions.matchAll(/export async function (\w+)\(fd: FormData\)[^{]*\{([\s\S]*?)\n\}/g)]
    expect(exported.length).toBeGreaterThanOrEqual(20)
    for (const [, name, body] of exported) {
      const guard = body.indexOf("await admin()")
      expect(guard, name).toBeGreaterThan(-1)
      for (const risky of ["fd.get(", ".from(", "eventFields(", "privateFields("]) {
        const at = body.indexOf(risky)
        if (at !== -1) expect(at, `${name}: ${risky} before admin()`).toBeGreaterThan(guard)
      }
    }
    expect(actions).toMatch(/async function admin\(\)[\s\S]*requireAdminSession\(\)/)
  })

  it("the service-role client is imported only by admin server code", () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(path.join(rootDir, dir), { withFileTypes: true })) {
        const rel = path.join(dir, e.name)
        if (e.isDirectory()) walk(rel)
        else if (/\.(ts|tsx)$/.test(e.name)) files.push(rel)
      }
    }
    for (const d of ["app", "components", "lib"]) walk(d)
    const importers = files.filter((f) => /portal\/supabase\/admin["']/.test(read(f)))
    // + the Stripe webhook route (spec: "Webhook uses the service role, server-side only"); it verifies the Stripe
    // signature before using the client (tests/unit/portal-stripe-webhook.test.ts).
    // + the client contract download (Phase 4): membership is proven with the caller's own RLS session first
    // (tests/unit/portal-client-payments.test.ts checks the order).
    expect(importers.sort()).toEqual([
      "app/admin/(authed)/(portal)/actions.ts", "app/admin/(authed)/(portal)/layout.tsx", "lib/portal/admin/data.ts", "app/api/stripe/webhook/route.ts",
      "app/api/portal/contract/[eventId]/route.ts",
    ].sort())
    const adminDataUsers = files.filter((f) => /portal\/admin\/data["']/.test(read(f)) && !f.endsWith("lib/portal/admin/view-model.ts"))
    for (const f of [...importers, ...adminDataUsers]) {
      expect(f.startsWith("app/client") || f.startsWith("components/portal/") && !f.startsWith("components/portal/admin/"), f).toBe(false)
      expect(read(f).startsWith('"use client"'), f).toBe(false)
    }
  })

  it("client portal code never imports admin modules", () => {
    for (const f of ["lib/portal/data.ts", "app/client/(authed)/page.tsx", "app/client/(authed)/documents/page.tsx", "components/portal/portal-shell.tsx"]) {
      expect(read(f), f).not.toMatch(/portal\/admin|supabase\/admin|admin-auth/)
    }
  })

  it("Invite template: invite type, token hash, events@ contact, short", () => {
    const t = read("supabase/templates/invite.html")
    expect(t).toContain("{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite")
    expect(t).toContain("events@lupfr.com")
    expect(t).not.toContain("ConfirmationURL")
    expect(t).not.toContain("hello@")
    expect(t.trim().split("\n")).toHaveLength(4)
  })
})
