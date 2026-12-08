import { describe, expect, it } from "vitest"
import {
  chipCounts, dealDate, dealTracker, dealsSummary, groupTasks, matchesQuery, nextDueLabel, nextStep, parseDealChip, sortDeals,
  stageTag, taskDue, taskPhase, taskTag,
} from "@/lib/portal/admin/deal"

const TODAY = "2026-12-08"
const priv = (o: Partial<{ value: number | null; next_action: string | null; archived_at: string | null }> = {}) =>
  ({ value: null, next_action: null, archived_at: null, ...o }) as never
const ev = (o: Record<string, unknown> = {}) =>
  ({ id: "e1", name: "Yacht", sales_stage: "lead", date: null, time_note: null, private: null, ...o }) as never
const task = (o: Record<string, unknown> = {}) =>
  ({ id: "t", title: "Task", due: null, done: false, owner: "lupfr", kind: null, event_id: "e1", ...o }) as never

describe("taskPhase", () => {
  const EVENT = "2027-02-06"
  it("buckets by days before the event", () => {
    expect(taskPhase("2027-01-06", EVENT)).toBe("t30")
    expect(taskPhase("2027-01-23", EVENT)).toBe("t30") // 14 days before
    expect(taskPhase("2027-01-24", EVENT)).toBe("t14") // 13
    expect(taskPhase("2027-01-30", EVENT)).toBe("t14") // 7
    expect(taskPhase("2027-01-31", EVENT)).toBe("t7") // 6
    expect(taskPhase("2027-02-05", EVENT)).toBe("t7") // 1
    expect(taskPhase("2027-02-06", EVENT)).toBe("day")
    expect(taskPhase("2027-02-11", EVENT)).toBe("day")
  })
  it("handles missing dates", () => {
    expect(taskPhase(null, EVENT)).toBe("nodate")
    expect(taskPhase("2027-01-06", null)).toBe("dated")
  })
})

describe("groupTasks", () => {
  it("keeps phase order, drops empty groups, counts open, sorts by due", () => {
    const g = groupTasks([
      task({ id: "a", due: "2027-02-06", title: "Run" }),
      task({ id: "b", due: "2027-01-10", title: "Zeta", done: true }),
      task({ id: "c", due: "2027-01-06", title: "Alpha" }),
      task({ id: "d", due: null, title: "Someday" }),
    ], "2027-02-06")
    expect(g.map((x) => x.phase)).toEqual(["t30", "day", "nodate"])
    expect(g[0].tasks.map((t: { id: string }) => t.id)).toEqual(["c", "b"])
    expect(g[0].open).toBe(1)
    expect(g[0].label).toBe("T–30 days")
  })
})

describe("taskTag", () => {
  it("Done beats everything, then Client task, then the type", () => {
    expect(taskTag(task({ done: true, kind: "money_out" }))).toEqual({ label: "Done", tone: "ok" })
    expect(taskTag(task({ owner: "client", kind: "money_in" }))).toEqual({ label: "Client task", tone: "" })
    expect(taskTag(task({ kind: "money_in" }))).toEqual({ label: "Money in", tone: "ok" })
    expect(taskTag(task({ kind: "money_out" }))).toEqual({ label: "Money out", tone: "bad" })
    expect(taskTag(task({ kind: "auto_email" }))?.label).toBe("Auto email")
    expect(taskTag(task())).toBeNull()
  })
  it("formats due dates", () => {
    expect(taskDue("2027-01-06")).toBe("Wed Jan 6")
    expect(taskDue(null)).toBe("No date")
  })
})

describe("dealTracker", () => {
  const states = (e: never, s?: Parameters<typeof dealTracker>[1]) => dealTracker(e, s, TODAY).map((x) => x.state).join(",")
  it("follows the stage", () => {
    expect(states(ev())).toBe("cur,todo,todo,todo,todo")
    expect(states(ev({ sales_stage: "quoting" }))).toBe("done,cur,todo,todo,todo")
    expect(states(ev({ sales_stage: "sent" }))).toBe("done,done,cur,todo,todo")
    expect(states(ev({ sales_stage: "signed", date: "2027-02-06" }))).toBe("done,done,done,cur,todo")
  })
  it("Payments done when paid in full; Event done once delivered", () => {
    const paid = { total_contracted_cents: 950000, balance_cents: 0 }
    expect(states(ev({ sales_stage: "signed", date: "2027-02-06" }), paid)).toBe("done,done,done,done,cur")
    expect(states(ev({ sales_stage: "signed", date: "2026-11-01" }), paid)).toBe("done,done,done,done,done")
    expect(states(ev({ sales_stage: "signed", date: "2026-11-01" }), { total_contracted_cents: 0, balance_cents: 0 })).toBe("done,done,done,cur,done")
  })
})

describe("nextStep", () => {
  it("earliest open dated task, flags overdue", () => {
    const n = nextStep(ev(), [
      task({ id: "a", due: "2026-12-20", title: "Later" }),
      task({ id: "b", due: "2026-12-01", title: "Late" }),
      task({ id: "c", due: "2026-11-01", title: "Done", done: true }),
      task({ id: "d", due: "2026-11-01", title: "Other deal", event_id: "e2" }),
    ], TODAY)
    expect(n).toEqual({ title: "Late", due: "2026-12-01", late: true })
    expect(nextDueLabel(n!, TODAY)).toBe("Overdue")
  })
  it("falls back to an undated task, then the Next action note", () => {
    expect(nextStep(ev(), [task({ title: "Call" })], TODAY)).toEqual({ title: "Call", due: null, late: false })
    expect(nextStep(ev({ private: priv({ next_action: "Send quote\nmore" }) }), [], TODAY)?.title).toBe("Send quote")
    expect(nextStep(ev(), [], TODAY)).toBeNull()
  })
  it("labels today and future dates", () => {
    expect(nextDueLabel({ title: "x", due: TODAY, late: false }, TODAY)).toBe("Today")
    expect(nextDueLabel({ title: "x", due: "2026-12-14", late: false }, TODAY)).toBe("Dec 14")
  })
})

describe("deals list", () => {
  const events = [
    ev({ id: "1", sales_stage: "lead", private: priv({ value: 1000 }) }),
    ev({ id: "2", sales_stage: "quoting", private: priv({ value: 30000 }) }),
    ev({ id: "3", sales_stage: "sent", private: priv({ value: 17500 }) }),
    ev({ id: "4", sales_stage: "signed", private: priv({ value: 9500 }) }),
    ev({ id: "5", sales_stage: "quoting", private: priv({ value: 5000, archived_at: "2026-12-01T00:00:00Z" }) }),
  ]
  it("counts chips with archived separate", () => {
    expect(chipCounts(events)).toEqual({ all: 4, lead: 1, quoting: 1, sent: 1, signed: 1, archived: 1 })
  })
  it("summarises open and booked without archived", () => {
    expect(dealsSummary(events)).toEqual({ count: 4, open: 47500, booked: 9500 })
  })
  it("parses chips", () => {
    expect(parseDealChip("sent")).toBe("sent")
    expect(parseDealChip("archived")).toBe("archived")
    expect(parseDealChip("booked")).toBe("all")
    expect(parseDealChip(undefined)).toBe("all")
  })
  it("searches client or event", () => {
    expect(matchesQuery(ev({ name: "Valentine's Yacht" }), "Phi Kappa Psi", "yacht")).toBe(true)
    expect(matchesQuery(ev({ name: "Yacht" }), "Phi Kappa Psi", "kappa")).toBe(true)
    expect(matchesQuery(ev({ name: "Yacht" }), "Phi Kappa Psi", "ski")).toBe(false)
    expect(matchesQuery(ev(), "x", "  ")).toBe(true)
  })
  it("sorts by stage, next-step due, date, name", () => {
    const rows = [
      { event: ev({ name: "B", sales_stage: "quoting" }), next: null },
      { event: ev({ name: "A", sales_stage: "quoting" }), next: { title: "x", due: "2026-12-10", late: false } },
      { event: ev({ name: "C", sales_stage: "lead", date: "2027-03-01" }), next: null },
    ]
    expect(sortDeals(rows).map((r) => (r.event as { name: string }).name)).toEqual(["C", "A", "B"])
  })
  it("stage tags and missing values", () => {
    expect([stageTag("lead"), stageTag("quoting"), stageTag("sent"), stageTag("signed")].map((t) => `${t.label}:${t.tone}`))
      .toEqual(["Lead:", "Quoting:", "Sent:warn", "Signed:ok"])
    expect(dealsSummary([ev({ sales_stage: "signed" }), ev({ sales_stage: "sent" })])).toEqual({ count: 2, open: 0, booked: 0 })
    expect(sortDeals([
      { event: ev({ name: "B", date: "2027-01-01" }), next: null },
      { event: ev({ name: "A", date: "2027-01-01" }), next: null },
      { event: ev({ name: "C" }), next: null },
    ]).map((r) => (r.event as { name: string }).name)).toEqual(["A", "B", "C"])
    expect(groupTasks([task({ id: "x", due: "2027-01-01", title: "B" }), task({ id: "y", due: "2027-01-01", title: "A" }), task({ id: "z", title: "N" })], null)
      .map((g) => `${g.phase}:${g.tasks.map((t: { title: string }) => t.title).join("")}`)).toEqual(["dated:AB", "nodate:N"])
  })
  it("date column", () => {
    expect(dealDate(ev({ sales_stage: "signed", date: "2026-11-01" }), TODAY)).toBe("Delivered")
    expect(dealDate(ev({ date: "2027-02-06" }), TODAY)).toBe("Feb 6, 2027")
    expect(dealDate(ev({ time_note: "Spring 2027" }), TODAY)).toBe("Spring 2027")
    expect(dealDate(ev(), TODAY)).toBe("Date TBD")
  })
})
