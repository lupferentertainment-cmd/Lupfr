import type { AdminEvent } from "@/lib/portal/admin/data"
import { daysUntil } from "@/lib/portal/view-model"
import {
  PORTAL_BRANDS, SALES_STAGES, type ClientPhase, type ClientRow, type MessageRow, type PortalBrand, type SalesStage, type TodoRow,
} from "@/lib/portal/types"

/** Admin-only labels. Never render these on /client (clients see a phase, not a stage). */
export const STAGE_LABEL: Record<SalesStage, string> = { lead: "Lead", quoting: "Quoting", sent: "Sent", signed: "Signed" }
export const PROSPECT_STAGES: readonly SalesStage[] = ["lead", "quoting", "sent"]
export const isProspect = (stage: SalesStage) => PROSPECT_STAGES.includes(stage)
export const isArchived = (e: Pick<AdminEvent, "private">) => Boolean(e.private?.archived_at)

export type BrandFilter = PortalBrand | "tbd" | null

export function parseBrandFilter(value: string | string[] | undefined): BrandFilter {
  if (value === "tbd") return "tbd"
  return typeof value === "string" && (PORTAL_BRANDS as readonly string[]).includes(value) ? (value as PortalBrand) : null
}

/** Deals list stage chip: one of the four stages, or "archived" (lost deals). */
export type StageFilter = SalesStage | "archived" | null
export function parseStageFilter(value: string | string[] | undefined): StageFilter {
  if (value === "archived") return "archived"
  return typeof value === "string" && (SALES_STAGES as readonly string[]).includes(value) ? (value as SalesStage) : null
}

export const matchesBrand = (e: Pick<AdminEvent, "brand">, f: BrandFilter) => !f || (f === "tbd" ? !e.brand : e.brand === f)

export const byDate = (a: { date: string | null }, b: { date: string | null }) => (a.date ?? "9999").localeCompare(b.date ?? "9999")

type Msg = Pick<MessageRow, "client_id" | "author_role" | "text" | "created_at">

/**
 * Conversations (only clients with at least one message), newest first. `unread`: a client message newer than the
 * admin's last visit (`reads`: client_id → last_read_at; no row = never opened).
 */
export function inboxThreads(messages: Msg[], reads: Map<string, string> = new Map()) {
  const last = new Map<string, Msg>()
  const lastFromClient = new Map<string, string>()
  const count = new Map<string, number>()
  for (const m of messages) {
    count.set(m.client_id, (count.get(m.client_id) ?? 0) + 1)
    const prev = last.get(m.client_id)
    if (!prev || prev.created_at <= m.created_at) last.set(m.client_id, m)
    if (m.author_role === "client" && (lastFromClient.get(m.client_id) ?? "") < m.created_at) lastFromClient.set(m.client_id, m.created_at)
  }
  return [...last.entries()]
    .map(([clientId, m]) => {
      const fromClient = lastFromClient.get(clientId)
      const readAt = reads.get(clientId)
      return {
        clientId, last: m, count: count.get(clientId) ?? 0,
        replyNeeded: m.author_role === "client",
        unread: fromClient !== undefined && (!readAt || Date.parse(fromClient) > Date.parse(readAt)),
      }
    })
    .sort((a, b) => b.last.created_at.localeCompare(a.last.created_at))
}
export type InboxThread = ReturnType<typeof inboxThreads>[number]

export type InboxFilter = "all" | "unread"
export const parseInboxFilter = (v: string | string[] | undefined): InboxFilter => (v === "unread" ? "unread" : "all")

/**
 * Inbox search + filter. `q` matches the client name or any message in the thread (case-insensitive);
 * `f = unread` keeps unread threads only.
 */
export function filterThreads(threads: InboxThread[], messages: Msg[], nameOf: (id: string) => string, q: string, f: InboxFilter) {
  const needle = q.trim().toLowerCase()
  return threads.filter((t) => {
    if (f === "unread" && !t.unread) return false
    if (!needle) return true
    if (nameOf(t.clientId).toLowerCase().includes(needle)) return true
    return messages.some((m) => m.client_id === t.clientId && m.text.toLowerCase().includes(needle))
  })
}

/** Inbox time column: "2:14 PM" for today (Pacific), "Dec 3" this year, "Dec 3, 2025" before. */
export function inboxTime(iso: string, now: Date = new Date()): string {
  const tz = "America/Los_Angeles"
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d)
  const d = new Date(iso)
  if (day(d) === day(now)) return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(d)
  const sameYear = day(d).slice(0, 4) === day(now).slice(0, 4)
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(d)
}

export type TodoFilter = "open" | "all" | "complete"
export function parseTodoFilter(v: string | string[] | undefined): TodoFilter {
  return v === "all" || v === "complete" ? v : "open"
}
export const todoMatches = (t: Pick<TodoRow, "done">, f: TodoFilter) => f === "all" || (f === "open" ? !t.done : t.done)

/**
 * What the client sees for this event — mirrors the CASE in `client_events.phase` (migrations 0009/0010).
 * Display-only preview for the admin; Postgres is the source of truth for clients.
 */
export function clientPhasePreview(stage: SalesStage, date: string | null, today: string): ClientPhase {
  const days = daysUntil(date, today)
  if (days !== null && days < 0) return "Wrapped"
  if (days !== null && days <= 7) return "Event week"
  if (stage === "signed") return "Confirmed"
  return "Planning"
}

export const clientName = (clients: Pick<ClientRow, "id" | "name">[], id: string) => clients.find((c) => c.id === id)?.name ?? "Unknown client"
