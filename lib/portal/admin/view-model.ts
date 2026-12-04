import type { AdminEvent } from "@/lib/portal/admin/data"
import { daysUntil, isOverdue } from "@/lib/portal/view-model"
import {
  PORTAL_BRANDS, SALES_STAGES, type ClientPhase, type ClientRow, type MessageRow, type PaymentRow, type PortalBrand, type SalesStage,
  type TodoRow,
} from "@/lib/portal/types"

/** Admin-only labels. Never render these on /client (clients see a phase, not a stage). */
export const STAGE_LABEL: Record<SalesStage, string> = {
  qualify: "Qualifying", discovery: "Discovery", scoping: "Scoping", booked: "Booked", wrapped: "Wrapped",
}
export const PROSPECT_STAGES: readonly SalesStage[] = ["qualify", "discovery", "scoping"]
export const isProspect = (stage: SalesStage) => PROSPECT_STAGES.includes(stage)

export const BRAND_TAGLINE: Record<PortalBrand, string> = {
  "SEA//SIDE": "Offshore music experiences",
  "IN//SIDE": "The night, reimagined",
  "OUT//SIDE": "An open air series",
  "SKI//SIDE": "Après ski, amplified",
  "HIGH//RISE": "Private events & launches",
}

export type BrandFilter = PortalBrand | "tbd" | null

export function parseBrandFilter(value: string | string[] | undefined): BrandFilter {
  if (value === "tbd") return "tbd"
  return typeof value === "string" && (PORTAL_BRANDS as readonly string[]).includes(value) ? (value as PortalBrand) : null
}

export function parseStageFilter(value: string | string[] | undefined): SalesStage | null {
  return typeof value === "string" && (SALES_STAGES as readonly string[]).includes(value) ? (value as SalesStage) : null
}

export const matchesBrand = (e: Pick<AdminEvent, "brand">, f: BrandFilter) => !f || (f === "tbd" ? !e.brand : e.brand === f)
const value = (e: AdminEvent) => e.private?.value ?? 0

export const byDate = (a: { date: string | null }, b: { date: string | null }) => (a.date ?? "9999").localeCompare(b.date ?? "9999")

/** Booked revenue and prospective budgets stay separate; blank budgets stay blank (counted, not zeroed into averages). */
export function pipelineStats(events: AdminEvent[], payments: Pick<PaymentRow, "amount" | "paid">[]) {
  const prospects = events.filter((e) => isProspect(e.sales_stage))
  const booked = events.filter((e) => !isProspect(e.sales_stage))
  return {
    active: events.filter((e) => e.sales_stage !== "wrapped").length,
    prospective: prospects.reduce((s, e) => s + value(e), 0),
    prospectCount: prospects.length,
    noBudget: prospects.filter((e) => e.private?.value == null).length,
    booked: booked.reduce((s, e) => s + value(e), 0),
    bookedCount: booked.length,
    collected: payments.filter((p) => p.paid).reduce((s, p) => s + Number(p.amount), 0),
    outstanding: payments.filter((p) => !p.paid).reduce((s, p) => s + Number(p.amount), 0),
  }
}

export function brandTiles(events: AdminEvent[]) {
  const active = events.filter((e) => e.sales_stage !== "wrapped")
  return PORTAL_BRANDS.map((brand) => {
    const list = active.filter((e) => e.brand === brand)
    return { brand, count: list.length, total: list.reduce((s, e) => s + value(e), 0) }
  })
}

export function pipelineColumns(events: AdminEvent[], filter: BrandFilter) {
  return SALES_STAGES.map((stage) => {
    const list = events.filter((e) => e.sales_stage === stage && matchesBrand(e, filter)).sort(byDate)
    return { stage, label: STAGE_LABEL[stage], events: list, total: list.reduce((s, e) => s + value(e), 0) }
  })
}

export type AttentionItem = { kind: "To-do" | "Payment" | "Reply"; text: string; date: string | null; clientId: string }

/** Open LUPFR to-dos, unpaid installments, and threads whose last message is from the client. */
export function needsAttention(
  todos: Pick<TodoRow, "owner" | "done" | "title" | "due" | "client_id">[],
  payments: Pick<PaymentRow, "paid" | "label" | "amount" | "due" | "client_id">[],
  messages: Pick<MessageRow, "client_id" | "author_role" | "text" | "created_at">[],
): AttentionItem[] {
  const items: AttentionItem[] = [
    ...todos.filter((t) => !t.done && t.owner === "lupfr").map((t) => ({ kind: "To-do" as const, text: t.title, date: t.due, clientId: t.client_id })),
    ...payments.filter((p) => !p.paid).map((p) => ({
      kind: "Payment" as const, text: `${p.label} · $${Number(p.amount).toLocaleString("en-US")}`, date: p.due, clientId: p.client_id,
    })),
    ...inboxThreads(messages).filter((t) => t.replyNeeded).map((t) => ({
      kind: "Reply" as const, text: t.last.text, date: t.last.created_at.slice(0, 10), clientId: t.clientId,
    })),
  ]
  return items.sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"))
}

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

export function paymentGroups(payments: PaymentRow[], today: string) {
  const byDue = (a: PaymentRow, b: PaymentRow) => (a.due ?? "9999").localeCompare(b.due ?? "9999")
  return {
    overdue: payments.filter((p) => isOverdue(p, today)).sort(byDue),
    upcoming: payments.filter((p) => !p.paid && !isOverdue(p, today)).sort(byDue),
    paid: payments.filter((p) => p.paid).sort(byDue),
  }
}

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
