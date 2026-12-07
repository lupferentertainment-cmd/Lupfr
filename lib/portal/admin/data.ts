import { cache } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { getPortalAdminClient } from "@/lib/portal/supabase/admin"
import { memberStatus, resolveBillTo, type MemberStatus } from "@/lib/portal/admin/accounts"
import {
  normalizeStage, type AdminThreadReadRow, type ClientRow, type DocumentRow, type EventPrivateRow, type EventRow, type MessageRow,
  type PaymentInstallmentRow, type PaymentSummaryRow, type ServiceRequestRow, type ServiceRow, type TodoRow,
} from "@/lib/portal/types"

/**
 * /admin portal reads (service role — bypasses RLS). Only call these from server components
 * rendered inside app/admin/(authed), whose layout has already checked the admin session.
 */

export type EventPrivateFields = Omit<EventPrivateRow, "event_id" | "updated_at">
export type AdminEvent = EventRow & { private: EventPrivateFields | null }
/** A login on an account: name/email from profiles, sign-in state from Supabase Auth (admin API). */
export type AdminMember = { user_id: string; email: string | null; name: string | null; created_at: string; status: MemberStatus }

export function adminDb(): SupabaseClient {
  const db = getPortalAdminClient()
  if (!db) throw new Error("Client portal is not configured (PORTAL_SUPABASE_URL / PORTAL_SUPABASE_SERVICE_ROLE_KEY)")
  return db
}

function must<T>(res: { data: unknown; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`[portal admin] ${what}: ${res.error.message}`)
  return (res.data ?? []) as T
}

const PRIVATE_EMBED = "event_private(value, value_note, contact, owner, status, next_action, archived_at)"

/** Stage normalized to Lead/Quoting/Sent/Signed here, so pre-0010 rows look the same as converted ones. */
function normalizeEvent(row: Omit<EventRow, "sales_stage"> & { sales_stage: string; event_private?: EventPrivateFields | EventPrivateFields[] | null }): AdminEvent {
  const { event_private: p, ...event } = row
  const priv = Array.isArray(p) ? (p[0] ?? null) : (p ?? null)
  const value = priv?.value == null ? null : Number(priv.value)
  return {
    ...event,
    sales_stage: normalizeStage(event.sales_stage, value, event.contract_status),
    private: priv ? { ...priv, value, archived_at: priv.archived_at ?? null } : null,
  }
}

export const loadAdminClients = cache(async () =>
  must<ClientRow[]>(await adminDb().from("clients").select("id, name, type, created_at, updated_at").order("name"), "clients"))

export const loadAdminClient = cache(async (id: string) => {
  const rows = must<ClientRow[]>(await adminDb().from("clients").select("id, name, type, billing_email, created_at, updated_at").eq("id", id), "client")
  return rows[0] ?? null
})

export const loadAdminEvents = cache(async (clientId?: string) => {
  let q = adminDb().from("events").select(`*, ${PRIVATE_EMBED}`).order("date", { ascending: true, nullsFirst: false })
  if (clientId) q = q.eq("client_id", clientId)
  return must<(Omit<EventRow, "sales_stage"> & { sales_stage: string; event_private?: EventPrivateFields | null })[]>(await q, "events")
    .map(normalizeEvent)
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

/** client_id → when the admin last opened that conversation (0009). */
export const loadThreadReads = cache(async (): Promise<Map<string, string>> => {
  const rows = must<AdminThreadReadRow[]>(await adminDb().from("admin_thread_reads").select("client_id, last_read_at"), "thread reads")
  return new Map(rows.map((r) => [r.client_id, r.last_read_at]))
})

export const loadAdminDocuments = cache(async (clientId: string) =>
  must<DocumentRow[]>(await adminDb().from("documents").select("*").eq("client_id", clientId).order("created_at"), "documents"))

export const loadAdminMembers = cache(async (clientId: string): Promise<AdminMember[]> => {
  const db = adminDb()
  const members = must<{ user_id: string; created_at: string }[]>(
    await db.from("client_members").select("user_id, created_at").eq("client_id", clientId).order("created_at"), "members")
  if (!members.length) return []
  const profiles = must<{ id: string; email: string | null; full_name: string | null }[]>(
    await db.from("profiles").select("id, email, full_name").in("id", members.map((m) => m.user_id)), "profiles")
  const byId = new Map(profiles.map((p) => [p.id, p]))
  // Sign-in state lives in Supabase Auth; accounts have a handful of logins, so one lookup each.
  const auth = await Promise.all(members.map(async (m) => {
    const { data, error } = await db.auth.admin.getUserById(m.user_id)
    if (error) console.error(`[portal admin] auth lookup failed for a member: ${error.message}`)
    return data?.user ?? null
  }))
  return members.map((m, i) => ({
    ...m,
    email: byId.get(m.user_id)?.email ?? auth[i]?.email ?? null,
    name: byId.get(m.user_id)?.full_name ?? null,
    status: memberStatus(auth[i]),
  }))
})

/**
 * client_id → bill-to email for Send invoice: the account's `billing_email` override (0007), else the first
 * invited portal member. Three queries for all accounts.
 */
export const loadBillingEmails = cache(async (): Promise<Map<string, string>> => {
  const db = adminDb()
  const [overrides, members] = await Promise.all([
    db.from("clients").select("id, billing_email").not("billing_email", "is", null),
    db.from("client_members").select("client_id, user_id").order("created_at"),
  ])
  const memberRows = must<{ client_id: string; user_id: string }[]>(members, "billing members")
  const profiles = memberRows.length
    ? must<{ id: string; email: string | null }[]>(
      await db.from("profiles").select("id, email").in("id", [...new Set(memberRows.map((m) => m.user_id))]), "billing profiles")
    : []
  const email = new Map(profiles.map((p) => [p.id, p.email]))
  const byClient = new Map<string, { email: string | null }[]>()
  for (const m of memberRows) byClient.set(m.client_id, [...(byClient.get(m.client_id) ?? []), { email: email.get(m.user_id) ?? null }])
  const override = new Map(must<{ id: string; billing_email: string }[]>(overrides, "billing overrides").map((c) => [c.id, c.billing_email]))
  const out = new Map<string, string>()
  for (const id of new Set([...byClient.keys(), ...override.keys()])) {
    const bill = resolveBillTo(override.get(id), byClient.get(id) ?? [])
    if (bill) out.set(id, bill.email)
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

/** Zelle (0008): recipient, name, client note, "Hide Zelle above" (cents, null = off). */
export const loadAdminZelle = cache(async () => {
  const rows = must<{ zelle: string | null; zelle_name: string | null; note: string | null; zelle_max_cents: number | null }[]>(
    await adminDb().from("payment_settings").select("zelle, zelle_name, note, zelle_max_cents").limit(1), "zelle settings")
  const r = rows[0]
  return { zelle: r?.zelle ?? null, zelle_name: r?.zelle_name ?? null, note: r?.note ?? null,
    zelle_max_cents: r?.zelle_max_cents == null ? null : Number(r.zelle_max_cents) }
})

export const loadAdminSettings = cache(async () => {
  const rows = must<{ show_prices: boolean }[]>(await adminDb().from("portal_settings").select("show_prices"), "settings")
  return { show_prices: rows[0]?.show_prices ?? true }
})
