"use server"

import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import type { SupabaseClient } from "@supabase/supabase-js"
import { requireAdminSession } from "@/lib/admin-auth"
import { writeAudit } from "@/lib/portal/admin/audit"
import { addClientMember, InviteError, portalInviteOrigin } from "@/lib/portal/admin/invite"
import {
  nextStepStatus, optionalDate, optionalHttpsUrl, optionalMoney, optionalText, parseBool, parseBrand, parseDocCategory, parseDocStatus,
  parseEmail, parseRequestStatus, parseStage, parseStepIndex, parseTodoOwner, parseUuid, requiredText,
} from "@/lib/portal/admin/input"
import { EDITABLE_STATUS, formatCents, paidAtFromDate, parseAmountCents, parseManualMethod } from "@/lib/portal/admin/payments"
import { parseMessage } from "@/lib/portal/actions-input"
import { getPortalAdminClient } from "@/lib/portal/supabase/admin"
import type { ActivityType } from "@/lib/portal/types"
import { todayInPortalTz } from "@/lib/portal/view-model"
import { enforceRateLimit } from "@/lib/rate-limit"

/**
 * /admin client-portal server actions. Server actions are public POST endpoints, so EVERY action
 * starts with `await admin()` (admin session check) before reading input or touching the database —
 * the (authed) layout alone is not enough. `tests/unit/portal-admin.test.ts` enforces this.
 * Each write adds an audit_log row and revalidates /admin.
 */

export type AdminResult = { ok: true; message?: string; redirectTo?: string } | { ok: false; error: string }

class Reject extends Error {}

async function admin(): Promise<{ actor: string; db: SupabaseClient }> {
  const session = await requireAdminSession()
  if (!session) throw new Reject("Your admin session has expired. Sign in again.")
  const db = getPortalAdminClient()
  if (!db) throw new Reject("The client portal isn't configured on this server.")
  return { actor: `admin:${session.username}`, db }
}

async function run(fn: () => Promise<AdminResult | void>): Promise<AdminResult> {
  try {
    const result = (await fn()) ?? { ok: true as const }
    revalidatePath("/admin", "layout")
    return result
  } catch (err) {
    if (err instanceof Reject || err instanceof InviteError) return { ok: false, error: err.message }
    console.error("[portal admin] action failed", err)
    return { ok: false, error: "Something went wrong. Nothing was saved." }
  }
}

function need<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Reject(message)
  return value
}

/** `undefined` from a parser = invalid input (null = blank, which is allowed). */
function valid<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Reject(message)
  return value
}

function dbError(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`)
}

async function readRow(db: SupabaseClient, table: string, id: string) {
  const { data, error } = await db.from(table).select("*").eq("id", id).maybeSingle()
  dbError(error, `read ${table}`)
  return need(data as Record<string, unknown> | null, "That item no longer exists.")
}

/** An event id posted with a client id must belong to that client (or be blank). */
async function eventOfClient(db: SupabaseClient, clientId: string, eventId: string | null) {
  if (!eventId) return null
  const { data, error } = await db.from("events").select("id").eq("id", eventId).eq("client_id", clientId)
  dbError(error, "check event")
  if (!data?.length) throw new Reject("That event belongs to a different client.")
  return eventId
}

// ---------------------------------------------------------------------------
// Clients + members
// ---------------------------------------------------------------------------

export async function createClientAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const name = need(requiredText(fd.get("name")), "Enter a client name.")
    const type = valid(optionalText(fd.get("type"), 80), "Type is too long.")
    const { data, error } = await db.from("clients").insert({ name, type }).select().single()
    dbError(error, "create client")
    await writeAudit(db, { actor, action: "insert", table: "clients", rowId: data.id, after: data })
    return { ok: true, redirectTo: `/admin/clients/${data.id}` }
  })
}

export async function updateClientAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown client.")
    const name = need(requiredText(fd.get("name")), "Enter a client name.")
    const type = valid(optionalText(fd.get("type"), 80), "Type is too long.")
    const before = await readRow(db, "clients", id)
    const { data, error } = await db.from("clients").update({ name, type }).eq("id", id).select().single()
    dbError(error, "update client")
    await writeAudit(db, { actor, action: "update", table: "clients", rowId: id, before, after: data })
  })
}

export async function addMemberAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const clientId = need(parseUuid(fd.get("client_id")), "Unknown client.")
    const email = need(parseEmail(fd.get("email")), "Enter a valid email address.")
    if (enforceRateLimit({ key: `portal-invite:${actor}`, limit: 20, windowMs: 60 * 60_000 })) {
      throw new Reject("Too many invites in the last hour. Try again later.")
    }
    await readRow(db, "clients", clientId)
    const h = await headers()
    const origin = portalInviteOrigin(h.get("x-forwarded-host") ?? h.get("host"), h.get("x-forwarded-proto"))
    const result = await addClientMember(db, clientId, email, origin)
    await writeAudit(db, {
      actor, action: "invite", table: "client_members", rowId: `${clientId}:${result.userId}`, after: { email, status: result.status },
    })
    const dry = result.dryRun ? " (dry run — no email sent)" : ""
    const message = result.status === "invited" ? `Invite sent to ${email}${dry}.`
      : result.status === "linked" ? `${email} already had a portal login. Added and sent a sign-in link${dry}.`
      : `${email} is already a member.`
    return { ok: true, message }
  })
}

export async function removeMemberAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const clientId = need(parseUuid(fd.get("client_id")), "Unknown client.")
    const userId = need(parseUuid(fd.get("user_id")), "Unknown member.")
    const { error } = await db.from("client_members").delete().eq("client_id", clientId).eq("user_id", userId)
    dbError(error, "remove member")
    await writeAudit(db, { actor, action: "delete", table: "client_members", rowId: `${clientId}:${userId}` })
  })
}

// ---------------------------------------------------------------------------
// Events (+ admin-only event_private)
// ---------------------------------------------------------------------------

function eventFields(fd: FormData) {
  const t = (name: string, max = 2000) => valid(optionalText(fd.get(name), max), `${name.replace(/_/g, " ")} is too long.`)
  return {
    name: need(requiredText(fd.get("name")), "Enter an event name."),
    sales_stage: need(parseStage(fd.get("sales_stage")), "Pick a sales stage."),
    brand: valid(parseBrand(fd.get("brand")), "Unknown brand."),
    date: valid(optionalDate(fd.get("date")), "Enter a valid date."),
    time_note: t("time_note", 120),
    start_time: t("start_time", 40),
    end_time: t("end_time", 40),
    venue: t("venue", 200),
    address: t("address", 300),
    location: t("location", 200),
    guests: t("guests", 40),
    brief: t("brief"),
    arrival_notes: t("arrival_notes"),
    dress_code: t("dress_code", 300),
    age_policy: t("age_policy", 120),
    ticket_url: valid(optionalHttpsUrl(fd.get("ticket_url")), "Ticket link must start with https://"),
    day_of_contact: t("day_of_contact", 300),
  }
}

function privateFields(fd: FormData) {
  const t = (name: string) => valid(optionalText(fd.get(name), 4000), `${name.replace(/_/g, " ")} is too long.`)
  return {
    value: valid(optionalMoney(fd.get("value")), "Deal value must be a dollar amount."),
    value_note: t("value_note"),
    contact: t("contact"),
    owner: t("owner"),
    status: t("status"),
    next_action: t("next_action"),
  }
}

export async function createEventAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const clientId = need(parseUuid(fd.get("client_id")), "Pick a client.")
    await readRow(db, "clients", clientId)
    const fields = eventFields(fd)
    const priv = privateFields(fd)
    const { data, error } = await db.from("events").insert({ ...fields, client_id: clientId }).select().single()
    dbError(error, "create event")
    const { error: pErr } = await db.from("event_private").insert({ event_id: data.id, ...priv })
    dbError(pErr, "create event_private")
    await writeAudit(db, { actor, action: "insert", table: "events", rowId: data.id, after: { ...data, private: priv } })
    return { ok: true, redirectTo: `/admin/clients/${clientId}/events?event=${data.id}` }
  })
}

export async function updateEventAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown event.")
    const fields = eventFields(fd)
    const priv = privateFields(fd)
    const before = await readRow(db, "events", id)
    const { data: beforePriv } = await db.from("event_private").select("*").eq("event_id", id).maybeSingle()
    const { data, error } = await db.from("events").update(fields).eq("id", id).select().single()
    dbError(error, "update event")
    const { error: pErr } = await db.from("event_private").upsert({ event_id: id, ...priv })
    dbError(pErr, "update event_private")
    await writeAudit(db, { actor, action: "update", table: "events", rowId: id, before: { ...before, private: beforePriv }, after: { ...data, private: priv } })
  })
}

export async function deleteEventAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown event.")
    if (fd.get("confirm") !== "DELETE") throw new Reject('Type DELETE to confirm.')
    const before = await readRow(db, "events", id)
    const { error } = await db.from("events").delete().eq("id", id)
    dbError(error, "delete event")
    await writeAudit(db, { actor, action: "delete", table: "events", rowId: id, before })
    return { ok: true, redirectTo: `/admin/clients/${before.client_id as string}/events` }
  })
}

export async function cycleStepAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("event_id")), "Unknown event.")
    const index = need(parseStepIndex(fd.get("index")), "Unknown step.")
    const before = await readRow(db, "events", id)
    const steps = [...((before.steps as string[] | null) ?? Array(8).fill("todo"))]
    steps[index] = nextStepStatus(steps[index])
    const { error } = await db.from("events").update({ steps }).eq("id", id)
    dbError(error, "update steps")
    await writeAudit(db, { actor, action: "update", table: "events", rowId: id, before: { steps: before.steps }, after: { steps } })
  })
}

export async function setRequestStatusAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown request.")
    const status = need(parseRequestStatus(fd.get("status")), "Unknown status.")
    const before = await readRow(db, "service_requests", id)
    const { error } = await db.from("service_requests").update({ status }).eq("id", id)
    dbError(error, "update service request")
    await writeAudit(db, { actor, action: "update", table: "service_requests", rowId: id, before: { status: before.status }, after: { status } })
  })
}

// ---------------------------------------------------------------------------
// To-dos
// ---------------------------------------------------------------------------

export async function addTodoAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const clientId = need(parseUuid(fd.get("client_id")), "Unknown client.")
    const rawEvent = fd.get("event_id")
    const eventId = await eventOfClient(db, clientId, rawEvent ? need(parseUuid(rawEvent), "Unknown event.") : null)
    const row = {
      client_id: clientId,
      event_id: eventId,
      title: need(requiredText(fd.get("title"), 300), "Enter a to-do."),
      client_label: valid(optionalText(fd.get("client_label"), 300), "Client label is too long."),
      owner: need(parseTodoOwner(fd.get("owner")), "Pick who owns it."),
      due: valid(optionalDate(fd.get("due")), "Enter a valid due date."),
    }
    const { data, error } = await db.from("todos").insert(row).select().single()
    dbError(error, "add todo")
    await writeAudit(db, { actor, action: "insert", table: "todos", rowId: data.id, after: data })
  })
}

export async function toggleTodoAdminAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown to-do.")
    const before = await readRow(db, "todos", id)
    const { error } = await db.from("todos").update({ done: !before.done }).eq("id", id)
    dbError(error, "toggle todo")
    await writeAudit(db, { actor, action: "update", table: "todos", rowId: id, before: { done: before.done }, after: { done: !before.done } })
  })
}

export async function deleteTodoAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown to-do.")
    const before = await readRow(db, "todos", id)
    const { error } = await db.from("todos").delete().eq("id", id)
    dbError(error, "delete todo")
    await writeAudit(db, { actor, action: "delete", table: "todos", rowId: id, before })
  })
}

// ---------------------------------------------------------------------------
// Payment schedule (payment_installments, migration 0005). Invoiced/paid rows are locked: every
// edit/delete/mark-paid is guarded IN THE DATABASE (status = 'scheduled' AND no Stripe invoice),
// so a stale admin page can't change a row that was invoiced or paid in the meantime.
// Stripe "Send invoice" and "Void" come in Phase 2 checkpoint B.
// ---------------------------------------------------------------------------

const LOCKED = "This installment is invoiced or paid, so it's locked."

/** Timeline entry. Failures are logged, never block the admin's change. Message must not contain financial internals. */
async function logActivity(db: SupabaseClient, eventId: string, type: ActivityType, message: string) {
  const { error } = await db.from("activity_log").insert({ event_id: eventId, actor: "admin", type, message: message.slice(0, 500) })
  if (error) console.error(`[portal admin] activity_log insert failed (${type}): ${error.message}`)
}

function installmentFields(fd: FormData) {
  return {
    label: need(requiredText(fd.get("label"), 80), "Enter a label (e.g. Deposit)."),
    amount_cents: need(valid(parseAmountCents(fd.get("amount")), "Amount must be a dollar amount above $0."), "Enter an amount."),
    due_date: valid(optionalDate(fd.get("due_date")), "Enter a valid due date."),
  }
}

/** Guarded update/delete: affects the row only while it is still editable; otherwise rejects as locked. */
function editable<T extends { eq: (c: string, v: string) => T; is: (c: string, v: null) => T }>(q: T, id: string): T {
  return q.eq("id", id).eq("status", EDITABLE_STATUS).is("stripe_invoice_id", null)
}

export async function addInstallmentAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const eventId = need(parseUuid(fd.get("event_id")), "Unknown event.")
    const row = { event_id: eventId, method: "stripe", status: EDITABLE_STATUS, ...installmentFields(fd) }
    const { data, error } = await db.from("payment_installments").insert(row).select().single()
    dbError(error, "add installment")
    await writeAudit(db, { actor, action: "insert", table: "payment_installments", rowId: data.id, after: data })
    await logActivity(db, eventId, "installment.changed", `Installment added: ${row.label} (${formatCents(row.amount_cents)})`)
  })
}

export async function updateInstallmentAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown installment.")
    const before = await readRow(db, "payment_installments", id)
    const patch = installmentFields(fd)
    const { data, error } = await editable(db.from("payment_installments").update(patch), id).select()
    dbError(error, "update installment")
    if (!data?.length) throw new Reject(LOCKED)
    await writeAudit(db, {
      actor, action: "update", table: "payment_installments", rowId: id,
      before: { label: before.label, amount_cents: before.amount_cents, due_date: before.due_date }, after: patch,
    })
    await logActivity(db, String(before.event_id), "installment.changed", `Installment edited: ${patch.label} (${formatCents(patch.amount_cents)})`)
  })
}

export async function deleteInstallmentAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown installment.")
    const before = await readRow(db, "payment_installments", id)
    const { data, error } = await editable(db.from("payment_installments").delete(), id).select()
    dbError(error, "delete installment")
    if (!data?.length) throw new Reject(LOCKED)
    await writeAudit(db, { actor, action: "delete", table: "payment_installments", rowId: id, before })
    await logActivity(db, String(before.event_id), "installment.changed", `Installment deleted: ${before.label}`)
  })
}

/** Check / Zelle / other: no Stripe call. Records method, date and amount; status → paid. */
export async function markInstallmentPaidAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown installment.")
    const method = need(parseManualMethod(fd.get("method")), "Pick how it was paid (check, Zelle or other).")
    const paidOn = need(valid(optionalDate(fd.get("paid_on")), "Enter a valid payment date."), "Enter the payment date.")
    if (paidOn > todayInPortalTz()) throw new Reject("The payment date can't be in the future.")
    const amountPaid = need(valid(parseAmountCents(fd.get("amount")), "Amount must be a dollar amount above $0."), "Enter the amount received.")
    const before = await readRow(db, "payment_installments", id)
    const patch = { status: "paid", method, paid_at: paidAtFromDate(paidOn), amount_paid_cents: amountPaid }
    const { data, error } = await editable(db.from("payment_installments").update(patch), id).select()
    dbError(error, "mark paid")
    if (!data?.length) throw new Reject(LOCKED)
    await writeAudit(db, { actor, action: "update", table: "payment_installments", rowId: id, before: { status: before.status }, after: patch })
    await logActivity(db, String(before.event_id), "payment.received", `Payment received: ${before.label}`)
    return { ok: true, message: `${before.label} marked paid.` }
  })
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export async function postAdminMessageAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const clientId = need(parseUuid(fd.get("client_id")), "Unknown client.")
    const text = need(parseMessage(fd.get("text")), "Write a message (up to 4,000 characters).")
    const { data, error } = await db.from("messages").insert({ client_id: clientId, author_role: "lupfr", author_id: null, text }).select().single()
    dbError(error, "post message")
    await writeAudit(db, { actor, action: "insert", table: "messages", rowId: data.id, after: data })
  })
}

// ---------------------------------------------------------------------------
// Documents — links only in step 4 (uploads + signed URLs in step 5)
// ---------------------------------------------------------------------------

export async function addDocumentLinkAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const clientId = need(parseUuid(fd.get("client_id")), "Unknown client.")
    const category = need(parseDocCategory(fd.get("category")), "Unknown section.")
    const rawEvent = fd.get("event_id")
    const status = valid(parseDocStatus(fd.get("status")), "Unknown status.")
    const row = {
      client_id: clientId,
      event_id: await eventOfClient(db, clientId, rawEvent ? need(parseUuid(rawEvent), "Unknown event.") : null),
      category,
      name: need(requiredText(fd.get("name"), 200), "Enter a document name."),
      kind: valid(optionalText(fd.get("kind"), 60), "Type is too long."),
      link: need(valid(optionalHttpsUrl(fd.get("link")), "Links must start with https://"), "Paste a link (https://…)."),
      status: category === "agreement" ? (status ?? "draft") : null,
      created_by_role: "lupfr",
    }
    const { data, error } = await db.from("documents").insert(row).select().single()
    dbError(error, "add document")
    await writeAudit(db, { actor, action: "insert", table: "documents", rowId: data.id, after: data })
  })
}

export async function setDocumentStatusAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown document.")
    const status = need(valid(parseDocStatus(fd.get("status")), "Unknown status."), "Pick a status.")
    const before = await readRow(db, "documents", id)
    if (before.category !== "agreement") throw new Reject("Only agreements have a signature status.")
    const { error } = await db.from("documents").update({ status }).eq("id", id)
    dbError(error, "update document")
    await writeAudit(db, { actor, action: "update", table: "documents", rowId: id, before: { status: before.status }, after: { status } })
  })
}

export async function deleteDocumentAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown document.")
    const before = await readRow(db, "documents", id)
    const { error } = await db.from("documents").delete().eq("id", id)
    dbError(error, "delete document")
    await writeAudit(db, { actor, action: "delete", table: "documents", rowId: id, before })
  })
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function setShowPricesAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const show = parseBool(fd.get("show_prices"))
    const { error } = await db.from("portal_settings").update({ show_prices: show }).eq("id", true)
    dbError(error, "update settings")
    await writeAudit(db, { actor, action: "update", table: "portal_settings", rowId: "true", after: { show_prices: show } })
  })
}
