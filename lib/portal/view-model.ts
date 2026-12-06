/**
 * Pure helpers for the client portal pages (no I/O). Event and due dates are calendar dates
 * ("YYYY-MM-DD"), interpreted in LUPFR's timezone, so they are never shifted a day by UTC.
 */
import {
  PLANNING_STEPS, type ClientEventRow, type ClientServiceRequestRow, type ClientServiceRow,
  type ClientTodoRow, type DocumentRow, type MessageRow, type PortalBrand, type StepStatus,
} from "@/lib/portal/types"

export const PORTAL_TIMEZONE = "America/Los_Angeles"
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Today's calendar date in LUPFR's timezone. */
export function todayInPortalTz(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: PORTAL_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now)
}

function utcNoon(date: string): number {
  const [y, m, d] = date.split("-").map(Number)
  return Date.UTC(y, m - 1, d, 12)
}

/** Whole days from `today` to `date` (negative = past); null when the date is unknown. */
export function daysUntil(date: string | null, today: string): number | null {
  if (!date || !DATE_RE.test(date) || !DATE_RE.test(today)) return null
  return Math.round((utcNoon(date) - utcNoon(today)) / 86_400_000)
}

export function formatDate(date: string | null, fallback = "TBD"): string {
  if (!date || !DATE_RE.test(date)) return fallback
  return new Date(utcNoon(date)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: PORTAL_TIMEZONE })
}

export function money(amount: number | string | null | undefined): string {
  const n = Number(amount ?? 0)
  return `$${(Number.isFinite(n) ? n : 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`
}

/** Only absolute https links are rendered as clickable (no javascript:, data:, http:). */
export function safeHttpsUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value.trim())
    return url.protocol === "https:" ? url.toString() : null
  } catch {
    return null
  }
}

export function appleMapsUrl(address: string): string {
  return `https://maps.apple.com/?q=${encodeURIComponent(address)}`
}

/** The event a client lands on: the soonest upcoming, else the most recent past, else undated. */
export function primaryEvent<T extends Pick<ClientEventRow, "date" | "name">>(events: T[], today: string): T | null {
  if (!events.length) return null
  const upcoming = events.filter((e) => e.date && e.date >= today).sort((a, b) => a.date!.localeCompare(b.date!))
  if (upcoming.length) return upcoming[0]
  const undated = events.filter((e) => !e.date)
  if (undated.length) return undated[0]
  return [...events].sort((a, b) => b.date!.localeCompare(a.date!))[0]
}

/** Events in display order (dated ascending, undated last). */
export function sortEvents<T extends Pick<ClientEventRow, "date" | "name">>(events: T[]): T[] {
  return [...events].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.name.localeCompare(b.name))
}

/** Academic term of a YYYY-MM-DD date: Spring Jan–May, Summer Jun–Jul, Fall Aug–Dec. `order` sorts terms. */
export function semesterOf(date: string): { label: string; order: number } {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  const [term, idx] = month <= 5 ? ["Spring", 0] : month <= 7 ? ["Summer", 1] : ["Fall", 2]
  return { label: `${term} ${year}`, order: year * 10 + (idx as number) }
}

export type SemesterGroup<T> = { label: string; upcoming: boolean; events: T[] }

/**
 * Event switcher groups (owner, 2026-12-05): semesters that still have an event on/after `today` first (soonest
 * first), then "Date TBD", then past semesters (most recent first). Events inside a group run by date.
 */
export function semesterGroups<T extends Pick<ClientEventRow, "date" | "name">>(events: T[], today: string): SemesterGroup<T>[] {
  const byTerm = new Map<number, { label: string; events: T[] }>()
  const tbd: T[] = []
  for (const e of sortEvents(events)) {
    if (!e.date || !DATE_RE.test(e.date)) { tbd.push(e); continue }
    const s = semesterOf(e.date)
    const g = byTerm.get(s.order) ?? { label: s.label, events: [] }
    g.events.push(e)
    byTerm.set(s.order, g)
  }
  const terms = [...byTerm.entries()].map(([order, g]) => ({ order, label: g.label, events: g.events, upcoming: g.events.some((e) => e.date! >= today) }))
  const upcoming = terms.filter((t) => t.upcoming).sort((a, b) => a.order - b.order)
  const past = terms.filter((t) => !t.upcoming).sort((a, b) => b.order - a.order)
  return [
    ...upcoming.map(({ label, events }) => ({ label, upcoming: true, events })),
    ...(tbd.length ? [{ label: "Date TBD", upcoming: true, events: tbd }] : []),
    ...past.map(({ label, events }) => ({ label, upcoming: false, events })),
  ]
}

export type StepView = { name: string; status: StepStatus; index: number }

export function planningSteps(steps: StepStatus[] | null | undefined): StepView[] {
  return PLANNING_STEPS.map((name, index) => {
    const s = steps?.[index]
    return { name, index, status: s === "done" || s === "doing" ? s : "todo" }
  })
}

export function stepCounts(steps: StepStatus[] | null | undefined) {
  const v = planningSteps(steps)
  return { done: v.filter((s) => s.status === "done").length, doing: v.filter((s) => s.status === "doing").length, total: v.length }
}

export const STEP_STATUS_LABEL: Record<StepStatus, string> = { todo: "Not started", doing: "In progress", done: "Done" }

const byDue = (a: { due: string | null }, b: { due: string | null }) => (a.due ?? "9999").localeCompare(b.due ?? "9999")

export function sortTodos(todos: ClientTodoRow[]): ClientTodoRow[] {
  return [...todos].sort((a, b) => Number(a.done) - Number(b.done) || byDue(a, b))
}

export function splitTodos(todos: ClientTodoRow[]) {
  const sorted = sortTodos(todos)
  return { mine: sorted.filter((t) => t.owner === "client"), ours: sorted.filter((t) => t.owner !== "client") }
}

/** The client's next open to-do ("Your next move"). */
export function nextMove(todos: ClientTodoRow[]): ClientTodoRow | null {
  return todos.filter((t) => t.owner === "client" && !t.done).sort(byDue)[0] ?? null
}


/** `text` = plain muted status line (no pill). */
export type DocStatusView = { label: string; tone: "ok" | "g" | "text" } | null

export function documentStatus(d: Pick<DocumentRow, "category" | "status">): DocStatusView {
  if (d.category !== "agreement") return null
  if (d.status === "signed") return { label: "Signed", tone: "ok" }
  // No e-sign in the portal (owner, 2026-12-05): plain muted text, not a badge or a call to action.
  if (d.status === "awaiting_signature") return { label: "Awaiting signature — your producer will send it", tone: "text" }
  return { label: "Draft", tone: "g" }
}

/** Who wrote a message, as a client sees it. Other members' names are not readable (RLS). */
export function messageAuthor(m: Pick<MessageRow, "author_role" | "author_id">, viewerId: string): string {
  if (m.author_role === "lupfr") return "LUPFR"
  return m.author_id === viewerId ? "You" : "Your team"
}

/** Latest message from LUPFR (Overview "A note from LUPFR"). */
export function latestFromLupfr(messages: MessageRow[]): MessageRow | null {
  return [...messages].filter((m) => m.author_role === "lupfr").sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null
}

export const SERVICE_CATEGORIES = [
  ["core", "Core production"],
  ["plan", "Planning & creative"],
  ["guests", "Guests & audience"],
  ["logi", "Logistics"],
] as const

export const TIER_LABEL = { starter: "Starter", elevated: "Elevated", premium: "Premium" } as const

/** Live (not removed) requests for one event, keyed by service id. */
export function liveRequests(requests: ClientServiceRequestRow[], eventId: string): Record<string, ClientServiceRequestRow> {
  const out: Record<string, ClientServiceRequestRow> = {}
  for (const r of requests) if (r.event_id === eventId && r.status !== "removed") out[r.service_id] = r
  return out
}

export function requestLabel(r: ClientServiceRequestRow, services: ClientServiceRow[]): string {
  const name = services.find((s) => s.id === r.service_id)?.name ?? r.service_id
  return `${name} · ${TIER_LABEL[r.tier]}`
}

/** Brand accent colors (prototype `BC`); SKI//SIDE uses a two-color slash. */
export const BRAND_COLORS: Record<PortalBrand, string> = {
  "SEA//SIDE": "#6FB8C9",
  "IN//SIDE": "#E8E4DA",
  "OUT//SIDE": "#8AA878",
  "SKI//SIDE": "#5B8EE6",
  "HIGH//RISE": "#E08A4A",
}
