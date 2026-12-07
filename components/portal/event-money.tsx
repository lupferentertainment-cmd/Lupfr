import {
  CLIENT_STATUS, cents, dayLabel, nextStep, pacificDay, progressStrip, sortClientInstallments, timelineDays, zelleOption, type ZelleOption,
} from "@/lib/portal/client-payments"
import { safeHttpsUrl } from "@/lib/portal/view-model"
import type { ActivityRow, ClientEventRow, ClientInstallmentRow, ClientZelleSettings, PaymentSummaryRow } from "@/lib/portal/types"

/**
 * Client view of status + payments (Phase 4, owner spec 2026-12-05). Server components; data comes only from the
 * client-safe views. Stripe "Pay now" is the primary way to pay; Zelle (owner, 2026-12-06) is the only secondary
 * option, from payment_settings — no other manual methods or bank details here.
 */

type Ev = Pick<ClientEventRow, "id" | "name" | "date" | "contract_status" | "signed_at" | "has_signed_contract">

/** 4-segment strip (Signed · Deposit · Payments · Event) + the "Next step" box 16px below. */
export function StatusCard({ event, rows, summary, today, title }: {
  event: Ev; rows: ClientInstallmentRow[]; summary: PaymentSummaryRow | null; today: string; title?: string
}) {
  const strip = progressStrip(event, rows, summary, today)
  const next = nextStep(event, rows, today)
  return (
    <section className="card cx-status" data-portal-status={event.id}>
      {title ? <div className="lbl gold" style={{ marginBottom: 14 }}>{title}</div> : null}
      <ol className="cx-strip" aria-label="Progress">
        {strip.map((s) => (
          <li key={s.key} className={s.state} data-portal-strip={s.key} data-state={s.state}>
            <i aria-hidden="true" />
            <span>{s.label}<span className="sr-only">{s.state === "done" ? " — done" : s.state === "current" ? " — in progress" : ""}</span></span>
            {s.date ? <small data-portal-strip-date>{s.date}</small> : null}
          </li>
        ))}
      </ol>
      <div className={`cx-next${next.late ? " late" : ""}`} data-portal-next-step>
        <span className="cx-next-l" data-portal-next-label>{next.kind === "payment" ? "Next payment" : "Next step"}</span>
        <div className="cx-next-r">
          <b data-portal-next-text>{next.text}</b>
          {next.href ? (
            <a className="cx-link" href={next.href} target="_blank" rel="noopener noreferrer" data-portal-next-pay>{next.linkLabel} ›</a>
          ) : null}
        </div>
      </div>
    </section>
  )
}

/** Contracted · Paid · Balance + a paid-so-far bar. */
export function BalanceCard({ summary }: { summary: PaymentSummaryRow }) {
  const pct = summary.total_contracted_cents > 0 ? Math.min(100, Math.round((summary.total_paid_cents / summary.total_contracted_cents) * 100)) : 0
  return (
    <div className="cx-bal" data-portal-balance>
      <div className="cx-bal-n">
        <span><span className="lbl">Contracted</span><b>{cents(summary.total_contracted_cents)}</b></span>
        <span><span className="lbl">Paid</span><b>{cents(summary.total_paid_cents)}</b></span>
        <span><span className="lbl gold">Balance</span><b className={summary.has_overdue ? "late" : undefined}>{cents(Math.max(0, summary.balance_cents))}</b></span>
      </div>
      <div className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Paid so far"><i style={{ width: `${pct}%` }} /></div>
    </div>
  )
}

/** One row per installment: label, amount, due (paid date once paid), and Pay now / Receipt / status. */
/** Secondary "Or pay by Zelle" under an unpaid row (collapsed; Pay now stays the primary action). */
function ZelleBox({ id, amount, z }: { id: string; amount: number; z: ZelleOption }) {
  return (
    <details className="cx-zelle" data-portal-zelle={id}>
      <summary>Or pay by Zelle</summary>
      <dl>
        <dt>Send to</dt><dd data-portal-zelle-to>{z.recipient}{z.name ? <small>{z.name}</small> : null}</dd>
        <dt>Amount</dt><dd>{cents(amount)}</dd>
        <dt>Memo</dt><dd data-portal-zelle-memo>{z.memo}</dd>
      </dl>
      {z.note ? <p className="cx-znote" data-portal-zelle-note>{z.note}</p> : null}
    </details>
  )
}

export function InstallmentList({ rows, today, zelle = null, eventName = "" }: {
  rows: ClientInstallmentRow[]; today: string; zelle?: ClientZelleSettings | null; eventName?: string
}) {
  if (!rows.length) return <p className="note" style={{ margin: "10px 0 0" }}>Your payment schedule will appear here once it&apos;s set.</p>
  return (
    <ul className="cx-inst" data-portal-installments>
      {sortClientInstallments(rows).map((i) => {
        const st = CLIENT_STATUS[i.display_status]
        const pay = i.display_status === "invoiced" || i.display_status === "overdue" ? safeHttpsUrl(i.pay_url) : null
        const receipt = i.display_status === "paid" || i.display_status === "refunded" ? safeHttpsUrl(i.receipt_url) : null
        const paidDay = i.paid_at ? pacificDay(i.paid_at) : null
        const due = i.due_date ? dayLabel(i.due_date, today) : null
        const when = i.display_status === "paid" || i.display_status === "refunded"
          ? (paidDay ? `Paid ${dayLabel(paidDay, today)}` : "Paid")
          : i.display_status === "overdue" ? `Overdue · ${due}` : due ? `Due ${due}` : "Due date TBD"
        const short = i.amount_paid_cents != null && i.display_status === "paid" && i.amount_paid_cents !== i.amount_cents
        const z = zelleOption(i, zelle, eventName)
        return (
          <li key={i.id} className={`cx-row ${i.display_status}`} data-portal-installment={i.id} data-status={i.display_status}>
            <span className="cx-name">{i.label}</span>
            <span className="cx-amt">{cents(i.amount_cents)}{short ? <small>{cents(i.amount_paid_cents ?? 0)} received</small> : null}</span>
            <span className={`cx-when${i.display_status === "overdue" ? " late" : ""}`}>{when}</span>
            <span className="cx-act">
              {pay ? (
                <a className="btn sm pri" href={pay} target="_blank" rel="noopener noreferrer" data-portal-pay={i.id}>Pay now</a>
              ) : receipt ? (
                <a className="cx-link" href={receipt} target="_blank" rel="noopener noreferrer" data-portal-receipt={i.id}>Receipt ↗</a>
              ) : (
                <span className={`cx-st ${st.tone}`}>{i.display_status === "invoiced" ? "Invoice sent" : st.label}</span>
              )}
            </span>
            {z ? <ZelleBox id={i.id} amount={i.amount_cents} z={z} /> : null}
          </li>
        )
      })}
    </ul>
  )
}

/** Contract status + the signed PDF (short-lived signed URL minted by /api/portal/contract/[eventId]). */
export function ContractRow({ event, today }: { event: Ev; today: string }) {
  const signed = event.contract_status === "signed"
  const when = event.signed_at ? dayLabel(pacificDay(event.signed_at), today) : null
  return (
    <div className="cx-contract" data-portal-contract={event.id}>
      <div>
        <span className="lbl">Contract</span>
        <b>{signed ? `Signed${when ? ` ${when}` : ""}` : event.contract_status === "sent" ? "Sent for your signature" : "Being prepared"}</b>
      </div>
      {signed && event.has_signed_contract ? (
        <a className="btn sm" href={`/api/portal/contract/${event.id}`} target="_blank" rel="noopener" data-portal-contract-download>Download PDF</a>
      ) : null}
    </div>
  )
}

/** Client-safe activity (the view already filters types), newest first. */
export function Timeline({ activity, today, signedAt = null }: { activity: ActivityRow[]; today: string; signedAt?: string | null }) {
  if (!activity.length) return <p className="note" style={{ margin: "10px 0 0" }}>Updates about your contract and payments will show here.</p>
  return (
    <ol className="cx-tl" data-portal-timeline>
      {timelineDays(activity, signedAt).map((a) => (
        <li key={a.id} data-portal-activity={a.type}>
          <time dateTime={a.day}>{dayLabel(a.day, today)}</time>
          <span>{a.message}</span>
        </li>
      ))}
    </ol>
  )
}

/** Balance + schedule + contract for one event (Payments page and Events page). */
export function PaymentsCard({ event, rows, summary, today, heading, zelle = null }: {
  event: Ev; rows: ClientInstallmentRow[]; summary: PaymentSummaryRow | null; today: string; heading: string
  zelle?: ClientZelleSettings | null
}) {
  return (
    <section className="card grp cx-pay" data-portal-payments={event.id}>
      <div className="gh"><div><h3>{heading}</h3></div></div>
      {summary && summary.installment_count > 0 ? <BalanceCard summary={summary} /> : null}
      <InstallmentList rows={rows} today={today} zelle={zelle} eventName={event.name} />
      <ContractRow event={event} today={today} />
    </section>
  )
}
