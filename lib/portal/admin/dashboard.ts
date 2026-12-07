import type { AdminEvent, AdminInstallment } from "@/lib/portal/admin/data"
import { dealBadge, effectiveDueDate, installmentDisplayStatus, shortDate } from "@/lib/portal/admin/payments"
import { STAGE_LABEL, inboxThreads, matchesBrand, type BrandFilter } from "@/lib/portal/admin/view-model"
import { PORTAL_TIMEZONE, daysUntil } from "@/lib/portal/view-model"
import { PORTAL_BRANDS, type MessageRow, type PaymentSummaryRow, type TodoRow } from "@/lib/portal/types"

/**
 * Admin dashboard v2 (docs/portal/PORTAL_DESIGN_V2.md → Admin → Dashboard). Pure; unit-tested in
 * tests/unit/portal-dashboard.test.ts. Dates are ISO `YYYY-MM-DD` in the portal timezone (Pacific).
 */

export const BOARD_STAGES = ["lead", "quoting", "sent", "signed"] as const
export type BoardStage = (typeof BOARD_STAGES)[number]
export const BOARD_LABEL: Record<BoardStage, string> = { lead: "Lead", quoting: "Quoting", sent: "Sent", signed: "Signed" }

export type Tone = "" | "ok" | "warn" | "bad" | "gold"

type Deal = Pick<AdminEvent, "id" | "sales_stage" | "date" | "private">
const value = (e: Pick<AdminEvent, "private">) => e.private?.value ?? 0
const archived = (e: Pick<AdminEvent, "private">) => Boolean(e.private?.archived_at)

/** Delivered: Signed and the event date has passed. Off the board; still counted in Booked and Payments. */
export const isDelivered = (e: Pick<AdminEvent, "sales_stage" | "date">, today: string) =>
  e.sales_stage === "signed" && e.date !== null && e.date < today

/** Stale: a Lead / Quoting / Sent deal whose event date has passed. Stays on the board, date shown in red. */
export const isStale = (e: Pick<AdminEvent, "sales_stage" | "date">, today: string) =>
  e.sales_stage !== "signed" && e.date !== null && e.date < today

/**
 * The board column is the stored stage (Lead / Quoting / Sent / Signed; legacy rows are normalized on load).
 * Null = off the board: delivered, or archived as lost (not a stage; the deal stays in the Deals list).
 */
export function boardStage(e: Pick<Deal, "sales_stage" | "date" | "private">, today: string): BoardStage | null {
  if (archived(e) || isDelivered(e, today)) return null
  return e.sales_stage
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const MONTH_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?/gi
const SEASONS: Record<string, string> = { spring: "Spr", summer: "Sum", fall: "Fall", autumn: "Fall", winter: "Win" }
/** Academic seasons: spring semester Jan–May, summer Jun–Aug, fall Sep–Nov, winter Dec. */
const seasonOfMonth = (m: number) => (m <= 4 ? "Spr" : m <= 7 ? "Sum" : m <= 10 ? "Fall" : "Win")

/**
 * Shortest date form for tiles: exact date "Feb 6" (via shortDate), one month "Mar ’27", a season or several
 * dates "Spr ’27", nothing usable "TBD". Without an exact date, reads the free-text `time_note`.
 */
export function shortWhen(e: { date: string | null; time_note?: string | null }, today: string): string {
  if (e.date) return shortDate(e.date, today)
  const note = (e.time_note ?? "").trim()
  if (!note) return "TBD"
  const year = note.match(/\b20(\d\d)\b/)?.[1] ?? note.match(/['’](\d\d)\b/)?.[1]
  const yy = year ? ` ’${year}` : ""
  const season = note.match(/\b(spring|summer|fall|autumn|winter)\b/i)?.[1]
  if (season) return `${SEASONS[season.toLowerCase()]}${yy}`
  const months = [...note.matchAll(MONTH_RE)].map((m) => MONTHS.findIndex((x) => m[1].toLowerCase().startsWith(x.toLowerCase())))
  if (months.length === 1) return `${MONTHS[months[0]]}${yy}`
  if (months.length > 1) return `${seasonOfMonth(months[0])}${yy}`
  return "TBD"
}

/** Exact event date within the next 30 days (amber on the tile). */
export function isSoon(date: string | null, today: string): boolean {
  const d = daysUntil(date, today)
  return d !== null && d >= 0 && d <= 30
}

/** event id → earliest due date among its open, dated to-dos (the deal's next step). */
export function nextStepDue(todos: Pick<TodoRow, "event_id" | "done" | "due">[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const t of todos) {
    if (t.done || !t.due || !t.event_id) continue
    const prev = out.get(t.event_id)
    if (!prev || t.due < prev) out.set(t.event_id, t.due)
  }
  return out
}

type Summary = Pick<PaymentSummaryRow, "total_contracted_cents" | "balance_cents" | "has_overdue" | "installment_count" | "total_paid_cents">

/** The one status tag on a tile. Stale prospects say "Past date"; Signed deals show their payment state. */
export function tileStatus(e: Pick<AdminEvent, "sales_stage" | "date" | "private">, stage: BoardStage, today: string, summary?: Summary | null): { label: string; tone: Tone } {
  if (stage !== "signed" && isStale(e, today)) return { label: "Past date", tone: "bad" }
  if (stage === "sent") return { label: "Awaiting", tone: "warn" }
  if (stage === "signed") {
    const b = dealBadge(summary)
    if (!b) return { label: "Booked", tone: "ok" }
    return { label: b.label, tone: b.kind === "overdue" ? "bad" : b.kind === "paid" ? "ok" : "gold" }
  }
  if (stage === "lead") return { label: value(e) > 0 ? "Budget set" : "No budget", tone: "" }
  return { label: STAGE_LABEL[stage], tone: "" }
}

export type BoardColumn<E> = { stage: BoardStage; label: string; deals: E[]; total: number }

/** Four columns, brand-filtered, each sorted by next-step due date, then event date, then name. */
export function boardColumns<E extends Deal & Pick<AdminEvent, "brand" | "name">>(
  events: E[], filter: BrandFilter, todos: Pick<TodoRow, "event_id" | "done" | "due">[], today: string,
): BoardColumn<E>[] {
  const next = nextStepDue(todos)
  const key = (e: E) => [next.get(e.id) ?? "9999", e.date ?? "9999", e.name] as const
  const cmp = (a: E, b: E) => {
    const ka = key(a)
    const kb = key(b)
    return ka[0].localeCompare(kb[0]) || ka[1].localeCompare(kb[1]) || ka[2].localeCompare(kb[2])
  }
  return BOARD_STAGES.map((stage) => {
    const deals = events.filter((e) => boardStage(e, today) === stage && matchesBrand(e, filter)).sort(cmp)
    return { stage, label: BOARD_LABEL[stage], deals, total: deals.reduce((s, e) => s + value(e), 0) }
  })
}

/** Brand cards: deals on the board per brand (independent of the active filter). */
export function brandCards(events: (Deal & Pick<AdminEvent, "brand">)[], today: string) {
  const live = events.filter((e) => boardStage(e, today) !== null)
  return PORTAL_BRANDS.map((brand) => {
    const list = live.filter((e) => e.brand === brand)
    return { brand, count: list.length, total: list.reduce((s, e) => s + value(e), 0) }
  })
}

/**
 * Top row. Pipeline = Quoting + Sent values on the board. Booked = value of Signed deals, delivered ones included,
 * archived ones left out. Collected / outstanding come from event_payment_summary (cents → dollars).
 */
export function dashboardKpis(events: Deal[], summaries: Iterable<Pick<PaymentSummaryRow, "total_paid_cents" | "balance_cents">>, today: string) {
  let quoting = 0
  let sent = 0
  for (const e of events) {
    const s = boardStage(e, today)
    if (s === "quoting") quoting += value(e)
    if (s === "sent") sent += value(e)
  }
  let paid = 0
  let balance = 0
  for (const s of summaries) {
    paid += Number(s.total_paid_cents)
    balance += Number(s.balance_cents)
  }
  const booked = events.filter((e) => e.sales_stage === "signed" && !archived(e)).reduce((s, e) => s + value(e), 0)
  return { pipeline: quoting + sent, quoting, sent, booked, collected: paid / 100, outstanding: balance / 100 }
}

/** Bar split as two percentages that add to 100 (0/0 when both are zero). */
export function split(a: number, b: number): [number, number] {
  const t = a + b
  if (t <= 0) return [0, 0]
  const pa = Math.round((a / t) * 1000) / 10
  return [pa, Math.round((100 - pa) * 10) / 10]
}

/** Next dated events (today or later, not archived). Signed ones carry to-do progress; the rest are Tentative. */
export function upcomingEvents<E extends Pick<AdminEvent, "id" | "date" | "name" | "sales_stage" | "private">>(
  events: E[], todos: Pick<TodoRow, "event_id" | "done">[], today: string, n = 2,
) {
  return events
    .filter((e) => e.date !== null && e.date >= today && !archived(e))
    .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || a.name.localeCompare(b.name))
    .slice(0, n)
    .map((event) => {
      const mine = todos.filter((t) => t.event_id === event.id)
      return { event, tentative: event.sales_stage !== "signed", done: mine.filter((t) => t.done).length, total: mine.length }
    })
}

/** UTC calendar math on ISO dates. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const weekday = (date: string) => WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]

/** Open, dated to-dos (any owner, any deal) due within the next 7 days, overdue included. */
export function dueThisWeek<T extends Pick<TodoRow, "done" | "due" | "title">>(todos: T[], today: string) {
  const end = addDays(today, 6)
  return todos
    .filter((t) => !t.done && t.due !== null && t.due <= end)
    .sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "") || a.title.localeCompare(b.title))
    .map((todo) => {
      const due = todo.due as string
      const late = due < today
      return { todo, late, when: late ? "Overdue" : due === today ? "Today" : weekday(due) }
    })
}

/** Client payments (money in) due in the next 60 days, plus anything late. Void/paid rows are left out. */
export function clientPaymentsDue<I extends Pick<AdminInstallment, "status" | "due_date" | "invoice_due_date" | "label" | "amount_cents">>(
  installments: I[], today: string, days = 60,
) {
  const end = addDays(today, days)
  return installments
    .filter((i) => i.status === "scheduled" || i.status === "invoiced")
    .map((i) => ({ installment: i, due: effectiveDueDate(i), late: installmentDisplayStatus(i, today) === "overdue" }))
    .filter((r): r is typeof r & { due: string } => r.due !== null && r.due <= end)
    .sort((a, b) => a.due.localeCompare(b.due))
}

/** Count badges for the top navigation. */
export function navCounts(
  data: {
    events: Deal[]
    todos: Pick<TodoRow, "done" | "owner">[]
    installments: Pick<AdminInstallment, "status" | "due_date" | "invoice_due_date">[]
    messages: Pick<MessageRow, "client_id" | "author_role" | "text" | "created_at">[]
    reads?: Map<string, string>
  },
  today: string,
) {
  return {
    deals: data.events.filter((e) => boardStage(e, today) !== null).length,
    tasks: data.todos.filter((t) => !t.done && t.owner === "lupfr").length,
    payments: data.installments.filter((i) => installmentDisplayStatus(i, today) === "overdue").length,
    inbox: inboxThreads(data.messages, data.reads).filter((t) => t.unread).length,
  }
}
export type NavCounts = ReturnType<typeof navCounts>

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/**
 * Calendar agenda (minimal, phase 1): dated events from the start of this month on, grouped by month, archived
 * deals left out. `undated` counts deals without an exact date.
 */
export function calendarMonths<E extends Pick<AdminEvent, "date" | "name" | "sales_stage" | "private">>(events: E[], today: string) {
  const from = `${today.slice(0, 7)}-01`
  const live = events.filter((e) => !archived(e))
  const dated = live.filter((e): e is E & { date: string } => e.date !== null && e.date >= from)
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
  const months: { key: string; label: string; events: (E & { date: string })[] }[] = []
  for (const e of dated) {
    const key = e.date.slice(0, 7)
    let m = months.find((x) => x.key === key)
    if (!m) {
      m = { key, label: `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`, events: [] }
      months.push(m)
    }
    m.events.push(e)
  }
  return { months, undated: live.filter((e) => e.date === null).length }
}

/** "will@lupfr.com" → "Will"; "jane.doe" → "Jane". Blank → "". */
export function firstName(username: string): string {
  const word = username.split("@")[0].split(/[._\-\s]+/)[0] ?? ""
  return word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : ""
}

/** Greeting and date kicker ("Mon Dec 7") in the portal timezone. */
export function greetingParts(now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: PORTAL_TIMEZONE, weekday: "short", month: "short", day: "numeric", hour: "numeric", hourCycle: "h23",
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ""
  const hour = Number(get("hour"))
  return {
    greeting: hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening",
    kicker: `${get("weekday")} ${get("month")} ${get("day")}`,
  }
}
