import Link from "next/link"
import type { ReactNode } from "react"
import { ActionForm, MenuDialog, SheetForm } from "@/components/portal/admin/action-form"
import {
  addInstallmentAction, deleteInstallmentAction, markInstallmentPaidAction, sendInvoiceAction, updateInstallmentAction, voidInvoiceAction,
} from "@/app/admin/(authed)/(portal)/actions"
import { stripeMode } from "@/lib/portal/stripe"
import type { AdminInstallment } from "@/lib/portal/admin/data"
import {
  MANUAL_METHODS, METHOD_LABEL, STATUS_LABEL, centsToInput, dealBadge, effectiveDueDate, formatCents, installmentDisplayStatus, isLocked, nextUnpaid,
  shortDate, sortInstallments, type DealBadge,
} from "@/lib/portal/admin/payments"
import type { PaymentSummaryRow } from "@/lib/portal/types"
import { formatDate, safeHttpsUrl, todayInPortalTz } from "@/lib/portal/view-model"

/** Timestamp → its calendar day in the portal's time zone (Stripe paid_at is a real UTC instant). */
const pacificDay = (iso: string) => todayInPortalTz(new Date(iso))

/**
 * Admin payment schedule — condensed layout (owner, 2026-12-05). One shared 4-column grid for event rows and
 * installment rows: [name: flexible] [collected/amount: 128px, right] [due: 72px, right] [status/action: 104px,
 * centered], 16px gap; 56px event rows, 40px installment rows indented 16px, tabular numbers (CSS `.pg`).
 * Only the next unpaid installment gets the action (Send invoice → once invoiced "Invoice ↗"); every other row shows
 * its status. Edit / Mark paid / Delete (and invoice links + Void) live in each row's "⋯" menu. Pay links are
 * client-side only. SERVER component (reads the Stripe mode); never import it from a "use client" file.
 * Totals come from event_payment_summary; lock rules from lib/portal/admin/payments.
 */

type Summary = Pick<
  PaymentSummaryRow, "total_contracted_cents" | "total_paid_cents" | "balance_cents" | "next_due_date" | "next_due_amount_cents" | "has_overdue" | "installment_count"
>

const STATUS_TONE: Record<string, string> = { paid: "ok", refunded: "dim", invoiced: "g", overdue: "bad", scheduled: "dim", void: "dim" }
const BADGE_TONE: Record<DealBadge["kind"], string> = { paid: "ok", due: "g", overdue: "bad" }

export function DealBadgePill({ badge }: { badge: DealBadge | null }) {
  if (!badge) return null
  return <span className={`pg-st ${BADGE_TONE[badge.kind]}`} data-admin-deal-badge={badge.kind}>{badge.label}</span>
}

/**
 * Single summary line (replaces the stat cards): "Contracted $9,500 · Paid $3,160 · Balance $6,340 · Overdue 1".
 * Each "label value" pair is unbreakable (`.pair`); the line may only wrap at the separators.
 */
export function SummaryLine({ items }: { items: [string, string, ("bad" | "gold")?][] }) {
  return (
    <p className="psline" data-admin-payment-summary>
      {items.map(([label, value, tone], i) => (
        <span key={label}>
          {/* NBSP before the dot keeps it on the line of the previous pair; wraps happen after "· ". */}
          {i ? <span className="sep" aria-hidden>{" · "}</span> : null}
          <span className="pair">{label} <b className={tone}>{value}</b></span>
        </span>
      ))}
    </p>
  )
}

/** Summary pairs. "Contracted" everywhere (owner, 2026-12-05). */
export function summaryItems(s: Pick<Summary, "total_contracted_cents" | "total_paid_cents" | "balance_cents">, overdue = 0) {
  const items: [string, string, ("bad" | "gold")?][] = [
    ["Contracted", formatCents(s.total_contracted_cents)], ["Paid", formatCents(s.total_paid_cents)], ["Balance", formatCents(s.balance_cents), "gold"],
  ]
  if (overdue) items.push(["Overdue", String(overdue), "bad"])
  return items
}

/** The grid wrapper with its column header. `withEvents` = event rows present (/admin/payments). */
export function PaymentGrid({ children, testId, withEvents = false }: { children: ReactNode; testId?: string; withEvents?: boolean }) {
  return (
    <div className="pg" role="table" aria-label="Payment schedule" data-admin-payment-grid={testId}>
      <div className="pg-r pg-h" role="row">
        <span role="columnheader">{withEvents ? "Event · installment" : "Installment"}</span>
        <span role="columnheader" className="pg-a">Collected / amt</span>
        <span role="columnheader" className="pg-d">Due</span>
        <span role="columnheader" className="pg-s">Status</span>
      </div>
      {children}
    </div>
  )
}

/** 56px event row: name (+ sub), collected / contract, next due, deal badge. */
export function EventPayRow({ eventId, name, sub, href, summary, today }: {
  eventId: string; name: string; sub?: string; href?: string; summary: Summary | null | undefined; today: string
}) {
  const s = summary
  return (
    <div className="pg-r ev" role="row" data-admin-payment-event={eventId}>
      <span className="pg-n" role="cell">
        <span className="t">
          {href ? <Link href={href}>{name}</Link> : name}
          {sub ? <small>{sub}</small> : null}
        </span>
      </span>
      <span className="pg-a" role="cell">
        {s && s.installment_count ? <>{formatCents(s.total_paid_cents)}<span className="of"> / {formatCents(s.total_contracted_cents)}</span></> : "—"}
      </span>
      <span className={`pg-d${s?.has_overdue ? " bad" : ""}`} role="cell">
        {s?.next_due_amount_cents != null ? shortDate(s.next_due_date, today) : "—"}
      </span>
      <span className="pg-s" role="cell"><DealBadgePill badge={dealBadge(s)} /></span>
    </div>
  )
}

function InstallmentFields({ i }: { i?: AdminInstallment }) {
  return (
    <>
      <label>Label<input name="label" required maxLength={80} placeholder="Deposit" defaultValue={i?.label ?? ""} /></label>
      <div className="grid2" style={{ gap: 12 }}>
        <label>Amount ($)<input name="amount" required inputMode="decimal" placeholder="2,500" defaultValue={i ? centsToInput(i.amount_cents) : ""} /></label>
        <label>Due date<input name="due_date" type="date" defaultValue={i?.due_date ?? ""} /></label>
      </div>
    </>
  )
}

/**
 * Mark paid by check / Zelle / other. On an invoiced row it also marks the Stripe invoice "paid outside Stripe",
 * which closes its Pay link so the client can't pay twice (owner, 2026-12-06: Zelle offered under Pay now).
 */
function MarkPaidForm({ i, today }: { i: AdminInstallment; today: string }) {
  const invoiced = i.status === "invoiced" && !!i.stripe_invoice_id
  return (
    <>
      <h3 className="mh">Mark paid (check / Zelle)</h3>
      <ActionForm action={markInstallmentPaidAction} submitLabel="Mark paid" testId={`mark-paid-${i.id}`} resetOnOk={false} closeDialogOnOk>
        <input type="hidden" name="id" value={i.id} />
        <label>Paid by<select name="method" required defaultValue={invoiced ? "zelle" : "check"}>{MANUAL_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}</select></label>
        <div className="grid2" style={{ gap: 12 }}>
          <label>Date received<input name="paid_on" type="date" required defaultValue={today} max={today} /></label>
          <label>Amount received ($)<input name="amount" required inputMode="decimal" defaultValue={centsToInput(i.amount_cents)} /></label>
        </div>
        <p className="note" style={{ margin: 0 }} data-admin-markpaid-note>
          {invoiced
            ? <>Also marks the Stripe invoice paid outside Stripe, so its Pay link closes. No charge.</>
            : <>No Stripe charge.</>} The client sees &ldquo;Payment received: {i.label}&rdquo; on their timeline.
        </p>
      </ActionForm>
    </>
  )
}

/** Everything that doesn't fit a 40px row: details, invoice links, Edit / Mark paid / Void / Delete. */
function RowMenu({ i, today }: { i: AdminInstallment; today: string }) {
  const locked = isLocked(i)
  const invoiceUrl = safeHttpsUrl(i.hosted_invoice_url)
  const pdfUrl = safeHttpsUrl(i.invoice_pdf_url)
  const paid = i.status === "paid" || i.status === "refunded"
  if (locked && !invoiceUrl && !pdfUrl && !paid) return null
  const due = effectiveDueDate(i)
  // Invoiced with a Stripe due date that differs from the schedule: keep the original visible here (owner, 2026-12-05).
  const original = i.status === "invoiced" && i.invoice_due_date && i.due_date && i.due_date !== i.invoice_due_date ? i.due_date : null
  return (
    <MenuDialog title={i.label} ariaLabel={`More for ${i.label}`} testId={`installment-menu-${i.id}`}>
      <p className="note" style={{ margin: 0 }}>
        {formatCents(i.amount_cents)} · {due ? `${i.status === "invoiced" && i.invoice_due_date ? "invoice due" : "due"} ${formatDate(due)}` : "no due date"}
        {" · "}{STATUS_LABEL[installmentDisplayStatus(i, today)]}
        {original ? <span data-admin-original-due>{` · Originally due ${formatDate(original)}`}</span> : null}
        {paid ? ` · ${METHOD_LABEL[i.method]}, ${i.paid_at ? formatDate(pacificDay(i.paid_at)) : "date not recorded"}${
          i.amount_paid_cents != null && i.amount_paid_cents !== i.amount_cents ? `, ${formatCents(i.amount_paid_cents)} received` : ""}` : ""}
      </p>
      {invoiceUrl || pdfUrl ? (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {invoiceUrl ? <a className="btn sm" href={invoiceUrl} target="_blank" rel="noopener noreferrer">Invoice ↗</a> : null}
          {pdfUrl ? <a className="btn sm" href={pdfUrl} target="_blank" rel="noopener noreferrer">PDF ↗</a> : null}
        </div>
      ) : null}
      {!locked ? (
        // Order (owner, 2026-12-05): Edit → Mark paid → Void → Delete; Void and Delete each need a confirm tick.
        <>
          <h3 className="mh">Edit</h3>
          <ActionForm action={updateInstallmentAction} submitLabel="Save changes" testId={`edit-installment-${i.id}`} resetOnOk={false} closeDialogOnOk>
            <input type="hidden" name="id" value={i.id} />
            <InstallmentFields i={i} />
          </ActionForm>
          <MarkPaidForm i={i} today={today} />
          <h3 className="mh">Void</h3>
          <ActionForm action={voidInvoiceAction} submitLabel="Void installment" submitClass="btn" testId={`void-installment-${i.id}`} resetOnOk={false} closeDialogOnOk>
            <input type="hidden" name="id" value={i.id} />
            <label className="confirm-row"><input type="checkbox" name="confirm" required /> Void {i.label}. It stays on the schedule as Void and no longer counts toward the balance.</label>
          </ActionForm>
          <h3 className="mh">Delete</h3>
          <ActionForm action={deleteInstallmentAction} submitLabel="Delete installment" submitClass="btn" testId={`delete-installment-${i.id}`} resetOnOk={false} closeDialogOnOk>
            <input type="hidden" name="id" value={i.id} />
            <label className="confirm-row"><input type="checkbox" name="confirm" required /> Delete {i.label} permanently.</label>
          </ActionForm>
        </>
      ) : i.status === "invoiced" && i.stripe_invoice_id ? (
        <>
          <MarkPaidForm i={i} today={today} />
          <h3 className="mh">Void invoice</h3>
          <ActionForm action={voidInvoiceAction} submitLabel="Void invoice" submitClass="btn" testId={`void-invoice-${i.id}`} resetOnOk={false} closeDialogOnOk>
            <input type="hidden" name="id" value={i.id} />
            <label className="confirm-row"><input type="checkbox" name="confirm" required /> Void it in Stripe. The client can no longer pay this invoice.</label>
            <p className="note" style={{ margin: 0 }}>The installment is kept as Void. Add a new installment to bill again.</p>
          </ActionForm>
        </>
      ) : (
        <p className="note" style={{ margin: 0 }}>Paid installments are locked.</p>
      )}
    </MenuDialog>
  )
}

/**
 * Send invoice sheet: confirms amount + bill-to email, requires a due date (owner rule: asked for when missing).
 * A due date already past → the Stripe invoice is due 7 days after sending; once invoiced, the row shows (and judges
 * overdue by) the invoice's due date, and the scheduled date stays in the ⋯ details.
 */
function SendInvoiceSheet({ i, today, billTo }: { i: AdminInstallment; today: string; billTo: string | null }) {
  const mode = stripeMode()
  const pastDue = Boolean(i.due_date && i.due_date < today)
  return (
    // Filled primary when it can be sent; outlined when the due date is missing (the sheet asks for one).
    <SheetForm
      label="Send invoice" title={`Send invoice — ${i.label}`} action={sendInvoiceAction} submitLabel="Send invoice"
      testId="send-invoice" buttonClass={`btn pg-btn${i.due_date ? " pri" : ""}`}
    >
      <input type="hidden" name="id" value={i.id} />
      <p className="note" style={{ margin: 0 }}>
        <b style={{ color: "var(--cream)" }}>{formatCents(i.amount_cents)}</b> · {i.event_name} · card or US bank account (ACH). Stripe emails the invoice.
      </p>
      <label>Bill to (email)<input name="email" type="email" required autoComplete="off" defaultValue={billTo ?? ""} placeholder="client@example.com" /></label>
      <label>Due date<input name="due_date" type="date" required defaultValue={i.due_date ?? ""} /></label>
      {pastDue ? (
        <p className="note" style={{ margin: 0 }} data-admin-past-due>
          This due date has passed, so the invoice will be due 7 days after sending. That date shows in the Due column; {formatDate(i.due_date)} stays in the details as the original due date.
        </p>
      ) : null}
      {mode === "test" ? <p className="note" style={{ margin: 0 }} data-admin-stripe-mode="test">Stripe test mode: no real email or charge.</p> : null}
      {mode === null ? <p className="note" role="alert" style={{ margin: 0, color: "#E8907A" }}>Stripe isn&apos;t configured on this server.</p> : null}
    </SheetForm>
  )
}

/** 40px installment row. `isNext` = the next unpaid installment: the only row with the action button. */
export function InstallmentRow({ i, today, isNext, billTo = null }: { i: AdminInstallment; today: string; isNext: boolean; billTo?: string | null }) {
  const status = installmentDisplayStatus(i, today)
  const invoiceUrl = safeHttpsUrl(i.hosted_invoice_url)
  let action: ReactNode
  if (isNext && i.status === "invoiced" && invoiceUrl) {
    action = <a className="btn pg-btn" href={invoiceUrl} target="_blank" rel="noopener noreferrer" data-admin-action="open-invoice">Invoice ↗</a>
  } else if (isNext && i.status === "scheduled") {
    action = <SendInvoiceSheet i={i} today={today} billTo={billTo} />
  } else {
    action = <span className={`pg-st ${STATUS_TONE[status]}`} data-admin-installment-status>{STATUS_LABEL[status]}</span>
  }
  // Paid / refunded rows show when the money arrived (muted) instead of the old due date.
  const paidRow = i.status === "paid" || i.status === "refunded"
  // Invoiced rows show the Stripe invoice's due date; everything else its scheduled date.
  const due = paidRow ? (i.paid_at ? shortDate(pacificDay(i.paid_at), today) : "—") : shortDate(effectiveDueDate(i), today)
  return (
    <div className={`pg-r in${status === "void" ? " void" : ""}`} role="row" data-admin-installment={i.id} data-status={status} data-next={isNext || undefined}>
      <span className="pg-n" role="cell">
        <span className="t">{i.label}</span>
        <RowMenu i={i} today={today} />
      </span>
      <span className="pg-a" role="cell">{formatCents(i.amount_cents)}</span>
      <span className={`pg-d${status === "overdue" ? " bad" : paidRow ? " paid" : ""}`} role="cell" title={paidRow ? "Paid on" : undefined}>{due}</span>
      <span className="pg-s" role="cell">{action}</span>
    </div>
  )
}

/** All installment rows of one event, sorted; void rows last and dimmed. */
export function InstallmentRows({ installments, today, billTo = null }: { installments: AdminInstallment[]; today: string; billTo?: string | null }) {
  const sorted = sortInstallments(installments)
  const live = sorted.filter((r) => r.status !== "void")
  const voided = sorted.filter((r) => r.status === "void")
  const next = nextUnpaid(live)
  return (
    <>
      {[...live, ...voided].map((i) => <InstallmentRow key={i.id} i={i} today={today} isNext={i.id === next?.id} billTo={billTo} />)}
    </>
  )
}

/**
 * Deal page "Payments" box (portal v2 phase 2, mockup "Admin · Deal page"): one compact row per installment, a circle
 * (✓ when paid, else its number), label · due, amount and the same ⋯ menu as the schedule grid (Edit / Mark paid /
 * Void / Delete, invoice links). The next unpaid row is gold and its action (Send invoice, or Invoice ↗ once sent)
 * sits under the rows next to "+ Add". Void rows last, struck through.
 */
export function DealPaymentsBox({ eventId, installments, today, billTo = null }: {
  eventId: string; installments: AdminInstallment[]; today: string; billTo?: string | null
}) {
  const sorted = sortInstallments(installments)
  const live = sorted.filter((r) => r.status !== "void")
  const rows = [...live, ...sorted.filter((r) => r.status === "void")]
  const next = nextUnpaid(live)
  const nextInvoice = next ? safeHttpsUrl(next.hosted_invoice_url) : null
  return (
    <div className="kbox" data-admin-payments-card={eventId}>
      <div className="lbl">Payments</div>
      {rows.length ? rows.map((i, n) => {
        const status = installmentDisplayStatus(i, today)
        const paid = i.status === "paid" || i.status === "refunded"
        const due = paid ? (i.paid_at ? `Paid ${shortDate(pacificDay(i.paid_at), today)}` : "Paid") : shortDate(effectiveDueDate(i), today)
        return (
          <div key={i.id} className={`prow${i.id === next?.id ? " nextp" : ""}${status === "void" ? " void" : ""}${status === "overdue" ? " late" : ""}`}
            data-admin-installment={i.id} data-status={status} data-next={i.id === next?.id || undefined}>
            <span className={`pk${paid ? " ok" : ""}`} aria-hidden="true">{paid ? "✓" : n + 1}</span>
            <span className="pl"><span className="t">{i.label}</span><small>{status === "void" ? "Void" : due}</small></span>
            <span className="pa">{formatCents(i.amount_cents)}</span>
            <RowMenu i={i} today={today} />
          </div>
        )
      }) : <p className="note" style={{ margin: "8px 0 0" }}>No installments yet.</p>}
      <div className="pacts">
        {next?.status === "scheduled" ? <SendInvoiceSheet i={next} today={today} billTo={billTo} />
          : next?.status === "invoiced" && nextInvoice
            ? <a className="btn sm" href={nextInvoice} target="_blank" rel="noopener noreferrer" data-admin-action="open-invoice">Invoice ↗</a> : null}
        <SheetForm label="+ Add" title="Add installment" action={addInstallmentAction} testId="add-installment" buttonClass="btn sm">
          <input type="hidden" name="event_id" value={eventId} />
          <InstallmentFields />
        </SheetForm>
      </div>
    </div>
  )
}

/**
 * Single-event Payments card (event page + client Payments tab): header (names the event) + badge, one summary
 * line, then the installment rows — no repeated event row. "+ Add installment" sits in the header on desktop and
 * becomes a small text link at the bottom of the card on phones (CSS grid areas on `.pcard`).
 * `title` defaults to "Payments" (event page, whose header above already names the event).
 */
export function DealPaymentsCard({ eventId, installments, summary, today, title, billTo = null }: {
  eventId: string; installments: AdminInstallment[]; summary: Summary | null | undefined; today: string; title?: ReactNode
  billTo?: string | null
}) {
  const overdue = installments.filter((i) => installmentDisplayStatus(i, today) === "overdue").length
  return (
    <section className="card pcard" data-admin-payments-card={eventId}>
      <div className="pc-title">
        <h3>{title ?? "Payments"}</h3>
        <DealBadgePill badge={dealBadge(summary)} />
      </div>
      <SheetForm label="+ Add installment" title="Add installment" action={addInstallmentAction} testId="add-installment" buttonClass="btn sm pri pc-add">
        <input type="hidden" name="event_id" value={eventId} />
        <InstallmentFields />
      </SheetForm>
      <SummaryLine items={summaryItems(summary ?? { total_contracted_cents: 0, total_paid_cents: 0, balance_cents: 0 }, overdue)} />
      {installments.length ? (
        <PaymentGrid testId={eventId}>
          <InstallmentRows installments={installments} today={today} billTo={billTo} />
        </PaymentGrid>
      ) : <p className="note">No installments yet. Add the deposit and the rest of the schedule.</p>}
    </section>
  )
}
