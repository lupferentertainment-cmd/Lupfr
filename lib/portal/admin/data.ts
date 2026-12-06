import { cache } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { getPortalAdminClient } from "@/lib/portal/supabase/admin"
import type {
  ClientRow, DocumentRow, EventPrivateRow, EventRow, MessageRow, PaymentInstallmentRow, PaymentSummaryRow, ServiceRequestRow,
  ServiceRow, TodoRow,
} from "@/lib/portal/types"

/**
 * /admin portal reads (service role — bypasses RLS). Only call these from server components
 * rendered inside app/admin/(authed), whose layout has already checked the admin session.
 */

export type EventPrivateFields = Omit<EventPrivateRow, "event_id" | "updated_at">
export type AdminEvent = EventRow & { private: EventPrivateFields | null }
export type AdminMember = { user_id: string; email: string | null; created_at: string }

export function adminDb(): SupabaseClient {
  const db = getPortalAdminClient()
  if (!db) throw new Error("Client portal is not configured (PORTAL_SUPABASE_URL / PORTAL_SUPABASE_SERVICE_ROLE_KEY)")
  return db
}

function must<T>(res: { data: unknown; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`[portal admin] ${what}: ${res.error.message}`)
  return (res.data ?? []) as T
}

const PRIVATE_EMBED = "event_private(value, value_note, contact, owner, status, next_action)"

function normalizeEvent(row: EventRow & { event_private?: EventPrivateFields | EventPrivateFields[] | null }): AdminEvent {
  const { event_private: p, ...event } = row
  const priv = Array.isArray(p) ? (p[0] ?? null) : (p ?? null)
  return { ...event, private: priv ? { ...priv, value: priv.value == null ? null : Number(priv.value) } : null }
}

export const loadAdminClients = cache(async () =>
  must<ClientRow[]>(await adminDb().from("clients").select("id, name, type, created_at, updated_at").order("name"), "clients"))

export const loadAdminClient = cache(async (id: string) => {
  const rows = must<ClientRow[]>(await adminDb().from("clients").select("id, name, type, created_at, updated_at").eq("id", id), "client")
  return rows[0] ?? null
})

export const loadAdminEvents = cache(async (clientId?: string) => {
  let q = adminDb().from("events").select(`*, ${PRIVATE_EMBED}`).order("date", { ascending: true, nullsFirst: false })
  if (clientId) q = q.eq("client_id", clientId)
  return must<(EventRow & { event_private?: EventPrivateFields | null })[]>(await q, "events").map(normalizeEvent)
})

export const loadAdminTodos = cache(async (clientId?: string) => {
  let q = adminDb().from("todos").select("*").order("due", { ascending: true, nullsFirst: false })
  if (clientId) q = q.eq("client_id", clientId)
  return must<TodoRow[]>(await q, "todos")
})

/** Installment + its event's client id and name (for grouping/labels). Amounts normalized to numbers. */
export type AdminInstallment = PaymentInstallmentRow & { client_id: string; event_name: string }

export const loadAdminInstallments = cache(async (clientId?: string): Promise<AdminInstallment[]> => {
  let q = adminDb().from("payment_installments").select("*, events!inner(client_id, name)")
  if (clientId) q = q.eq("events.client_id", clientId)
  const rows = must<(PaymentInstallmentRow & { events: { client_id: string; name: string } })[]>(await q, "installments")
  return rows.map(({ events, ...i }) => ({
    ...i,
    amount_cents: Number(i.amount_cents),
    amount_paid_cents: i.amount_paid_cents == null ? null : Number(i.amount_paid_cents),
    client_id: events.client_id,
    event_name: events.name,
  }))
})

/** Derived per-event payment status (view event_payment_summary), keyed by event id. */
export const loadAdminPaymentSummaries = cache(async (): Promise<Map<string, PaymentSummaryRow & { client_id: string }>> => {
  const rows = must<(PaymentSummaryRow & { client_id: string })[]>(await adminDb().from("event_payment_summary").select("*"), "payment summary")
  return new Map(rows.map((r) => [r.event_id, {
    ...r,
    total_contracted_cents: Number(r.total_contracted_cents),
    total_paid_cents: Number(r.total_paid_cents),
    balance_cents: Number(r.balance_cents),
    next_due_amount_cents: r.next_due_amount_cents == null ? null : Number(r.next_due_amount_cents),
  }]))
})

export const loadAdminMessages = cache(async (clientId?: string) => {
  let q = adminDb().from("messages").select("*").order("created_at")
  if (clientId) q = q.eq("client_id", clientId)
  return must<MessageRow[]>(await q, "messages")
})

export const loadAdminDocuments = cache(async (clientId: string) =>
  must<DocumentRow[]>(await adminDb().from("documents").select("*").eq("client_id", clientId).order("created_at"), "documents"))

export const loadAdminMembers = cache(async (clientId: string): Promise<AdminMember[]> => {
  const db = adminDb()
  const members = must<{ user_id: string; created_at: string }[]>(
    await db.from("client_members").select("user_id, created_at").eq("client_id", clientId).order("created_at"), "members")
  if (!members.length) return []
  const profiles = must<{ id: string; email: string | null }[]>(
    await db.from("profiles").select("id, email").in("id", members.map((m) => m.user_id)), "profiles")
  const email = new Map(profiles.map((p) => [p.id, p.email]))
  return members.map((m) => ({ ...m, email: email.get(m.user_id) ?? null }))
})

/** client_id → bill-to email for Send invoice (the client's first portal member). Two queries for all clients. */
export const loadBillingEmails = cache(async (): Promise<Map<string, string>> => {
  const db = adminDb()
  const members = must<{ client_id: string; user_id: string }[]>(
    await db.from("client_members").select("client_id, user_id").order("created_at"), "billing members")
  if (!members.length) return new Map()
  const profiles = must<{ id: string; email: string | null }[]>(
    await db.from("profiles").select("id, email").in("id", [...new Set(members.map((m) => m.user_id))]), "billing profiles")
  const email = new Map(profiles.map((p) => [p.id, p.email]))
  const out = new Map<string, string>()
  for (const m of members) {
    const e = email.get(m.user_id)
    if (e && !out.has(m.client_id)) out.set(m.client_id, e)
  }
  return out
})

/** 10-minute signed link to an event's signed contract PDF (private bucket), or null. */
export async function signedContractUrl(path: string | null): Promise<string | null> {
  if (!path) return null
  const { data, error } = await adminDb().storage.from("client-docs").createSignedUrl(path, 600)
  if (error) {
    console.error(`[portal admin] signed contract url: ${error.message}`)
    return null
  }
  return data.signedUrl
}

export const loadAdminMemberCounts = cache(async () => {
  const rows = must<{ client_id: string }[]>(await adminDb().from("client_members").select("client_id"), "member counts")
  const counts = new Map<string, number>()
  for (const r of rows) counts.set(r.client_id, (counts.get(r.client_id) ?? 0) + 1)
  return counts
})

export const loadAdminServiceRequests = cache(async (eventId: string) =>
  must<ServiceRequestRow[]>(
    await adminDb().from("service_requests").select("*").eq("event_id", eventId).order("created_at"), "service requests"))

export const loadAdminServices = cache(async () =>
  must<ServiceRow[]>(await adminDb().from("services").select("*").order("sort"), "services"))

export const loadAdminSettings = cache(async () => {
  const rows = must<{ show_prices: boolean }[]>(await adminDb().from("portal_settings").select("show_prices"), "settings")
  return { show_prices: rows[0]?.show_prices ?? true }
})
