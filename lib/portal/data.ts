import { cache } from "react"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { createPortalServerClient } from "@/lib/portal/supabase/server"
import { getPortalViewer } from "@/lib/portal/viewer"
import { PORTAL_LOGIN_PATH } from "@/lib/portal/redirect"
import type {
  ActivityRow, ClientDocumentRow, ClientEventRow, ClientInstallmentRow, ClientNameRow, ClientServiceRequestRow, ClientServiceRow, ClientTodoRow,
  ClientZelleSettings, MessageRow, PaymentSummaryRow,
} from "@/lib/portal/types"

/**
 * Data for the signed-in client pages. Every query runs with the client's own session (anon key
 * + RLS) and names its columns explicitly — the client-safe views/columns only. Never select
 * `*`, never touch events / event_private / todos / services base tables here.
 */

export const PORTAL_CLIENT_COOKIE = "portal_client" as const

export const EVENT_COLUMNS =
  "id, client_id, name, brand, date, time_note, start_time, end_time, venue, address, location, guests, brief, arrival_notes, dress_code, age_policy, ticket_url, day_of_contact, steps, phase, updated_at, contract_status, signed_at, has_signed_contract"
const TODO_COLUMNS = "id, client_id, event_id, title, due, owner, done, created_at"
// Stripe payments (Phase 4): client-safe views only (no Stripe ids, payment mode or storage paths in them).
const INSTALLMENT_COLUMNS = "id, event_id, label, amount_cents, due_date, display_status, pay_url, receipt_url, paid_at, amount_paid_cents, updated_at"
const SUMMARY_COLUMNS = "event_id, total_contracted_cents, total_paid_cents, balance_cents, next_due_date, next_due_amount_cents, has_overdue, installment_count"
const ACTIVITY_COLUMNS = "id, event_id, actor, type, message, created_at"
const DOCUMENT_COLUMNS = "id, client_id, event_id, category, name, kind, status, link, created_by_role, created_at"
const MESSAGE_COLUMNS = "id, client_id, author_id, author_role, text, created_at"
const SERVICE_COLUMNS = "id, category, name, subtitle, tiers, sort"
const REQUEST_COLUMNS = "id, event_id, service_id, tier, status, created_at"

export type PortalContext = {
  userId: string
  email: string | null
  client: ClientNameRow
  clients: ClientNameRow[]
}

/** Signed-in member + the client they are looking at (cookie choice, re-checked against RLS). */
export const getPortalContext = cache(async (): Promise<PortalContext> => {
  const viewer = await getPortalViewer()
  if (viewer.status !== "ok") redirect(PORTAL_LOGIN_PATH) // layout already handles no-access
  const chosen = (await cookies()).get(PORTAL_CLIENT_COOKIE)?.value
  const client = viewer.clients.find((c) => c.id === chosen) ?? viewer.clients[0]
  return { userId: viewer.userId, email: viewer.email, client, clients: viewer.clients }
})

async function db() {
  const supabase = await createPortalServerClient()
  if (!supabase) throw new Error("Client portal is not configured")
  return supabase
}

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`[portal] ${what}: ${res.error.message}`)
  return (res.data ?? []) as T
}

export const loadEvents = cache(async (clientId: string) =>
  must<ClientEventRow[]>(await (await db()).from("client_events").select(EVENT_COLUMNS).eq("client_id", clientId), "events"))

export const loadTodos = cache(async (clientId: string) =>
  must<ClientTodoRow[]>(await (await db()).from("client_todos").select(TODO_COLUMNS).eq("client_id", clientId), "todos"))

/** Payment data for these events (ids come from loadEvents, so already the client's own; RLS re-checks). */
export type EventMoney = { installments: ClientInstallmentRow[]; summaries: PaymentSummaryRow[]; activity: ActivityRow[] }

export const loadEventMoney = cache(async (eventIdsKey: string): Promise<EventMoney> => {
  const ids = eventIdsKey ? eventIdsKey.split(",") : []
  if (!ids.length) return { installments: [], summaries: [], activity: [] }
  const sb = await db()
  const [installments, summaries, activity] = await Promise.all([
    sb.from("client_installments").select(INSTALLMENT_COLUMNS).in("event_id", ids),
    sb.from("client_payment_summary").select(SUMMARY_COLUMNS).in("event_id", ids),
    sb.from("client_activity").select(ACTIVITY_COLUMNS).in("event_id", ids).order("created_at", { ascending: false }).limit(200),
  ])
  return {
    installments: must<ClientInstallmentRow[]>(installments, "installments").map((i) => ({ ...i, amount_cents: Number(i.amount_cents), amount_paid_cents: i.amount_paid_cents == null ? null : Number(i.amount_paid_cents) })),
    summaries: must<PaymentSummaryRow[]>(summaries, "payment summary").map((s) => ({
      ...s, total_contracted_cents: Number(s.total_contracted_cents), total_paid_cents: Number(s.total_paid_cents), balance_cents: Number(s.balance_cents),
      next_due_amount_cents: s.next_due_amount_cents == null ? null : Number(s.next_due_amount_cents), installment_count: Number(s.installment_count),
    })),
    activity: must<ActivityRow[]>(activity, "activity"),
  }
})

/** Stable cache key for a set of events. */
export const eventKey = (events: { id: string }[]) => events.map((e) => e.id).sort().join(",")

export const loadDocuments = cache(async (clientId: string) =>
  must<ClientDocumentRow[]>(
    await (await db()).from("documents").select(DOCUMENT_COLUMNS).eq("client_id", clientId).neq("category", "internal").order("created_at"),
    "documents",
  ))

export const loadMessages = cache(async (clientId: string) =>
  must<MessageRow[]>(await (await db()).from("messages").select(MESSAGE_COLUMNS).eq("client_id", clientId).order("created_at"), "messages"))

/**
 * Services for "Add services". No prices anywhere in /client (owner, 2026-12-05): `price_label` is dropped here,
 * on the server, whatever `portal_settings.show_prices` says, so it never reaches the page or its RSC payload.
 */
export const loadServices = cache(async () =>
  must<ClientServiceRow[]>(await (await db()).from("client_services").select(SERVICE_COLUMNS).order("sort"), "services").map((s) => ({
    ...s,
    tiers: s.tiers.map(({ tier, description }) => ({ tier, description })),
  })))

/**
 * Zelle settings for "Or pay by Zelle" (0008). Only these four columns; RLS lets members read the single row.
 * Null when Zelle isn't set up (no recipient), so nothing renders.
 */
export const loadZelleSettings = cache(async (): Promise<ClientZelleSettings | null> => {
  const rows = must<ClientZelleSettings[]>(
    await (await db()).from("payment_settings").select("zelle, zelle_name, note, zelle_max_cents").limit(1), "zelle settings")
  const row = rows[0]
  return row?.zelle?.trim() ? { ...row, zelle_max_cents: row.zelle_max_cents == null ? null : Number(row.zelle_max_cents) } : null
})

export const loadServiceRequests = cache(async (eventId: string) =>
  must<ClientServiceRequestRow[]>(await (await db()).from("service_requests").select(REQUEST_COLUMNS).eq("event_id", eventId), "service requests"))
