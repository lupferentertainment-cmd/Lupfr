import type { Metadata } from "next"
import { EmptyBox, Group, PageHead } from "@/components/portal/portal-shell"
import { getPortalContext, loadPayments } from "@/lib/portal/data"
import { isOverdue, money, paymentDueLabel, paymentSummary, todayInPortalTz } from "@/lib/portal/view-model"
import type { ClientPaymentRow } from "@/lib/portal/types"

export const metadata: Metadata = { title: "Payments" }

function PayRow({ p, today }: { p: ClientPaymentRow; today: string }) {
  return (
    <div className="row" data-portal-payment={p.id}>
      <div className="f"><b style={{ fontWeight: 600 }}>{p.label}</b></div>
      <span className={`due${isOverdue(p, today) ? " late" : ""}`}>{paymentDueLabel(p, today)}</span>
      <b className="amt">{money(p.amount)}</b>
    </div>
  )
}

/** Read-only schedule in step 3 (instructions, Pay now and "I've sent payment" land in step 5). */
export default async function PortalPaymentsPage() {
  const { client } = await getPortalContext()
  const today = todayInPortalTz()
  const payments = await loadPayments(client.id)
  const s = paymentSummary(payments, today)
  return (
    <>
      <PageHead eyebrow={client.name} title="Payments." />
      {payments.length ? (
        <>
          <section className="card">
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "8px 20px", alignItems: "baseline" }}>
              <span><span className="lbl">Paid</span> <b className="amt" style={{ fontSize: 22 }}>{money(s.paid)}</b> <span style={{ color: "var(--mute)" }}>of {money(s.total)}</span></span>
              <span><span className="lbl gold">Remaining</span> <b className="amt" style={{ fontSize: 22 }}>{money(s.remaining)}</b></span>
            </div>
            <div className="bar" role="progressbar" aria-valuenow={s.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Paid so far"><i style={{ width: `${s.percent}%` }} /></div>
          </section>
          <Group title="Due" sub={`${s.due.length} · ${money(s.remaining)}`} className={s.overdue ? "late" : ""}>
            {s.due.length ? s.due.map((p) => <PayRow key={p.id} p={p} today={today} />) : <p className="note">You&apos;re all paid up.</p>}
          </Group>
          {s.done.length ? <Group title="Paid" sub={`${s.done.length} · ${money(s.paid)}`}>{s.done.map((p) => <PayRow key={p.id} p={p} today={today} />)}</Group> : null}
        </>
      ) : (
        <section className="card"><EmptyBox title="No payments scheduled yet.">Your producer will add installment amounts and due dates here.</EmptyBox></section>
      )}
    </>
  )
}
