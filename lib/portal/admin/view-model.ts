import type { AdminEvent } from "@/lib/portal/admin/data"
import { daysUntil } from "@/lib/portal/view-model"
import {
  PORTAL_BRANDS, SALES_STAGES, type ClientPhase, type ClientRow, type MessageRow, type PortalBrand, type SalesStage, type TodoRow,
} from "@/lib/portal/types"

/** Admin-only labels. Never render these on /client (clients see a phase, not a stage). */
export const STAGE_LABEL: Record<SalesStage, string> = {
  qualify: "Qualifying", discovery: "Discovery", scoping: "Scoping", booked: "Booked", wrapped: "Wrapped",
}
export const PROSPECT_STAGES: readonly SalesStage[] = ["qualify", "discovery", "scoping"]
export const isProspect = (stage: SalesStage) => PROSPECT_STAGES.includes(stage)

export type BrandFilter = PortalBrand | "tbd" | null

export function parseBrandFilter(value: string | string[] | undefined): BrandFilter {
  if (value === "tbd") return "tbd"
  return typeof value === "string" && (PORTAL_BRANDS as readonly string[]).includes(value) ? (value as PortalBrand) : null
}

export function parseStageFilter(value: string | string[] | undefined): SalesStage | null {
  return typeof value === "string" && (SALES_STAGES as readonly string[]).includes(value) ? (value as SalesStage) : null
}

export const matchesBrand = (e: Pick<AdminEvent, "brand">, f: BrandFilter) => !f || (f === "tbd" ? !e.brand : e.brand === f)

export const byDate = (a: { date: string | null }, b: { date: string | null }) => (a.date ?? "9999").localeCompare(b.date ?? "9999")

export function inboxThreads(messages: Pick<MessageRow, "client_id" | "author_role" | "text" | "created_at">[]) {
  const last = new Map<string, (typeof messages)[number]>()
  const count = new Map<string, number>()
  for (const m of messages) {
    count.set(m.client_id, (count.get(m.client_id) ?? 0) + 1)
    const prev = last.get(m.client_id)
    if (!prev || prev.created_at <= m.created_at) last.set(m.client_id, m)
  }
  return [...last.entries()]
    .map(([clientId, m]) => ({ clientId, last: m, count: count.get(clientId) ?? 0, replyNeeded: m.author_role === "client" }))
    .sort((a, b) => b.last.created_at.localeCompare(a.last.created_at))
}

export type TodoFilter = "open" | "all" | "complete"
export function parseTodoFilter(v: string | string[] | undefined): TodoFilter {
  return v === "all" || v === "complete" ? v : "open"
}
export const todoMatches = (t: Pick<TodoRow, "done">, f: TodoFilter) => f === "all" || (f === "open" ? !t.done : t.done)

/**
 * What the client sees for this event — mirrors the CASE in migration 0004 (`client_events.phase`).
 * Display-only preview for the admin; Postgres is the source of truth for clients.
 */
export function clientPhasePreview(stage: SalesStage, date: string | null, today: string): ClientPhase {
  const days = daysUntil(date, today)
  if (stage === "wrapped" || (days !== null && days < 0)) return "Wrapped"
  if (days !== null && days <= 7) return "Event week"
  if (stage === "booked") return "Confirmed"
  return "Planning"
}

export const clientName = (clients: Pick<ClientRow, "id" | "name">[], id: string) => clients.find((c) => c.id === id)?.name ?? "Unknown client"
