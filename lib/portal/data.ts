import { cache } from "react"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { createPortalServerClient } from "@/lib/portal/supabase/server"
import { getPortalViewer } from "@/lib/portal/viewer"
import { PORTAL_LOGIN_PATH } from "@/lib/portal/redirect"
import type {
  ClientDocumentRow, ClientEventRow, ClientNameRow, ClientPaymentRow, ClientServiceRequestRow, ClientServiceRow, ClientTodoRow, MessageRow,
} from "@/lib/portal/types"

/**
 * Data for the signed-in client pages. Every query runs with the client's own session (anon key
 * + RLS) and names its columns explicitly — the client-safe views/columns only. Never select
 * `*`, never touch events / event_private / todos / services base tables here.
 */

export const PORTAL_CLIENT_COOKIE = "portal_client" as const

export const EVENT_COLUMNS =
  "id, client_id, name, brand, date, time_note, start_time, end_time, venue, address, location, guests, brief, arrival_notes, dress_code, age_policy, ticket_url, day_of_contact, steps, phase, updated_at"
const TODO_COLUMNS = "id, client_id, event_id, title, due, owner, done, created_at"
const PAYMENT_COLUMNS = "id, client_id, label, amount, due, paid, pay_url, created_at"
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

export const loadPayments = cache(async (clientId: string) =>
  must<ClientPaymentRow[]>(await (await db()).from("payments").select(PAYMENT_COLUMNS).eq("client_id", clientId), "payments"))

export const loadDocuments = cache(async (clientId: string) =>
  must<ClientDocumentRow[]>(
    await (await db()).from("documents").select(DOCUMENT_COLUMNS).eq("client_id", clientId).neq("category", "internal").order("created_at"),
    "documents",
  ))

export const loadMessages = cache(async (clientId: string) =>
  must<MessageRow[]>(await (await db()).from("messages").select(MESSAGE_COLUMNS).eq("client_id", clientId).order("created_at"), "messages"))

export const loadServices = cache(async () =>
  must<ClientServiceRow[]>(await (await db()).from("client_services").select(SERVICE_COLUMNS).order("sort"), "services"))

export const loadServiceRequests = cache(async (eventId: string) =>
  must<ClientServiceRequestRow[]>(await (await db()).from("service_requests").select(REQUEST_COLUMNS).eq("event_id", eventId), "service requests"))

export const loadShowPrices = cache(async () => {
  const rows = must<{ show_prices: boolean }[]>(await (await db()).from("portal_settings").select("show_prices"), "portal settings")
  return rows[0]?.show_prices ?? true
})
