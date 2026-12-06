import type {
  InstallmentDisplayStatus, InstallmentStatus, PaymentInstallmentRow, PaymentMethod, PaymentSummaryRow,
} from "@/lib/portal/types"

/**
 * Admin payment-schedule helpers (pure; unit-tested). Stored statuses come from migration 0005.
 * "Overdue" is derived with the same rule as the SQL views: scheduled|invoiced AND due before today
 * (Pacific). Totals and deal badges come from `event_payment_summary` (Postgres is the source of truth).
 */

const MAX_CENTS = 10_000_000_000 // $100M sanity cap

/** "$6,340" / "6340.5" → cents. Blank → null; invalid, zero or negative → undefined. */
export function parseAmountCents(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== "string") return undefined
  const clean = value.replace(/[$,\s]/g, "")
  if (!clean) return null
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return undefined
  const [whole, frac = ""] = clean.split(".")
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"))
  return cents > 0 && cents <= MAX_CENTS ? cents : undefined
}

export function formatCents(cents: number | string | null | undefined): string {
  const n = Number(cents ?? 0)
  const dollars = (Number.isFinite(n) ? n : 0) / 100
  const whole = Number.isInteger(dollars)
  return `$${dollars.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`
}

/** Cents → the editor's input value ("6340" / "6340.50"). */
export const centsToInput = (cents: number | string) => {
  const n = Number(cents)
  return n % 100 ? (n / 100).toFixed(2) : String(n / 100)
}

type DueFields = { due_date: string | null; status?: PaymentInstallmentRow["status"]; invoice_due_date?: string | null }

/**
 * The date that counts (owner, 2026-12-05; same expression as migration 0006): while invoiced, the Stripe invoice's
 * due date; otherwise the scheduled due date. The scheduled date stays visible in the ⋯ details ("Originally due …").
 */
export function effectiveDueDate(i: DueFields): string | null {
  return i.status === "invoiced" && i.invoice_due_date ? i.invoice_due_date : i.due_date
}

export function installmentDisplayStatus(
  i: Pick<PaymentInstallmentRow, "status" | "due_date"> & { invoice_due_date?: string | null }, today: string,
): InstallmentDisplayStatus | "void" {
  const due = effectiveDueDate(i)
  if ((i.status === "scheduled" || i.status === "invoiced") && due && due < today) return "overdue"
  return i.status
}

export const STATUS_LABEL: Record<InstallmentDisplayStatus | "void", string> = {
  scheduled: "Scheduled", invoiced: "Invoiced", paid: "Paid", overdue: "Overdue", void: "Void", refunded: "Refunded",
}

/** Spec: invoiced or paid installments are locked (no edit/delete). Anything already on Stripe is locked too. */
export function isLocked(i: Pick<PaymentInstallmentRow, "status" | "stripe_invoice_id">): boolean {
  return i.status !== "scheduled" || i.stripe_invoice_id !== null
}

/** Statuses an installment may still be edited / deleted / marked paid from (DB-side guard uses the same). */
export const EDITABLE_STATUS: InstallmentStatus = "scheduled"

export const MANUAL_METHODS = ["check", "zelle", "other"] as const satisfies readonly PaymentMethod[]
export type ManualMethod = (typeof MANUAL_METHODS)[number]
export const METHOD_LABEL: Record<PaymentMethod, string> = { stripe: "Stripe", check: "Check", zelle: "Zelle", other: "Other" }
export const parseManualMethod = (v: unknown): ManualMethod | null =>
  typeof v === "string" && (MANUAL_METHODS as readonly string[]).includes(v) ? (v as ManualMethod) : null

export type DealBadge = { kind: "paid" | "due" | "overdue"; label: string }

/** Deals-list badge: Overdue beats Balance due; Paid in full needs a contract total and no balance. */
export function dealBadge(
  s: Pick<PaymentSummaryRow, "total_contracted_cents" | "balance_cents" | "has_overdue" | "installment_count"> | null | undefined,
): DealBadge | null {
  if (!s || !s.installment_count || Number(s.total_contracted_cents) <= 0) return null
  if (s.has_overdue) return { kind: "overdue", label: "Overdue" }
  if (Number(s.balance_cents) <= 0) return { kind: "paid", label: "Paid in full" }
  return { kind: "due", label: "Balance due" }
}

/** Stored timestamp for a manual payment date: 20:00Z (noon/1pm Pacific) so the Pacific calendar date never shifts. */
export const paidAtFromDate = (date: string) => `${date}T20:00:00Z`

/**
 * Earliest effective due date first (an undated paid row sorts by its paid day); undated last; then creation
 * order, then id, so rows with identical timestamps (legacy copies) never swap places between page loads.
 */
export function sortInstallments<T extends DueFields & { created_at: string; id?: string; paid_at?: string | null }>(rows: T[]): T[] {
  const key = (r: T) => effectiveDueDate(r) ?? r.paid_at?.slice(0, 10) ?? "9999"
  return [...rows].sort((a, b) =>
    key(a).localeCompare(key(b)) || a.created_at.localeCompare(b.created_at) || (a.id ?? "").localeCompare(b.id ?? ""))
}

/** Admin-wide grouping (Payments page). Void rows are left out. */
export function installmentGroups<T extends Pick<PaymentInstallmentRow, "status" | "due_date" | "created_at"> & { invoice_due_date?: string | null }>(
  rows: T[], today: string,
) {
  const live = sortInstallments(rows.filter((r) => r.status !== "void"))
  const open = live.filter((r) => r.status === "scheduled" || r.status === "invoiced")
  return {
    overdue: open.filter((r) => installmentDisplayStatus(r, today) === "overdue"),
    upcoming: open.filter((r) => installmentDisplayStatus(r, today) !== "overdue"),
    paid: live.filter((r) => r.status === "paid" || r.status === "refunded"),
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/**
 * Compact date for the 72px due column: "Jan 15". The 2-digit year is added ("Jan ’28") only when the date is more
 * than ~11 months from today, where the month alone would be ambiguous. Blank → "TBD". UTC date math only.
 */
export function shortDate(date: string | null | undefined, today: string): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "TBD"
  const [y, m, d] = date.split("-").map(Number)
  const [ty, tm, td] = today.split("-").map(Number)
  const days = Math.abs(Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86_400_000
  return days <= 330 ? `${MONTHS[m - 1]} ${d}` : `${MONTHS[m - 1]} ’${String(y).slice(2)}`
}

/** The next unpaid installment (earliest due; undated last) — the only row that gets the action button. */
export function nextUnpaid<T extends Pick<PaymentInstallmentRow, "status" | "due_date" | "created_at"> & { invoice_due_date?: string | null }>(
  rows: T[],
): T | null {
  return sortInstallments(rows.filter((r) => r.status === "scheduled" || r.status === "invoiced"))[0] ?? null
}

/** New invoice for an installment whose due date has already passed: due this many days after sending. */
export const OVERDUE_INVOICE_DAYS = 7

/**
 * Stripe `days_until_due` for Send invoice (owner, 2026-12-05): days from today (Pacific) to the installment's due
 * date; a due date already in the past → 7 days (the stored due date is unchanged); due today → 1 day (minimum).
 */
export function invoiceDaysUntilDue(dueDate: string, today: string): number {
  const days = Math.round((Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  if (!Number.isFinite(days)) throw new Error("invalid date")
  return days < 0 ? OVERDUE_INVOICE_DAYS : Math.max(1, days)
}

/** Sum of amounts (cents) — e.g. a group subtotal. */
export const sumCents = (rows: Pick<PaymentInstallmentRow, "amount_cents">[]) => rows.reduce((s, r) => s + Number(r.amount_cents), 0)
