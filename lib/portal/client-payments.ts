/**
 * Client view of Stripe payments + event status (Phase 4, owner spec 2026-12-05). Pure helpers, no I/O.
 * Input rows come from the client-safe views (`client_events`, `client_installments`, `client_payment_summary`);
 * `client_installments.due_date` is already the effective date (Stripe's invoice due date while invoiced).
 */
import type {
  ActivityRow, ClientEventRow, ClientInstallmentRow, ClientZelleSettings, InstallmentDisplayStatus, PaymentSummaryRow,
} from "@/lib/portal/types"
import { daysUntil, safeHttpsUrl, todayInPortalTz } from "@/lib/portal/view-model"

/** Calendar day (Pacific) of a timestamp. */
export const pacificDay = (iso: string) => todayInPortalTz(new Date(iso))

/** "Jan 15"; "Jan 15, 2028" when more than ~10 months away (either direction). */
export function dayLabel(date: string, today: string): string {
  const [y, m, d] = date.split("-").map(Number)
  const base = new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
  const gap = daysUntil(date, today)
  return gap != null && Math.abs(gap) > 300 ? `${base}, ${y}` : base
}

const OPEN: InstallmentDisplayStatus[] = ["scheduled", "invoiced", "overdue"]
export const isOpen = (i: Pick<ClientInstallmentRow, "display_status">) => OPEN.includes(i.display_status)

/** Zelle settings as /client reads them. */
export type { ClientZelleSettings }

export type ZelleOption = { recipient: string; name: string | null; memo: string; note: string | null }

/**
 * "Or pay by Zelle" under an unpaid installment (owner, 2026-12-06): Stripe Pay now stays primary. Shown only when a
 * recipient is set and the amount is within the admin's "Hide Zelle above $X" limit. Memo = event name — label.
 */
export function zelleOption(
  row: Pick<ClientInstallmentRow, "display_status" | "amount_cents" | "label">,
  settings: ClientZelleSettings | null,
  eventName: string,
): ZelleOption | null {
  const recipient = settings?.zelle?.trim()
  if (!recipient || !isOpen(row)) return null
  if (settings?.zelle_max_cents != null && row.amount_cents > Number(settings.zelle_max_cents)) return null
  return {
    recipient,
    name: settings?.zelle_name?.trim() || null,
    memo: `${eventName} — ${row.label}`,
    note: settings?.note?.trim() || null,
  }
}

/** Earliest due first; an undated paid row sorts by its paid day; undated open rows last; then id (stable). */
export function sortClientInstallments<T extends Pick<ClientInstallmentRow, "id" | "due_date" | "paid_at">>(rows: T[]): T[] {
  const key = (r: T) => r.due_date ?? (r.paid_at ? pacificDay(r.paid_at) : "9999")
  return [...rows].sort((a, b) => key(a).localeCompare(key(b)) || a.id.localeCompare(b.id))
}

export type StripState = "done" | "current" | "future"
export type StripSegment = { key: "signed" | "deposit" | "payments" | "event"; label: string; state: StripState; date?: string }

type EventFields = Pick<ClientEventRow, "date" | "contract_status"> & Partial<Pick<ClientEventRow, "signed_at">>
type SummaryFields = Pick<PaymentSummaryRow, "total_contracted_cents" | "balance_cents">

/** Signed · Deposit · Payments · Event. Completed = done; the first not-completed = current; the rest future.
 * A done Signed segment carries the contract's "Signed on" day (events.signed_at, set by the admin). */
export function progressStrip(event: EventFields, rows: ClientInstallmentRow[], summary: SummaryFields | null, today: string): StripSegment[] {
  const sorted = sortClientInstallments(rows)
  const done = {
    signed: event.contract_status === "signed",
    deposit: sorted[0]?.display_status === "paid",
    payments: !!summary && summary.total_contracted_cents > 0 && summary.balance_cents <= 0,
    event: !!event.date && event.date < today,
  }
  const labels = { signed: "Signed", deposit: "Deposit", payments: "Payments", event: "Event" } as const
  let currentSeen = false
  return (["signed", "deposit", "payments", "event"] as const).map((key) => {
    if (key === "signed" && done.signed && event.signed_at) {
      return { key, label: labels[key], state: "done" as const, date: dayLabel(pacificDay(event.signed_at), today) }
    }
    if (done[key]) return { key, label: labels[key], state: "done" as const }
    const state: StripState = currentSeen ? "future" : "current"
    currentSeen = true
    return { key, label: labels[key], state }
  })
}

/**
 * Timeline entries with the Pacific day to show, newest first. activity_log is insert-only, so a "Contract
 * signed" entry keeps its insert time; it is shown (and ordered) on the contract's "Signed on" day instead.
 */
export function timelineDays<T extends Pick<ActivityRow, "type" | "created_at">>(activity: T[], signedAt: string | null | undefined) {
  return activity
    .map((a, i) => ({ a, i, day: a.type === "contract.signed" && signedAt ? pacificDay(signedAt) : pacificDay(a.created_at) }))
    .sort((x, y) => (x.day === y.day ? x.i - y.i : x.day < y.day ? 1 : -1))
    .map(({ a, day }) => ({ ...a, day }))
}

/** `kind` picks the box label: "Next payment" for payment steps, "Next step" for the contract. */
export type NextStep = { kind: "contract" | "payment"; text: string; href?: string; linkLabel?: string; late?: boolean }

/**
 * The one thing the client should do or expect next. An unsigned contract comes first; then the next open
 * installment (its own label from the data — never a hard-coded "final payment"); a Pay link only when there
 * is a Stripe invoice to pay.
 */
export function nextStep(event: EventFields, rows: ClientInstallmentRow[], today: string): NextStep {
  // No e-sign in the portal (owner, 2026-12-05): the producer sends the contract; no sign call to action here.
  if (event.contract_status === "draft") return { kind: "contract", text: "Your contract is being prepared" }
  if (event.contract_status === "sent") return { kind: "contract", text: "Contract awaiting signature — your producer will send it" }
  const sorted = sortClientInstallments(rows)
  const next = sorted.find(isOpen)
  if (next) {
    const pay = safeHttpsUrl(next.pay_url)
    const due = next.due_date ? dayLabel(next.due_date, today) : null
    if (pay) {
      const late = next.display_status === "overdue"
      return {
        kind: "payment", text: due ? `${next.label} ${late ? "was due" : "due"} ${due}` : `${next.label} is ready to pay`,
        href: pay, linkLabel: "Pay", late,
      }
    }
    return { kind: "payment", text: due ? `${next.label}: invoice coming before ${due}` : `${next.label}: invoice coming soon` }
  }
  if (sorted.length) {
    return { kind: "payment", text: event.date && event.date >= today ? `Paid in full — see you ${dayLabel(event.date, today)}` : "Paid in full — thank you" }
  }
  return { kind: "payment", text: "Your payment schedule is on its way" }
}

export const CLIENT_STATUS: Record<InstallmentDisplayStatus, { label: string; tone: "" | "ok" | "late" | "dim" }> = {
  scheduled: { label: "Scheduled", tone: "dim" },
  invoiced: { label: "Due", tone: "" },
  overdue: { label: "Overdue", tone: "late" },
  paid: { label: "Paid", tone: "ok" },
  refunded: { label: "Refunded", tone: "dim" },
}

export const cents = (n: number) => `$${(n / 100).toLocaleString("en-US", { minimumFractionDigits: n % 100 ? 2 : 0, maximumFractionDigits: 2 })}`
