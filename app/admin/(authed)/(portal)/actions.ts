"use server"

import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import type { SupabaseClient } from "@supabase/supabase-js"
import type Stripe from "stripe"
import { requireAdminSession } from "@/lib/admin-auth"
import { writeAudit } from "@/lib/portal/admin/audit"
import { wantsInvite } from "@/lib/portal/admin/accounts"
import { addClientMember, InviteError, portalInviteOrigin, resendAccess } from "@/lib/portal/admin/invite"
import {
  nextStepStatus, optionalDate, optionalHttpsUrl, optionalMoney, optionalText, parseBool, parseBrand, parseDocCategory, parseDocStatus,
  parseEmail, parseRequestStatus, parseSignedOn, parseStage, parseStepIndex, parseTodoKind, parseTodoOwner, parseUuid, parseZelleRecipient, requiredText,
  signedAtForDay,
} from "@/lib/portal/admin/input"
import {
  EDITABLE_STATUS, formatCents, invoiceDaysUntilDue, paidAtFromDate, parseAmountCents, parseManualMethod,
} from "@/lib/portal/admin/payments"
import { parseMessage } from "@/lib/portal/actions-input"
import { getPortalStripe, isStripeMissing, stripeErrorMessage, stripeMode } from "@/lib/portal/stripe"
import { getPortalAdminClient } from "@/lib/portal/supabase/admin"
import type { ActivityType } from "@/lib/portal/types"
import { formatDate, todayInPortalTz } from "@/lib/portal/view-model"
import { enforceRateLimit } from "@/lib/rate-limit"

/**
 * /admin client-portal server actions. Server actions are public POST endpoints, so EVERY action
 * starts with `await admin()` (admin session check) before reading input or touching the database —
 * the (authed) layout alone is not enough. `tests/unit/portal-admin.test.ts` enforces this.
 * Each write adds an audit_log row and revalidates /admin.
 */

/** `upload`: a one-time signed upload target (contract PDF) the browser PUTs the file to. */
export type AdminResult =
  | { ok: true; message?: string; redirectTo?: string; upload?: { path: string; token: string } }
  | { ok: false; error: string }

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
// Accounts (table `clients`) + people with access (`client_members`)
// ---------------------------------------------------------------------------

type InviteInput = { email: string; name: string | null }

/** Optional contact on New account / New deal: name + email, invited only when the checkbox is ticked. */
function inviteFields(fd: FormData): InviteInput | null {
  const raw = String(fd.get("invite_email") ?? "").trim()
  if (!wantsInvite(fd.get("invite_now"))) return null
  const email = need(raw ? parseEmail(raw) : null, "Enter the contact's email to invite them to the portal.")
  const name = valid(optionalText(fd.get("invite_name"), 120), "Name is too long.")
  return { email, name }
}

async function inviteOrigin() {
  const h = await headers()
  return portalInviteOrigin(h.get("x-forwarded-host") ?? h.get("host"), h.get("x-forwarded-proto"))
}

function inviteRateLimit(actor: string) {
  if (enforceRateLimit({ key: `portal-invite:${actor}`, limit: 20, windowMs: 60 * 60_000 })) {
    throw new Reject("Too many invites in the last hour. Try again later.")
  }
}

/** Invite one person to an account; returns the admin-facing message. Audited. */
async function inviteToAccount(db: SupabaseClient, actor: string, account: { id: string; name: string }, who: InviteInput) {
  inviteRateLimit(actor)
  const result = await addClientMember(db, account.id, who.email, await inviteOrigin(), { name: who.name, accountName: account.name })
  await writeAudit(db, {
    actor, action: "invite", table: "client_members", rowId: `${account.id}:${result.userId}`,
    after: { email: who.email, name: who.name, status: result.status },
  })
  const dry = result.dryRun ? " (dry run — no email sent)" : ""
  return result.status === "invited" ? `Invite sent to ${who.email}${dry}.`
    : result.status === "linked" ? `${who.email} already had a portal login. Added and sent a sign-in link${dry}.`
    : `${who.email} already has access.`
}

/** Create first, invite second: an invite failure is reported but never undoes the account/deal. */
async function inviteAfterCreate(db: SupabaseClient, actor: string, account: { id: string; name: string }, who: InviteInput | null) {
  if (!who) return undefined
  try {
    return await inviteToAccount(db, actor, account, who)
  } catch (err) {
    if (err instanceof Reject || err instanceof InviteError) return `Saved, but the invite wasn't sent: ${err.message}`
    console.error("[portal admin] invite after create failed", err)
    return "Saved, but the invite wasn't sent. Try Invite to portal on the account page."
  }
}

export async function createClientAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const name = need(requiredText(fd.get("name")), "Enter an account name.")
    const type = valid(optionalText(fd.get("type"), 80), "Type is too long.")
    const who = inviteFields(fd)
    const { data, error } = await db.from("clients").insert({ name, type }).select().single()
    dbError(error, "create account")
    await writeAudit(db, { actor, action: "insert", table: "clients", rowId: data.id, after: data })
    const message = await inviteAfterCreate(db, actor, data, who)
    return { ok: true, message, redirectTo: `/admin/clients/${data.id}` }
  })
}

/** Stripe bill-to override (0007). Blank = back to the first invited person. */
export async function setBillingEmailAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown account.")
    const raw = String(fd.get("billing_email") ?? "").trim()
    const billing_email = raw ? need(parseEmail(raw), "Enter a valid email address.") : null
    const before = await readRow(db, "clients", id)
    const { error } = await db.from("clients").update({ billing_email }).eq("id", id)
    dbError(error, "save bill-to")
    await writeAudit(db, { actor, action: "update", table: "clients", rowId: id, before: { billing_email: before.billing_email ?? null }, after: { billing_email } })
    return { ok: true, message: billing_email ? `Invoices now go to ${billing_email}.` : "Invoices go to the first invited person." }
  })
}

export async function resendMemberAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const clientId = need(parseUuid(fd.get("client_id")), "Unknown account.")
    const userId = need(parseUuid(fd.get("user_id")), "Unknown person.")
    const { data, error } = await db.from("client_members").select("user_id").eq("client_id", clientId).eq("user_id", userId)
    dbError(error, "check member")
    if (!data?.length) throw new Reject("That person no longer has access to this account.")
    inviteRateLimit(actor)
    const r = await resendAccess(db, userId, await inviteOrigin())
    await writeAudit(db, { actor, action: "resend", table: "client_members", rowId: `${clientId}:${userId}`, after: { kind: r.kind } })
    const dry = r.dryRun ? " (dry run — no email sent)" : ""
    return { ok: true, message: r.kind === "invite" ? `Invite re-sent to ${r.email}${dry}.` : `Sign-in link sent to ${r.email}${dry}.` }
  })
}

export async function updateClientAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown account.")
    const name = need(requiredText(fd.get("name")), "Enter an account name.")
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
    const clientId = need(parseUuid(fd.get("client_id")), "Unknown account.")
    const email = need(parseEmail(fd.get("email")), "Enter a valid email address.")
    const name = valid(optionalText(fd.get("name"), 120), "Name is too long.")
    const account = await readRow(db, "clients", clientId)
    const message = await inviteToAccount(db, actor, { id: clientId, name: String(account.name) }, { email, name })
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
    const clientId = need(parseUuid(fd.get("client_id")), "Pick an account.")
    const account = await readRow(db, "clients", clientId)
    const fields = eventFields(fd)
    const priv = privateFields(fd)
    const who = inviteFields(fd)
    const { data, error } = await db.from("events").insert({ ...fields, client_id: clientId }).select().single()
    dbError(error, "create event")
    const { error: pErr } = await db.from("event_private").insert({ event_id: data.id, ...priv })
    dbError(pErr, "create event_private")
    await writeAudit(db, { actor, action: "insert", table: "events", rowId: data.id, after: { ...data, private: priv } })
    const message = await inviteAfterCreate(db, actor, { id: clientId, name: String(account.name) }, who)
    return { ok: true, message, redirectTo: `/admin/events/${data.id}` }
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

/**
 * Dashboard drag-and-drop / tile stage menu: set one event's stage (audited). Undo calls this again with the
 * stage the tile showed before (the board knows it, normalized, so legacy rows undo cleanly too).
 */
export async function setEventStageAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("event_id")), "Unknown event.")
    const stage = need(parseStage(fd.get("stage")), "Pick a sales stage.")
    const before = await readRow(db, "events", id)
    if (before.sales_stage === stage) return
    const { error } = await db.from("events").update({ sales_stage: stage }).eq("id", id)
    dbError(error, "set stage")
    await writeAudit(db, { actor, action: "update", table: "events", rowId: id, before: { sales_stage: before.sales_stage }, after: { sales_stage: stage } })
  })
}

/** "Archive (lost)": not a stage. Off the dashboard board, still listed under Deals → Archived. `archived=0` restores. */
export async function setDealArchivedAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("event_id")), "Unknown event.")
    const archive = fd.get("archived") !== "0"
    await readRow(db, "events", id)
    const { data: beforePriv } = await db.from("event_private").select("archived_at").eq("event_id", id).maybeSingle()
    const archivedAt = archive ? new Date().toISOString() : null
    const { error } = await db.from("event_private").upsert({ event_id: id, archived_at: archivedAt })
    dbError(error, "archive deal")
    await writeAudit(db, {
      actor, action: "update", table: "event_private", rowId: id,
      before: { archived_at: beforePriv?.archived_at ?? null }, after: { archived_at: archivedAt },
    })
    return { ok: true, message: archive ? "Archived as lost. It's still under Deals → Archived." : "Restored to the board." }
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
    return { ok: true, redirectTo: "/admin/events" }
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
      // 0011 type tag; forms without the field (account To-dos tab) send nothing → no tag.
      kind: valid(parseTodoKind(fd.get("kind")), "Pick a task type."),
    }
    const { data, error } = await db.from("todos").insert(row).select().single()
    dbError(error, "add todo")
    await writeAudit(db, { actor, action: "insert", table: "todos", rowId: data.id, after: data })
  })
}

/** Edit a task from the deal page ⋯ menu: title, client label, owner, due date, type. */
export async function updateTodoAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown to-do.")
    const before = await readRow(db, "todos", id)
    const patch = {
      title: need(requiredText(fd.get("title"), 300), "Enter a to-do."),
      client_label: valid(optionalText(fd.get("client_label"), 300), "Client label is too long."),
      owner: need(parseTodoOwner(fd.get("owner")), "Pick who owns it."),
      due: valid(optionalDate(fd.get("due")), "Enter a valid due date."),
      kind: valid(parseTodoKind(fd.get("kind")), "Pick a task type."),
    }
    const { data, error } = await db.from("todos").update(patch).eq("id", id).select().single()
    dbError(error, "update todo")
    await writeAudit(db, { actor, action: "update", table: "todos", rowId: id, before, after: data })
  })
}

/** One-line "Now" note on the deal page (0011). Client-visible (client event page, phase 4). Blank clears it. */
export async function setNowNoteAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("event_id")), "Unknown event.")
    const note = valid(optionalText(fd.get("now_note"), 140), "Keep the Now note to 140 characters.")
    const before = await readRow(db, "events", id)
    if ((before.now_note ?? null) === note) return
    const { error } = await db.from("events").update({ now_note: note }).eq("id", id)
    dbError(error, "set now note")
    await writeAudit(db, { actor, action: "update", table: "events", rowId: id, before: { now_note: before.now_note ?? null }, after: { now_note: note } })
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
// Stripe Send invoice / Void are below markInstallmentPaidAction.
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
    if (before.status === "invoiced" && before.stripe_invoice_id) return markInvoicedPaidOutOfBand(db, actor, before, patch)
    const { data, error } = await editable(db.from("payment_installments").update(patch), id).select()
    dbError(error, "mark paid")
    if (!data?.length) throw new Reject(LOCKED)
    await writeAudit(db, { actor, action: "update", table: "payment_installments", rowId: id, before: { status: before.status }, after: patch })
    await logActivity(db, String(before.event_id), "payment.received", `Payment received: ${before.label}`)
    return { ok: true, message: `${before.label} marked paid.` }
  })
}

// ---------------------------------------------------------------------------
// Stripe invoices (test mode until promotion). Order matters for Send invoice:
//   customer → draft invoice (send_invoice) → invoice item on THAT draft → finalize (no email yet)
//   → guarded DB update (claims the row) → send (the email). A lost race voids the finalized invoice
//   before any email goes out; a failure before finalize deletes the draft.
// Paid status arrives via the Phase 3 webhook; until then invoiced rows stay "Invoiced".
// ---------------------------------------------------------------------------

type ClientForBilling = { id: string; name: string; stripe_customer_id: string | null }

function stripeClient() {
  return need(getPortalStripe(), "Stripe isn't configured on this server (STRIPE_SECRET_KEY).")
}

/** Stripe errors become admin-visible messages; anything else is rethrown (generic error, logged). */
function rethrowStripe(err: unknown): never {
  const message = stripeErrorMessage(err)
  if (message) throw new Reject(`Stripe: ${message}`)
  throw err
}

/** The client's Stripe customer (created on first invoice), with the bill-to email kept current. */
async function ensureStripeCustomer(db: SupabaseClient, client: ClientForBilling, email: string): Promise<string> {
  const stripe = stripeClient()
  if (client.stripe_customer_id) {
    try {
      const existing = await stripe.customers.retrieve(client.stripe_customer_id)
      if (!existing.deleted) {
        if (existing.email !== email) await stripe.customers.update(existing.id, { email })
        return existing.id
      }
    } catch (err) {
      if (!isStripeMissing(err)) rethrowStripe(err)
      // Deleted in Stripe or created with the other mode's key: make a fresh customer below.
    }
  }
  const created = await stripe.customers.create({ name: client.name, email, metadata: { client_id: client.id } }).catch(rethrowStripe)
  const { error } = await db.from("clients").update({ stripe_customer_id: created.id }).eq("id", client.id)
  dbError(error, "save stripe customer")
  return created.id
}

export async function sendInvoiceAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown installment.")
    const email = need(parseEmail(fd.get("email")), "Enter the client's billing email.")
    const dueDate = need(valid(optionalDate(fd.get("due_date")), "Enter a valid due date."), "Pick a due date before sending the invoice.")
    if (enforceRateLimit({ key: `portal-invoice:${actor}`, limit: 30, windowMs: 60 * 60_000 })) {
      throw new Reject("Too many invoices in the last hour. Try again later.")
    }
    const stripe = stripeClient()
    const inst = await readRow(db, "payment_installments", id)
    if (inst.status !== EDITABLE_STATUS || inst.stripe_invoice_id) throw new Reject("This installment is already invoiced or paid.")
    const { data: eventRow, error: eventError } = await db
      .from("events").select("id, name, client_id, clients!inner(id, name, stripe_customer_id)").eq("id", String(inst.event_id)).maybeSingle()
    dbError(eventError, "read event")
    const event = need(eventRow, "That event no longer exists.")
    const client = event.clients as unknown as ClientForBilling

    // A missing (or changed) due date is saved on the schedule first — still only while the row is editable.
    if (inst.due_date !== dueDate) {
      const { data, error } = await editable(db.from("payment_installments").update({ due_date: dueDate }), id).select()
      dbError(error, "save due date")
      if (!data?.length) throw new Reject(LOCKED)
      await writeAudit(db, { actor, action: "update", table: "payment_installments", rowId: id, before: { due_date: inst.due_date }, after: { due_date: dueDate } })
    }

    const customer = await ensureStripeCustomer(db, client, email)
    const label = String(inst.label)
    const metadata = { event_id: event.id, installment_id: id }
    const draft = await stripe.invoices.create({
      customer,
      collection_method: "send_invoice",
      days_until_due: invoiceDaysUntilDue(dueDate, todayInPortalTz()),
      auto_advance: false,
      currency: "usd",
      pending_invoice_items_behavior: "exclude",
      payment_settings: { payment_method_types: ["card", "us_bank_account"] },
      description: `${event.name} — ${label}`.slice(0, 500),
      metadata,
    }).catch(rethrowStripe)

    let invoice: Stripe.Invoice
    try {
      await stripe.invoiceItems.create({
        customer, invoice: draft.id, amount: Number(inst.amount_cents), currency: "usd", description: label, metadata,
      })
      invoice = await stripe.invoices.finalizeInvoice(draft.id, { auto_advance: false })
    } catch (err) {
      await stripe.invoices.del(draft.id).catch((e) => console.error("[portal admin] draft invoice cleanup failed", stripeErrorMessage(e) ?? e))
      rethrowStripe(err)
    }

    const patch = {
      status: "invoiced", method: "stripe", stripe_invoice_id: invoice.id, livemode: invoice.livemode,
      hosted_invoice_url: invoice.hosted_invoice_url ?? null, invoice_pdf_url: invoice.invoice_pdf ?? null,
      // Stripe's due date (Pacific day) is what the Due column and overdue use while invoiced (migration 0006).
      invoice_due_date: invoice.due_date ? todayInPortalTz(new Date(invoice.due_date * 1000)) : null,
    }
    const { data: claimed, error: claimError } = await editable(db.from("payment_installments").update(patch), id).select()
    if (claimError || !claimed?.length) {
      // Someone else invoiced/paid/changed it meanwhile: void ours before any email goes out.
      await stripe.invoices.voidInvoice(invoice.id).catch((e) => console.error("[portal admin] void after lost race failed", stripeErrorMessage(e) ?? e))
      dbError(claimError, "save invoice")
      throw new Reject(LOCKED)
    }
    await writeAudit(db, { actor, action: "update", table: "payment_installments", rowId: id, before: { status: inst.status }, after: patch })

    let message = `Invoice sent to ${email}${stripeMode() === "test" ? " (Stripe test mode: no real email or charge)" : ""}.`
    try {
      await stripe.invoices.sendInvoice(invoice.id)
      await logActivity(db, event.id, "invoice.sent", `Invoice sent: ${label}`)
    } catch (err) {
      console.error("[portal admin] invoice email failed", stripeErrorMessage(err) ?? err)
      message = "Invoice created, but Stripe couldn't email it. Open Invoice ↗ and send it from Stripe."
    }
    return { ok: true, message }
  })
}

/**
 * Mark paid (Zelle / check / other) on an INVOICED installment (owner, 2026-12-06). Stripe first: the invoice is
 * marked "paid out of band", which closes its hosted Pay link so the client can't also pay it there; refused if
 * Stripe already shows it paid (a real Stripe payment — the webhook records it). Then the row: still invoiced →
 * paid + activity; if the webhook's invoice.paid (from the out-of-band payment) landed first, the row is already
 * paid by "stripe" with this invoice id → corrected to the manual method, no second activity entry.
 */
async function markInvoicedPaidOutOfBand(
  db: SupabaseClient, actor: string, inst: Record<string, unknown>,
  patch: { status: string; method: string; paid_at: string; amount_paid_cents: number },
): Promise<AdminResult> {
  const id = String(inst.id)
  const invoiceId = String(inst.stripe_invoice_id)
  const mode = stripeMode()
  if (mode && (mode === "live") !== Boolean(inst.livemode)) {
    throw new Reject(`This invoice was created in Stripe ${inst.livemode ? "live" : "test"} mode; this server uses ${mode} mode.`)
  }
  const stripe = stripeClient()
  try {
    const current = await stripe.invoices.retrieve(invoiceId)
    if (current.status === "paid") throw new Reject("Stripe already shows this invoice as paid. It will show as Paid here shortly; don't record it again.")
    if (current.status !== "open") throw new Reject(`Stripe shows this invoice as ${current.status}. Reload and check it.`)
    await stripe.invoices.pay(invoiceId, { paid_out_of_band: true })
  } catch (err) {
    if (err instanceof Reject) throw err
    rethrowStripe(err)
  }
  const row = () => db.from("payment_installments").update(patch).eq("id", id).eq("stripe_invoice_id", invoiceId)
  const first = await row().eq("status", "invoiced").select()
  dbError(first.error, "mark paid")
  let logged = false
  if (first.data?.length) {
    await logActivity(db, String(inst.event_id), "payment.received", `Payment received: ${inst.label}`)
    logged = true
  } else {
    const fixed = await row().eq("status", "paid").eq("method", "stripe").select()
    dbError(fixed.error, "mark paid")
    if (!fixed.data?.length) throw new Reject("This installment changed in the meantime. Reload and check it.")
  }
  await writeAudit(db, {
    actor, action: "update", table: "payment_installments", rowId: id,
    before: { status: "invoiced" }, after: { ...patch, stripe: "paid_out_of_band", activity: logged },
  })
  return { ok: true, message: `${inst.label} marked paid. The Stripe invoice is closed (paid outside Stripe).` }
}

export async function voidInvoiceAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const id = need(parseUuid(fd.get("id")), "Unknown installment.")
    const inst = await readRow(db, "payment_installments", id)
    const invoiceId = inst.stripe_invoice_id ? String(inst.stripe_invoice_id) : null
    if (inst.status === EDITABLE_STATUS && !invoiceId) {
      // Never invoiced: void locally (kept on the schedule as Void, out of the balance). Same DB guard as edit/delete.
      const { data, error } = await editable(db.from("payment_installments").update({ status: "void" }), id).select()
      dbError(error, "void installment")
      if (!data?.length) throw new Reject(LOCKED)
      await writeAudit(db, { actor, action: "update", table: "payment_installments", rowId: id, before: { status: inst.status }, after: { status: "void" } })
      await logActivity(db, String(inst.event_id), "installment.changed", `Installment voided: ${inst.label}`)
      return { ok: true, message: `${inst.label} voided.` }
    }
    if (inst.status !== "invoiced" || !invoiceId) throw new Reject("Paid or voided installments can't be voided.")
    const mode = stripeMode()
    if (mode && (mode === "live") !== Boolean(inst.livemode)) {
      throw new Reject(`This invoice was created in Stripe ${inst.livemode ? "live" : "test"} mode; this server uses ${mode} mode.`)
    }
    const stripe = stripeClient()
    try {
      const current = await stripe.invoices.retrieve(invoiceId)
      if (current.status === "paid") throw new Reject("Stripe shows this invoice as paid, so it can't be voided. Refund it in Stripe instead.")
      if (current.status !== "void") await stripe.invoices.voidInvoice(invoiceId)
    } catch (err) {
      if (err instanceof Reject) throw err
      rethrowStripe(err)
    }
    const { data, error } = await db.from("payment_installments").update({ status: "void" })
      .eq("id", id).eq("status", "invoiced").eq("stripe_invoice_id", invoiceId).select()
    dbError(error, "void installment")
    if (!data?.length) throw new Reject("This installment changed in the meantime. Reload and check it.")
    await writeAudit(db, { actor, action: "update", table: "payment_installments", rowId: id, before: { status: "invoiced" }, after: { status: "void" } })
    await logActivity(db, String(inst.event_id), "invoice.voided", `Invoice voided: ${inst.label}`)
    return { ok: true, message: `Invoice for ${inst.label} voided.` }
  })
}

// ---------------------------------------------------------------------------
// Signed contract upload (PDF) → client-docs/{client_id}/agreement/{event_id}-signed-{ts}.pdf.
// Step 1 hands the browser a one-time signed upload URL; step 2 checks the stored object and marks the
// event's contract signed. The bucket is private; nothing here is client-readable yet (Phase 4).
// ---------------------------------------------------------------------------

const CONTRACT_BUCKET = "client-docs"

async function readEventForContract(db: SupabaseClient, eventId: string) {
  const { data, error } = await db.from("events").select("id, name, client_id, contract_status, signed_at, signed_contract_path").eq("id", eventId).maybeSingle()
  dbError(error, "read event")
  return need(data, "That event no longer exists.")
}

// The "Signed on" day lives only in events.signed_at. activity_log is insert-only: the client timeline shows its
// "Contract signed" entry on signed_at's day (timelineDays), so a date change never edits the log.
const SIGNED_ON_ERROR = "Enter the date the contract was signed (not in the future)."

export async function createContractUploadAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { db } = await admin()
    need(parseSignedOn(fd.get("signed_on"), todayInPortalTz()), SIGNED_ON_ERROR)
    const event = await readEventForContract(db, need(parseUuid(fd.get("event_id")), "Unknown event."))
    const path = `${event.client_id}/agreement/${event.id}-signed-${Date.now()}.pdf`
    const { data, error } = await db.storage.from(CONTRACT_BUCKET).createSignedUploadUrl(path)
    dbError(error, "create upload url")
    const ticket = need(data, "Couldn't start the upload. Try again.")
    return { ok: true, upload: { path: ticket.path, token: ticket.token } }
  })
}

export async function confirmContractUploadAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const event = await readEventForContract(db, need(parseUuid(fd.get("event_id")), "Unknown event."))
    const signedOn = need(parseSignedOn(fd.get("signed_on"), todayInPortalTz()), SIGNED_ON_ERROR)
    const path = String(fd.get("path") ?? "")
    const folder = `${event.client_id}/agreement`
    const name = path.slice(folder.length + 1)
    if (!path.startsWith(`${folder}/`) || !new RegExp(`^${event.id}-signed-\\d{10,16}\\.pdf$`).test(name)) {
      throw new Reject("That upload doesn't belong to this event.")
    }
    const { data: listed, error: listError } = await db.storage.from(CONTRACT_BUCKET).list(folder, { search: name, limit: 10 })
    dbError(listError, "check upload")
    const object = need(listed?.find((o) => o.name === name), "The upload didn't finish. Try again.")
    if (object.metadata?.mimetype !== "application/pdf") {
      await db.storage.from(CONTRACT_BUCKET).remove([path])
      throw new Reject("The signed contract must be a PDF.")
    }
    const patch = { contract_status: "signed", signed_at: signedAtForDay(signedOn), signed_contract_path: path }
    const { error } = await db.from("events").update(patch).eq("id", event.id)
    dbError(error, "mark contract signed")
    await writeAudit(db, {
      actor, action: "update", table: "events", rowId: event.id,
      before: { contract_status: event.contract_status, signed_at: event.signed_at, signed_contract_path: event.signed_contract_path }, after: patch,
    })
    if (event.contract_status !== "signed") await logActivity(db, event.id, "contract.signed", "Contract signed")
    return { ok: true, message: `Signed contract saved (signed ${formatDate(signedOn)}).` }
  })
}

/** Change the "Signed on" date of an already signed contract (no re-upload). */
export async function setContractSignedDateAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const eventId = need(parseUuid(fd.get("event_id")), "Unknown event.")
    const signedOn = need(parseSignedOn(fd.get("signed_on"), todayInPortalTz()), SIGNED_ON_ERROR)
    const event = await readEventForContract(db, eventId)
    const signedAt = signedAtForDay(signedOn)
    const { data, error } = await db.from("events").update({ signed_at: signedAt }).eq("id", eventId).eq("contract_status", "signed").select("id")
    dbError(error, "set signed date")
    if (!data?.length) throw new Reject("Upload the signed PDF first; the date is set with it.")
    await writeAudit(db, { actor, action: "update", table: "events", rowId: eventId, before: { signed_at: event.signed_at }, after: { signed_at: signedAt } })
    return { ok: true, message: `Signed date set to ${formatDate(signedOn)}.` }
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
    await markRead(db, clientId)
  })
}

/** Inbox unread state (admin_thread_reads, 0009). Bookkeeping only: not audited, never blocks. */
async function markRead(db: SupabaseClient, clientId: string) {
  const { error } = await db.from("admin_thread_reads").upsert({ client_id: clientId, last_read_at: new Date().toISOString() })
  if (error) console.error(`[portal admin] mark thread read: ${error.message}`)
}

/** Called once when the admin opens a conversation (client component on mount, never during render/prefetch). */
export async function markThreadReadAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { db } = await admin()
    await markRead(db, need(parseUuid(fd.get("client_id")), "Unknown client."))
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

/**
 * Zelle option on /client (0008): recipient (email or US phone), name on the account, client note, and
 * "Hide Zelle above $X" (blank = off). A blank recipient turns the Zelle option off everywhere.
 */
export async function setZelleSettingsAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const zelle = valid(parseZelleRecipient(fd.get("zelle")), "Zelle recipient must be an email address or a 10-digit US phone number.")
    const zelle_name = valid(optionalText(fd.get("zelle_name"), 120), "Name is too long.")
    const note = valid(optionalText(fd.get("note"), 400), "Note is too long (400 characters max).")
    const rawMax = String(fd.get("zelle_max") ?? "").trim()
    const zelle_max_cents = rawMax ? need(valid(parseAmountCents(rawMax), "Hide-above amount must be a dollar amount above $0."), "Enter an amount.") : null
    const patch = { zelle, zelle_name, note, zelle_max_cents }
    const { error } = await db.from("payment_settings").update(patch).eq("id", true)
    dbError(error, "update zelle settings")
    await writeAudit(db, { actor, action: "update", table: "payment_settings", rowId: "true", after: patch })
    return { ok: true, message: zelle ? "Zelle settings saved." : "Zelle is off: clients see only Pay now." }
  })
}

export async function setShowPricesAction(fd: FormData): Promise<AdminResult> {
  return run(async () => {
    const { actor, db } = await admin()
    const show = parseBool(fd.get("show_prices"))
    const { error } = await db.from("portal_settings").update({ show_prices: show }).eq("id", true)
    dbError(error, "update settings")
    await writeAudit(db, { actor, action: "update", table: "portal_settings", rowId: "true", after: { show_prices: show } })
  })
}
