import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  appleMapsUrl, daysUntil, documentStatus, formatDate, formatDateTime, latestFromLupfr, liveRequests, messageAuthor, money, nextMove,
  planningSteps, primaryEvent, requestLabel, safeHttpsUrl, sortEvents, splitTodos, stepCounts, todayInPortalTz,
} from "@/lib/portal/view-model"
import { parseMessage, parseServiceId, parseTier, parseUuid } from "@/lib/portal/actions-input"
import { activeNavKey } from "@/components/portal/nav-items"
import type { ClientTodoRow, MessageRow } from "@/lib/portal/types"

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), "utf8")

const todo = (o: Partial<ClientTodoRow>): ClientTodoRow => ({ id: "t", client_id: "c", event_id: null, title: "x", due: null, owner: "client", done: false, created_at: "", ...o })
const msg = (o: Partial<MessageRow>): MessageRow => ({ id: "m", client_id: "c", author_id: null, author_role: "client", text: "t", created_at: "2026-01-01T00:00:00Z", ...o })

describe("dates (calendar dates, Pacific time)", () => {
  it("today is the Pacific calendar date, not UTC", () => {
    expect(todayInPortalTz(new Date("2026-12-04T03:00:00Z"))).toBe("2026-12-03") // 7pm PT on Dec 3
    expect(todayInPortalTz(new Date("2026-12-04T09:00:00Z"))).toBe("2026-12-04")
  })
  it("daysUntil counts whole days and handles past/unknown", () => {
    expect(daysUntil("2026-12-10", "2026-12-03")).toBe(7)
    expect(daysUntil("2026-12-01", "2026-12-03")).toBe(-2)
    expect(daysUntil("2027-03-15", "2027-03-01")).toBe(14) // across DST
    expect(daysUntil(null, "2026-12-03")).toBeNull()
    expect(daysUntil("soon", "2026-12-03")).toBeNull()
  })
  it("formatDate never shifts a day and shows TBD", () => {
    expect(formatDate("2027-01-01")).toBe("Jan 1, 2027")
    expect(formatDate(null)).toBe("TBD")
    expect(formatDate("bad", "—")).toBe("—")
    expect(formatDateTime("2026-12-03T22:35:00Z")).toMatch(/Dec 3.*2:35/)
  })
})

describe("events", () => {
  const ev = (name: string, date: string | null) => ({ name, date })
  it("primary event: soonest upcoming, else undated, else latest past", () => {
    expect(primaryEvent([ev("a", "2027-02-01"), ev("b", "2027-01-01"), ev("old", "2026-01-01")], "2026-12-03")?.name).toBe("b")
    expect(primaryEvent([ev("old", "2026-01-01"), ev("tbd", null)], "2026-12-03")?.name).toBe("tbd")
    expect(primaryEvent([ev("old", "2026-01-01"), ev("older", "2025-01-01")], "2026-12-03")?.name).toBe("old")
    expect(primaryEvent([], "2026-12-03")).toBeNull()
    expect(sortEvents([ev("z", null), ev("b", "2027-01-01"), ev("a", "2027-01-01")]).map((e) => e.name)).toEqual(["a", "b", "z"])
  })
  it("planning steps always has 8 entries and sanitises bad values", () => {
    expect(planningSteps(null)).toHaveLength(8)
    expect(planningSteps(["done", "bogus" as never]).map((s) => s.status).slice(0, 3)).toEqual(["done", "todo", "todo"])
    expect(stepCounts(["done", "done", "doing", "todo", "todo", "todo", "todo", "todo"])).toEqual({ done: 2, doing: 1, total: 8 })
  })
})

describe("to-dos, payments, documents, messages", () => {
  it("splits and orders to-dos; next move is the client's earliest open one", () => {
    const list = [
      todo({ id: "1", due: "2026-12-20" }), todo({ id: "2", due: "2026-12-10" }), todo({ id: "3", done: true, due: "2026-12-01" }),
      todo({ id: "4", owner: "lupfr", due: "2026-12-05" }),
    ]
    expect(splitTodos(list).mine.map((t) => t.id)).toEqual(["2", "1", "3"])
    expect(splitTodos(list).ours.map((t) => t.id)).toEqual(["4"])
    expect(nextMove(list)?.id).toBe("2")
    expect(nextMove([todo({ done: true })])).toBeNull()
  })
  it("formats money", () => {
    expect(money(1234.5)).toBe("$1,234.5")
    expect(money("x")).toBe("$0")
  })
  it("document status pills (agreements only)", () => {
    expect(documentStatus({ category: "agreement", status: "awaiting_signature" })).toEqual({ label: "Awaiting signature — your producer will send it", tone: "text" })
    expect(documentStatus({ category: "agreement", status: "signed" })?.label).toBe("Signed")
    expect(documentStatus({ category: "agreement", status: null })?.label).toBe("Draft")
    expect(documentStatus({ category: "shared", status: null })).toBeNull()
  })
  it("message authors as a client sees them", () => {
    expect(messageAuthor(msg({ author_role: "lupfr" }), "me")).toBe("LUPFR")
    expect(messageAuthor(msg({ author_id: "me" }), "me")).toBe("You")
    expect(messageAuthor(msg({ author_id: "other" }), "me")).toBe("Your team")
    expect(latestFromLupfr([msg({ id: "a", author_role: "lupfr", created_at: "2026-01-01" }), msg({ id: "b", author_role: "lupfr", created_at: "2026-02-01" }), msg({ id: "c" })])?.id).toBe("b")
    expect(latestFromLupfr([msg({})])).toBeNull()
  })
  it("live service requests skip removed ones", () => {
    const reqs = [
      { id: "1", event_id: "e", service_id: "media", tier: "elevated" as const, status: "requested" as const, created_at: "" },
      { id: "2", event_id: "e", service_id: "decor", tier: "starter" as const, status: "removed" as const, created_at: "" },
      { id: "3", event_id: "other", service_id: "bar", tier: "starter" as const, status: "requested" as const, created_at: "" },
    ]
    expect(Object.keys(liveRequests(reqs, "e"))).toEqual(["media"])
    expect(requestLabel(reqs[0], [{ id: "media", category: "core", name: "Media & content", subtitle: null, tiers: [], sort: 1 }])).toBe("Media & content · Elevated")
    expect(requestLabel(reqs[2], [])).toBe("bar · Starter")
  })
})

describe("links and inputs", () => {
  it("only https links are clickable", () => {
    expect(safeHttpsUrl("https://example.com/t")).toBe("https://example.com/t")
    for (const bad of ["javascript:alert(1)", "http://example.com", "data:text/html,x", "//x.com", "nope", "", null]) expect(safeHttpsUrl(bad)).toBeNull()
    expect(appleMapsUrl("Pier 27, SF")).toBe("https://maps.apple.com/?q=Pier%2027%2C%20SF")
  })
  it("server-action inputs are validated before any RPC", () => {
    expect(parseUuid("0D9B6A3E-1C2B-4D5E-8F90-123456789ABC")).toBe("0d9b6a3e-1c2b-4d5e-8f90-123456789abc")
    for (const bad of ["x", "' or 1=1", null, 5]) expect(parseUuid(bad)).toBeNull()
    expect(parseServiceId("media")).toBe("media")
    for (const bad of ["Media", "a b", "", "x".repeat(64), null]) expect(parseServiceId(bad)).toBeNull()
    expect(parseTier("premium")).toBe("premium")
    expect(parseTier("gold")).toBeNull()
    expect(parseMessage("  hi \r\n there ")).toBe("hi \n there")
    for (const bad of ["   ", "x".repeat(4001), null]) expect(parseMessage(bad)).toBeNull()
  })
  it("nav highlights the right tab", () => {
    expect(activeNavKey("/client")).toBe("overview")
    expect(activeNavKey("/client/events")).toBe("events")
    expect(activeNavKey("/client/messages/x")).toBe("messages")
    expect(activeNavKey("/client/unknown")).toBe("overview")
  })
})

describe("portal pages never read admin-only data (static)", () => {
  const data = read("lib/portal/data.ts")
  it("data layer names columns, uses client views, never base events/todos/services or event_private", () => {
    expect(data).not.toMatch(/\.select\(\s*["'`]\*/)
    for (const table of ["events", "event_private", "todos", "services", "update_queue", "audit_log"]) {
      expect(data, table).not.toMatch(new RegExp(`from\\(["']${table}["']\\)`))
    }
    expect(data).toContain('from("client_events")')
    expect(data).toContain('from("client_todos")')
    expect(data).toContain('from("client_services")')
    const columns = (name: string) => (data.match(new RegExp(`${name} =\\s*\\n?\\s*"([^"]+)"`))?.[1] ?? "").split(",").map((c) => c.trim())
    const events = columns("EVENT_COLUMNS")
    expect(events.length).toBeGreaterThan(10)
    for (const col of ["sales_stage", "addons", "value", "value_note", "status", "next_action", "owner", "contact"]) expect(events, col).not.toContain(col)
    expect(columns("PAYMENT_COLUMNS")).not.toContain("stripe_invoice_id")
    expect(columns("DOCUMENT_COLUMNS")).not.toContain("storage_path")
  })
  it("no portal page, component or action uses the service-role key", () => {
    const files = [
      "lib/portal/data.ts", "app/client/(authed)/actions.ts", "app/client/(authed)/page.tsx", "app/client/(authed)/events/page.tsx",
      "app/client/(authed)/todos/page.tsx", "app/client/(authed)/documents/page.tsx", "app/client/(authed)/payments/page.tsx",
      "app/client/(authed)/messages/page.tsx", "components/portal/services-picker.tsx",
    ]
    for (const f of files) expect(read(f), f).not.toMatch(/SERVICE_ROLE|supabase-server|getPortalServiceConfig/)
  })
  it("portal.css is scoped under .pt (cannot restyle the marketing site)", () => {
    const css = read("app/client/portal.css").replace(/\/\*[\s\S]*?\*\//g, "")
    const selectors = [...css.matchAll(/(^|})\s*([^@{}][^{}]*)\{/g)].map((m) => m[2].trim()).filter((s) => !/^(from|to|\d+%|@)/.test(s))
    expect(selectors.length).toBeGreaterThan(100)
    for (const sel of selectors) for (const part of sel.split(",")) expect(part.trim(), part).toMatch(/^\.pt(\b|[ :.[])/)
  })
  it("client-facing copy avoids sales-stage words", () => {
    for (const f of ["app/client/(authed)/page.tsx", "app/client/(authed)/events/page.tsx"]) {
      expect(read(f), f).not.toMatch(/\b(booked|qualify|discovery|scoping|quoting)\b/i)
    }
  })
  /**
   * "Signed" and "Sent" are ordinary client words (contracts), so a word ban can't catch a stage leak. Structural
   * guard instead (owner, 2026-12-07): no client page, client component or client data loader touches the stage
   * column, the admin stage helpers, or admin markup. verify-portal-rls checks the DB side (client_events has no
   * sales_stage); verify-portal-pages checks rendered HTML for "Quoting" and the raw values.
   */
  it("client code never touches sales stages or admin code", () => {
    const walk = (dir: string): string[] => fs.readdirSync(path.join(rootDir, dir), { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(`${dir}/${d.name}`) : /\.(tsx?|mjs)$/.test(d.name) ? [`${dir}/${d.name}`] : [])
    const files = [
      ...walk("app/client"),
      ...walk("components/portal").filter((f) => !f.startsWith("components/portal/admin/")),
      "lib/portal/data.ts", "lib/portal/view-model.ts",
    ]
    expect(files.length).toBeGreaterThan(20)
    for (const f of files) {
      const src = read(f)
      expect(src, f).not.toMatch(/lib\/portal\/admin\/|components\/portal\/admin\//)
      expect(src, f).not.toMatch(/\b(sales_stage|STAGE_LABEL|SALES_STAGES|LEGACY_SALES_STAGES|normalizeStage|PROSPECT_STAGES)\b/)
      expect(src, f).not.toMatch(/data-admin-/)
    }
  })
})
