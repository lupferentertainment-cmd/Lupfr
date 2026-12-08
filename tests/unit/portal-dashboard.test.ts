import { describe, expect, it } from "vitest"
import {
  addDays, boardColumns, boardStage, calendarMonths, brandCards, clientPaymentsDue, dashboardKpis, dueThisWeek, firstName, greetingParts, isDelivered, isSoon,
  isStale, navCounts, nextStepDue, shortWhen, split, tileStatus, upcomingEvents,
} from "@/lib/portal/admin/dashboard"
import type { AdminEvent } from "@/lib/portal/admin/data"
import { normalizeStage } from "@/lib/portal/types"

const TODAY = "2026-12-07"
const ev = (o: Partial<AdminEvent>): AdminEvent => ({
  id: "e", client_id: "c", name: "E", start_time: null, end_time: null, venue: null, address: null, arrival_notes: null, dress_code: null,
  age_policy: null, ticket_url: null, day_of_contact: null, brand: null, sales_stage: "lead", date: null, time_note: null, location: null,
  guests: null, brief: null, addons: [], steps: Array(8).fill("todo"), contract_status: "draft", signed_at: null, signed_contract_path: null, now_note: null,
  created_at: "", updated_at: "", private: null, ...o,
})
const v = (value: number | null, archived_at: string | null = null) =>
  ({ value, value_note: null, contact: null, owner: null, status: null, next_action: null, archived_at })
const todo = (o: Partial<{ id: string; event_id: string | null; done: boolean; due: string | null; owner: "client" | "lupfr"; title: string; client_id: string }>) =>
  ({ id: "t", event_id: null, done: false, due: null, owner: "lupfr" as const, title: "T", client_id: "c", ...o })

describe("legacy stage conversion (owner mapping, same as migration 0010)", () => {
  it("maps the five old stages onto Lead / Quoting / Sent / Signed", () => {
    expect(normalizeStage("qualify", 5000)).toBe("lead")
    expect(normalizeStage("discovery", null)).toBe("lead")
    expect(normalizeStage("discovery", 0)).toBe("lead")
    expect(normalizeStage("discovery", 15000)).toBe("quoting")
    expect(normalizeStage("scoping", null)).toBe("quoting")
    expect(normalizeStage("booked", null)).toBe("signed")
    expect(normalizeStage("wrapped", 750)).toBe("signed")
  })
  it("a prospect whose contract is already sent counts as Sent; new values pass through; unknown → Lead", () => {
    expect(normalizeStage("scoping", 5000, "sent")).toBe("sent")
    expect(normalizeStage("qualify", null, "signed")).toBe("sent")
    expect(normalizeStage("booked", null, "sent")).toBe("signed")
    for (const s of ["lead", "quoting", "sent", "signed"] as const) expect(normalizeStage(s, null, "sent")).toBe(s)
    expect(normalizeStage("nonsense", 100)).toBe("lead")
  })
})

describe("board stage (stored stage; delivered and archived leave the board)", () => {
  it("the column is the stored stage", () => {
    for (const s of ["lead", "quoting", "sent", "signed"] as const) expect(boardStage(ev({ sales_stage: s }), TODAY)).toBe(s)
  })
  it("delivered = Signed with a passed date: off the board", () => {
    expect(boardStage(ev({ sales_stage: "signed", date: "2026-12-06" }), TODAY)).toBeNull()
    expect(isDelivered(ev({ sales_stage: "signed", date: TODAY }), TODAY)).toBe(false)
    expect(isDelivered(ev({ sales_stage: "signed", date: null }), TODAY)).toBe(false)
  })
  it("stale Lead / Quoting / Sent (passed date) stay on the board, flagged", () => {
    for (const s of ["lead", "quoting", "sent"] as const) {
      const e = ev({ sales_stage: s, date: "2026-11-01" })
      expect(boardStage(e, TODAY)).toBe(s)
      expect(isStale(e, TODAY)).toBe(true)
      expect(isDelivered(e, TODAY)).toBe(false)
    }
    expect(isStale(ev({ sales_stage: "quoting", date: TODAY }), TODAY)).toBe(false)
    expect(isStale(ev({ sales_stage: "signed", date: "2026-11-01" }), TODAY)).toBe(false)
  })
  it("archived (lost) deals leave the board whatever their stage", () => {
    for (const s of ["lead", "quoting", "sent", "signed"] as const) {
      expect(boardStage(ev({ sales_stage: s, private: v(100, "2026-12-01T00:00:00Z") }), TODAY)).toBeNull()
    }
  })
})

describe("short tile dates", () => {
  it("exact dates, months, seasons, TBD", () => {
    expect(shortWhen({ date: "2027-01-23" }, TODAY)).toBe("Jan 23")
    expect(shortWhen({ date: "2028-03-04" }, TODAY)).toBe("Mar ’28")
    expect(shortWhen({ date: null, time_note: "March 2027" }, TODAY)).toBe("Mar ’27")
    expect(shortWhen({ date: null, time_note: "Spring 2027" }, TODAY)).toBe("Spr ’27")
    expect(shortWhen({ date: null, time_note: "Feb + May 2027" }, TODAY)).toBe("Spr ’27")
    expect(shortWhen({ date: null, time_note: "May or Sept 2027" }, TODAY)).toBe("Spr ’27")
    expect(shortWhen({ date: null, time_note: "Sept or Oct '27" }, TODAY)).toBe("Fall ’27")
    expect(shortWhen({ date: null, time_note: "late fall" }, TODAY)).toBe("Fall")
    expect(shortWhen({ date: null, time_note: "December" }, TODAY)).toBe("Dec")
    expect(shortWhen({ date: null, time_note: "Marin, after finals" }, TODAY)).toBe("TBD")
    expect(shortWhen({ date: null, time_note: "  " }, TODAY)).toBe("TBD")
    expect(shortWhen({ date: null }, TODAY)).toBe("TBD")
  })
  it("amber within 30 days of an exact date only", () => {
    expect(isSoon("2027-01-06", TODAY)).toBe(true)
    expect(isSoon("2027-01-07", TODAY)).toBe(false)
    expect(isSoon("2026-12-01", TODAY)).toBe(false)
    expect(isSoon(null, TODAY)).toBe(false)
  })
})

describe("board columns, brands, KPIs", () => {
  const events = [
    ev({ id: "lead", sales_stage: "lead", brand: "SKI//SIDE", name: "L" }),
    ev({ id: "q-late", sales_stage: "quoting", private: v(30000), date: "2027-03-20", brand: "OUT//SIDE", name: "Q1" }),
    ev({ id: "q-soon", sales_stage: "quoting", private: v(17500), date: "2027-05-01", brand: "SEA//SIDE", name: "Q2" }),
    ev({ id: "q-nodate", sales_stage: "quoting", private: null, name: "Q3" }),
    ev({ id: "sent", sales_stage: "sent", private: v(5000), brand: "OUT//SIDE", name: "S" }),
    ev({ id: "signed", sales_stage: "signed", private: v(9500), date: "2027-02-06", brand: "SEA//SIDE", name: "B" }),
    ev({ id: "done", sales_stage: "signed", private: v(400), date: "2026-11-01", brand: "SEA//SIDE", name: "D" }),
    ev({ id: "wrapped", sales_stage: "signed", private: v(750), date: "2026-11-28", name: "W" }),
    ev({ id: "lost", sales_stage: "quoting", private: v(8000, "2026-12-01T00:00:00Z"), brand: "SEA//SIDE", name: "X" }),
    ev({ id: "lost-signed", sales_stage: "signed", private: v(2000, "2026-12-01T00:00:00Z"), name: "Y" }),
  ]
  const todos = [todo({ event_id: "q-soon", due: "2026-12-09" }), todo({ event_id: "q-soon", due: "2026-12-08", done: true })]

  it("next step = earliest open dated to-do per deal", () => {
    expect([...nextStepDue([...todos, todo({ event_id: "q-soon", due: "2026-12-12" }), todo({ due: "2026-12-01" })])]).toEqual([["q-soon", "2026-12-09"]])
  })
  it("columns sort by next step, then event date, and recalculate under a brand filter", () => {
    const cols = boardColumns(events, null, todos, TODAY)
    expect(cols.map((c) => [c.stage, c.deals.map((d) => d.id), c.total])).toEqual([
      ["lead", ["lead"], 0],
      ["quoting", ["q-soon", "q-late", "q-nodate"], 47500],
      ["sent", ["sent"], 5000],
      ["signed", ["signed"], 9500],
    ])
    const sea = boardColumns(events, "SEA//SIDE", todos, TODAY)
    expect(sea.map((c) => c.deals.length)).toEqual([0, 1, 0, 1])
    expect(boardColumns(events, "tbd", todos, TODAY)[1].deals.map((d) => d.id)).toEqual(["q-nodate"])
  })
  it("brand cards count board deals only", () => {
    expect(brandCards(events, TODAY).find((b) => b.brand === "SEA//SIDE")).toEqual({ brand: "SEA//SIDE", count: 2, total: 27000 })
    expect(brandCards(events, TODAY)).toHaveLength(5)
  })
  it("Pipeline = Quoting + Sent; Booked = Signed incl. delivered, archived left out; money from summaries", () => {
    const k = dashboardKpis(events, [{ total_paid_cents: 316000, balance_cents: 709000 }, { total_paid_cents: "50" as unknown as number, balance_cents: 0 }], TODAY)
    expect(k).toEqual({ pipeline: 52500, quoting: 47500, sent: 5000, booked: 10650, collected: 3160.5, outstanding: 7090 })
    expect(split(3160, 7090)).toEqual([30.8, 69.2])
    expect(split(0, 0)).toEqual([0, 0])
  })
  it("tile status tags", () => {
    expect(tileStatus(ev({ sales_stage: "lead" }), "lead", TODAY)).toEqual({ label: "No budget", tone: "" })
    expect(tileStatus(ev({ sales_stage: "lead", private: v(500) }), "lead", TODAY)).toEqual({ label: "Budget set", tone: "" })
    expect(tileStatus(ev({ sales_stage: "quoting" }), "quoting", TODAY)).toEqual({ label: "Quoting", tone: "" })
    expect(tileStatus(ev({ sales_stage: "sent" }), "sent", TODAY)).toEqual({ label: "Awaiting", tone: "warn" })
    expect(tileStatus(ev({ sales_stage: "sent", date: "2026-11-01" }), "sent", TODAY)).toEqual({ label: "Past date", tone: "bad" })
    expect(tileStatus(ev({ sales_stage: "signed" }), "signed", TODAY, null)).toEqual({ label: "Booked", tone: "ok" })
    const s = { total_contracted_cents: 950000, total_paid_cents: 316000, balance_cents: 634000, has_overdue: false, installment_count: 3 }
    expect(tileStatus(ev({ sales_stage: "signed" }), "signed", TODAY, s)).toEqual({ label: "Balance due", tone: "gold" })
    expect(tileStatus(ev({ sales_stage: "signed" }), "signed", TODAY, { ...s, has_overdue: true })).toEqual({ label: "Overdue", tone: "bad" })
    expect(tileStatus(ev({ sales_stage: "signed" }), "signed", TODAY, { ...s, balance_cents: 0 })).toEqual({ label: "Paid in full", tone: "ok" })
  })
  it("upcoming: next two dated events, archived left out; signed ones carry task progress", () => {
    const up = upcomingEvents(events, [todo({ event_id: "signed", done: true }), todo({ event_id: "signed" })], TODAY)
    expect(up.map((u) => [u.event.id, u.tentative, u.done, u.total])).toEqual([["signed", false, 1, 2], ["q-late", true, 0, 0]])
    const soonLost = ev({ id: "x", sales_stage: "signed", date: "2026-12-10", private: v(1, "2026-12-01T00:00:00Z") })
    expect(upcomingEvents([soonLost], [], TODAY)).toEqual([])
  })
})

describe("this week panels + nav counts", () => {
  it("due this week: open dated to-dos through today+6, overdue first", () => {
    const rows = dueThisWeek([
      todo({ id: "a", due: "2026-12-13", title: "Sun" }), todo({ id: "b", due: "2026-12-14" }), todo({ id: "c", due: "2026-12-01" }),
      todo({ id: "d", due: TODAY }), todo({ id: "e", due: "2026-12-09", done: true }), todo({ id: "f", due: null }),
    ], TODAY)
    expect(rows.map((r) => [r.todo.id, r.when, r.late])).toEqual([["c", "Overdue", true], ["d", "Today", false], ["a", "Sun", false]])
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02")
  })
  it("client payments: open installments due in 60 days plus late ones; invoice due date wins", () => {
    const i = (o: object) => ({ id: "i", label: "P", amount_cents: 100, status: "scheduled", due_date: null, invoice_due_date: null, ...o }) as never
    const rows = clientPaymentsDue([
      i({ id: "late", due_date: "2026-11-28" }), i({ id: "jan", due_date: "2027-01-15" }), i({ id: "far", due_date: "2027-03-01" }),
      i({ id: "paid", due_date: "2026-12-20", status: "paid" }), i({ id: "void", due_date: "2026-12-20", status: "void" }), i({ id: "nodate" }),
      i({ id: "inv", status: "invoiced", due_date: "2026-11-01", invoice_due_date: "2026-12-20" }),
    ], TODAY)
    expect(rows.map((r: { installment: { id: string }; late: boolean }) => [r.installment.id, r.late])).toEqual([["late", true], ["inv", false], ["jan", false]])
  })
  it("nav counts: Inbox = unread conversations", () => {
    const messages = [
      { client_id: "a", author_role: "client" as const, text: "?", created_at: "2026-12-01T00:00:00Z" },
      { client_id: "b", author_role: "client" as const, text: "hi", created_at: "2026-12-02T00:00:00Z" },
    ]
    const base = {
      events: [ev({ sales_stage: "lead" }), ev({ sales_stage: "signed", date: "2026-11-01" }), ev({ sales_stage: "signed", date: "2027-01-01" })],
      todos: [todo({}), todo({ done: true }), todo({ owner: "client" })],
      installments: [
        { status: "scheduled" as const, due_date: "2026-11-28", invoice_due_date: null },
        { status: "paid" as const, due_date: "2026-11-01", invoice_due_date: null },
      ],
      messages,
    }
    expect(navCounts(base, TODAY)).toEqual({ deals: 2, tasks: 1, payments: 1, inbox: 2 })
    expect(navCounts({ ...base, reads: new Map([["a", "2026-12-01T09:00:00Z"]]) }, TODAY).inbox).toBe(1)
  })
})

describe("calendar agenda", () => {
  it("groups dated events from this month on by month; counts undated; drops archived and earlier months", () => {
    const lost = v(1, "2026-12-01T00:00:00Z")
    const { months, undated } = calendarMonths([
      ev({ id: "nov", date: "2026-11-28", sales_stage: "signed" }), ev({ id: "dec1", date: "2026-12-01" }),
      ev({ id: "feb14", date: "2027-02-14", name: "B" }), ev({ id: "feb6", date: "2027-02-06", name: "Z" }),
      ev({ id: "w", date: "2027-01-01", private: lost }), ev({ id: "u1" }), ev({ id: "u2", private: lost }),
    ], TODAY)
    expect(months.map((m) => [m.label, m.events.map((e) => e.id)])).toEqual([["December 2026", ["dec1"]], ["February 2027", ["feb6", "feb14"]]])
    expect(undated).toBe(1)
  })
})

describe("header", () => {
  it("first name from the admin username", () => {
    expect(firstName("will@lupfr.com")).toBe("Will")
    expect(firstName("jane.doe")).toBe("Jane")
    expect(firstName("")).toBe("")
  })
  it("greeting and kicker in Pacific time", () => {
    expect(greetingParts(new Date("2026-12-07T17:00:00Z"))).toEqual({ greeting: "Good morning", kicker: "Mon Dec 7" })
    expect(greetingParts(new Date("2026-12-07T22:00:00Z")).greeting).toBe("Good afternoon")
    expect(greetingParts(new Date("2026-12-08T03:00:00Z"))).toEqual({ greeting: "Good evening", kicker: "Mon Dec 7" })
  })
})
