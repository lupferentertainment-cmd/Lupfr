import { describe, expect, it } from "vitest"
import {
  addDays, boardColumns, boardStage, calendarMonths, brandCards, clientPaymentsDue, dashboardKpis, dueThisWeek, firstName, greetingParts, isDelivered, isSoon,
  navCounts, nextStepDue, shortWhen, split, tileStatus, upcomingEvents,
} from "@/lib/portal/admin/dashboard"
import type { AdminEvent } from "@/lib/portal/admin/data"

const TODAY = "2026-12-07"
const ev = (o: Partial<AdminEvent>): AdminEvent => ({
  id: "e", client_id: "c", name: "E", start_time: null, end_time: null, venue: null, address: null, arrival_notes: null, dress_code: null,
  age_policy: null, ticket_url: null, day_of_contact: null, brand: null, sales_stage: "qualify", date: null, time_note: null, location: null,
  guests: null, brief: null, addons: [], steps: Array(8).fill("todo"), contract_status: "draft", signed_at: null, signed_contract_path: null,
  created_at: "", updated_at: "", private: null, ...o,
})
const v = (value: number | null) => ({ value, value_note: null, contact: null, owner: null, status: null, next_action: null })
const todo = (o: Partial<{ id: string; event_id: string | null; done: boolean; due: string | null; owner: "client" | "lupfr"; title: string; client_id: string }>) =>
  ({ id: "t", event_id: null, done: false, due: null, owner: "lupfr" as const, title: "T", client_id: "c", ...o })

describe("pipeline stage mapping (spec: Lead → Quoting → Sent → Signed)", () => {
  it("maps the five sales stages onto the board", () => {
    expect(boardStage(ev({ sales_stage: "qualify", private: v(5000) }), TODAY)).toBe("lead")
    expect(boardStage(ev({ sales_stage: "discovery", private: null }), TODAY)).toBe("lead")
    expect(boardStage(ev({ sales_stage: "discovery", private: v(0) }), TODAY)).toBe("lead")
    expect(boardStage(ev({ sales_stage: "discovery", private: v(15000) }), TODAY)).toBe("quoting")
    expect(boardStage(ev({ sales_stage: "scoping", private: null }), TODAY)).toBe("quoting")
    expect(boardStage(ev({ sales_stage: "scoping", contract_status: "sent" }), TODAY)).toBe("sent")
    expect(boardStage(ev({ sales_stage: "booked", date: "2027-02-06" }), TODAY)).toBe("signed")
    expect(boardStage(ev({ sales_stage: "booked", date: null }), TODAY)).toBe("signed")
  })
  it("keeps delivered and wrapped deals off the board", () => {
    expect(boardStage(ev({ sales_stage: "wrapped" }), TODAY)).toBeNull()
    expect(boardStage(ev({ sales_stage: "booked", date: "2026-12-06" }), TODAY)).toBeNull()
    expect(isDelivered(ev({ sales_stage: "booked", date: TODAY }), TODAY)).toBe(false)
    expect(isDelivered(ev({ sales_stage: "scoping", date: "2020-01-01" }), TODAY)).toBe(false)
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
    ev({ id: "lead", sales_stage: "qualify", brand: "SKI//SIDE", name: "L" }),
    ev({ id: "q-late", sales_stage: "discovery", private: v(30000), date: "2027-03-20", brand: "OUT//SIDE", name: "Q1" }),
    ev({ id: "q-soon", sales_stage: "scoping", private: v(17500), date: "2027-05-01", brand: "SEA//SIDE", name: "Q2" }),
    ev({ id: "q-nodate", sales_stage: "scoping", private: null, name: "Q3" }),
    ev({ id: "sent", sales_stage: "scoping", contract_status: "sent", private: v(5000), brand: "OUT//SIDE", name: "S" }),
    ev({ id: "signed", sales_stage: "booked", private: v(9500), date: "2027-02-06", brand: "SEA//SIDE", name: "B" }),
    ev({ id: "done", sales_stage: "booked", private: v(400), date: "2026-11-01", brand: "SEA//SIDE", name: "D" }),
    ev({ id: "wrapped", sales_stage: "wrapped", private: v(750), date: "2026-11-28", name: "W" }),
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
  it("Pipeline = Quoting + Sent; Booked includes delivered/wrapped; money from summaries", () => {
    const k = dashboardKpis(events, [{ total_paid_cents: 316000, balance_cents: 709000 }, { total_paid_cents: "50" as unknown as number, balance_cents: 0 }], TODAY)
    expect(k).toEqual({ pipeline: 52500, quoting: 47500, sent: 5000, booked: 10650, collected: 3160.5, outstanding: 7090 })
    expect(split(3160, 7090)).toEqual([30.8, 69.2])
    expect(split(0, 0)).toEqual([0, 0])
  })
  it("tile status tags", () => {
    expect(tileStatus(ev({ sales_stage: "discovery" }), "quoting")).toEqual({ label: "Discovery", tone: "" })
    expect(tileStatus(ev({}), "sent")).toEqual({ label: "Awaiting", tone: "warn" })
    expect(tileStatus(ev({ sales_stage: "booked" }), "signed", null)).toEqual({ label: "Booked", tone: "ok" })
    const s = { total_contracted_cents: 950000, total_paid_cents: 316000, balance_cents: 634000, has_overdue: false, installment_count: 3 }
    expect(tileStatus(ev({}), "signed", s)).toEqual({ label: "Balance due", tone: "gold" })
    expect(tileStatus(ev({}), "signed", { ...s, has_overdue: true })).toEqual({ label: "Overdue", tone: "bad" })
    expect(tileStatus(ev({}), "signed", { ...s, balance_cents: 0 })).toEqual({ label: "Paid in full", tone: "ok" })
  })
  it("upcoming: next two dated events; booked ones carry task progress", () => {
    const up = upcomingEvents(events, [todo({ event_id: "signed", done: true }), todo({ event_id: "signed" })], TODAY)
    expect(up.map((u) => [u.event.id, u.tentative, u.done, u.total])).toEqual([["signed", false, 1, 2], ["q-late", true, 0, 0]])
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
  it("nav counts", () => {
    const c = navCounts({
      events: [ev({ sales_stage: "qualify" }), ev({ sales_stage: "wrapped" }), ev({ sales_stage: "booked", date: "2027-01-01" })],
      todos: [todo({}), todo({ done: true }), todo({ owner: "client" })],
      installments: [{ status: "scheduled", due_date: "2026-11-28", invoice_due_date: null }, { status: "paid", due_date: "2026-11-01", invoice_due_date: null }],
      messages: [{ client_id: "a", author_role: "client", text: "?", created_at: "2026-12-01T00:00:00Z" }],
    }, TODAY)
    expect(c).toEqual({ deals: 2, tasks: 1, payments: 1, inbox: 1 })
  })
})

describe("calendar agenda", () => {
  it("groups dated events from this month on by month; counts undated; drops wrapped and earlier months", () => {
    const { months, undated } = calendarMonths([
      ev({ id: "nov", date: "2026-11-28", sales_stage: "booked" }), ev({ id: "dec1", date: "2026-12-01" }),
      ev({ id: "feb14", date: "2027-02-14", name: "B" }), ev({ id: "feb6", date: "2027-02-06", name: "Z" }),
      ev({ id: "w", date: "2027-01-01", sales_stage: "wrapped" }), ev({ id: "u1" }), ev({ id: "u2", sales_stage: "wrapped" }),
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
