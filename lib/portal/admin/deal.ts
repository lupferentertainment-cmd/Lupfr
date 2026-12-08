import type { AdminEvent } from "@/lib/portal/admin/data"
import { STAGE_LABEL, isArchived } from "@/lib/portal/admin/view-model"
import { isDelivered } from "@/lib/portal/admin/dashboard"
import { daysUntil, formatDate } from "@/lib/portal/view-model"
import { SALES_STAGES, TODO_KIND_LABEL, type PaymentSummaryRow, type SalesStage, type TodoRow } from "@/lib/portal/types"

/**
 * Deals list + deal page rules (portal v2 phase 2, owner 2026-12-08). Pure functions; pages only render.
 * Spec: docs/portal/PORTAL_DESIGN_V2.md → Deals list, Deal page.
 */

/** The deal page (portal v2 phase 2): /admin/events/<id>. */
export const dealHref = (eventId: string) => `/admin/events/${eventId}`

type Task = Pick<TodoRow, "id" | "title" | "due" | "done" | "owner"> & { kind?: TodoRow["kind"] }

// ---------------------------------------------------------------------------------------------- tasks by phase

export type TaskPhase = "t30" | "t14" | "t7" | "day" | "dated" | "nodate"
export const TASK_PHASE_LABEL: Record<TaskPhase, string> = {
  t30: "T–30 days", t14: "T–14 days", t7: "T–7 days", day: "Day of · Post", dated: "Tasks", nodate: "No date",
}
const PHASE_ORDER: TaskPhase[] = ["t30", "t14", "t7", "day", "dated", "nodate"]

/**
 * Which phase a task belongs to, from its due date vs the event date: 14+ days before → T–30, 7–13 → T–14,
 * 1–6 → T–7, the event day or after → Day of · Post. Without an event date every dated task is in one "Tasks" group.
 */
export function taskPhase(due: string | null, eventDate: string | null): TaskPhase {
  if (!due) return "nodate"
  if (!eventDate) return "dated"
  const before = daysUntil(eventDate, due) ?? 0
  if (before >= 14) return "t30"
  if (before >= 7) return "t14"
  if (before >= 1) return "t7"
  return "day"
}

/** Non-empty phase groups in order; tasks sorted by due date then title; `open` = not done. */
export function groupTasks<T extends Task>(tasks: T[], eventDate: string | null) {
  const byDue = (a: T, b: T) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.title.localeCompare(b.title)
  return PHASE_ORDER.map((phase) => {
    const list = tasks.filter((t) => taskPhase(t.due, eventDate) === phase).sort(byDue)
    return { phase, label: TASK_PHASE_LABEL[phase], tasks: list, open: list.filter((t) => !t.done).length }
  }).filter((g) => g.tasks.length > 0)
}

export type TagTone = "" | "ok" | "bad" | "warn"
/** The one tag on a task row: Done › Client task › its type › nothing. */
export function taskTag(t: Task): { label: string; tone: TagTone } | null {
  if (t.done) return { label: "Done", tone: "ok" }
  if (t.owner === "client") return { label: "Client task", tone: "" }
  if (!t.kind) return null
  return { label: TODO_KIND_LABEL[t.kind], tone: t.kind === "money_in" ? "ok" : t.kind === "money_out" ? "bad" : "" }
}

/** "Wed Jan 6" for task due dates (UTC-noon safe like formatDate). */
export function taskDue(due: string | null): string {
  if (!due) return "No date"
  const d = new Date(`${due}T12:00:00Z`)
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).replace(",", "")
}

// ---------------------------------------------------------------------------------------------- deal tracker

export const TRACK_STEPS = ["Lead", "Quote", "Signed", "Payments", "Event"] as const
export type TrackState = "done" | "cur" | "todo"
type Summary = Pick<PaymentSummaryRow, "total_contracted_cents" | "balance_cents"> | null | undefined

/**
 * Header stage tracker. Lead → Quote → Signed follow the sales stage (Sent = quote out, awaiting signature);
 * Payments is done when the schedule is paid in full; Event is done once the date has passed.
 * Exactly one step is current (the first not done), unless all are done.
 */
export function dealTracker(e: Pick<AdminEvent, "sales_stage" | "date">, summary: Summary, today: string): { step: string; state: TrackState }[] {
  const rank: Record<SalesStage, number> = { lead: 0, quoting: 1, sent: 2, signed: 3 }
  const r = rank[e.sales_stage]
  const paid = !!summary && summary.total_contracted_cents > 0 && summary.balance_cents <= 0
  const done = [r >= 1, r >= 2, r >= 3, r >= 3 && paid, r >= 3 && isDelivered(e, today)]
  const cur = done.findIndex((d) => !d)
  return TRACK_STEPS.map((step, i) => ({ step, state: done[i] ? "done" : i === cur ? "cur" : "todo" }))
}

// ---------------------------------------------------------------------------------------------- next step

export type NextStep = { title: string; due: string | null; late: boolean } | null

/** Earliest open dated task for the deal; else the first open undated one; else the deal's "Next action" note. */
export function nextStep(e: Pick<AdminEvent, "id" | "private">, tasks: (Task & { event_id: string | null })[], today: string): NextStep {
  const open = tasks.filter((t) => t.event_id === e.id && !t.done)
  const dated = open.filter((t) => t.due).sort((a, b) => a.due!.localeCompare(b.due!) || a.title.localeCompare(b.title))[0]
  if (dated) return { title: dated.title, due: dated.due, late: dated.due! < today }
  if (open[0]) return { title: open[0].title, due: null, late: false }
  const note = e.private?.next_action?.trim()
  return note ? { title: note.split("\n")[0].slice(0, 120), due: null, late: false } : null
}

/** "Overdue" / "Today" / "Dec 8" for the next-step due label. */
export function nextDueLabel(n: NonNullable<NextStep>, today: string): string {
  if (!n.due) return ""
  if (n.late) return "Overdue"
  if (n.due === today) return "Today"
  return new Date(`${n.due}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
}

// ---------------------------------------------------------------------------------------------- deals list

export type DealChip = SalesStage | "all" | "archived"
export const parseDealChip = (v: string | string[] | undefined): DealChip =>
  v === "archived" || (typeof v === "string" && (SALES_STAGES as readonly string[]).includes(v)) ? (v as DealChip) : "all"

/** Chip counts: All = every non-archived deal; each stage excludes archived; Archived = lost deals. */
export function chipCounts(events: Pick<AdminEvent, "sales_stage" | "private">[]): Record<DealChip, number> {
  const live = events.filter((e) => !isArchived(e))
  return {
    all: live.length,
    lead: live.filter((e) => e.sales_stage === "lead").length,
    quoting: live.filter((e) => e.sales_stage === "quoting").length,
    sent: live.filter((e) => e.sales_stage === "sent").length,
    signed: live.filter((e) => e.sales_stage === "signed").length,
    archived: events.length - live.length,
  }
}

/** Search: client name or event name, case-insensitive. */
export const matchesQuery = (e: Pick<AdminEvent, "name">, clientName: string, q: string) => {
  const n = q.trim().toLowerCase()
  return !n || e.name.toLowerCase().includes(n) || clientName.toLowerCase().includes(n)
}

/** List order: stage (Lead → Signed), then next-step due, then event date, then name. */
export function sortDeals<R extends { event: Pick<AdminEvent, "sales_stage" | "date" | "name">; next: NextStep }>(rows: R[]): R[] {
  const rank = (s: SalesStage) => SALES_STAGES.indexOf(s)
  return [...rows].sort((a, b) =>
    rank(a.event.sales_stage) - rank(b.event.sales_stage)
    || (a.next?.due ?? "9999").localeCompare(b.next?.due ?? "9999")
    || (a.event.date ?? "9999").localeCompare(b.event.date ?? "9999")
    || a.event.name.localeCompare(b.event.name))
}

/** Date column: "Delivered", "Feb 6, 2027", the free-text time note, or "Date TBD". */
export function dealDate(e: Pick<AdminEvent, "sales_stage" | "date" | "time_note">, today: string): string {
  if (isDelivered(e, today)) return "Delivered"
  if (e.date) return formatDate(e.date)
  return e.time_note?.trim() || "Date TBD"
}

export const stageTag = (s: SalesStage): { label: string; tone: TagTone } =>
  ({ label: STAGE_LABEL[s], tone: s === "signed" ? "ok" : s === "sent" ? "warn" : "" })

/** List summary kicker numbers: open = Quoting + Sent values; booked = Signed values (archived left out). */
export function dealsSummary(events: Pick<AdminEvent, "sales_stage" | "private">[]) {
  const live = events.filter((e) => !isArchived(e))
  const sum = (f: (e: (typeof live)[number]) => boolean) => live.filter(f).reduce((s, e) => s + (e.private?.value ?? 0), 0)
  return { count: live.length, open: sum((e) => e.sales_stage === "quoting" || e.sales_stage === "sent"), booked: sum((e) => e.sales_stage === "signed") }
}
