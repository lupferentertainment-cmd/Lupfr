import type { Metadata } from "next"
import Link from "next/link"
import { DealPaymentsCard, SummaryLine, summaryItems } from "@/components/portal/admin/installments"
import { clientHref } from "@/components/portal/admin/parts"
import { EmptyBox } from "@/components/portal/portal-shell"
import { loadAdminEvents, loadAdminInstallments, loadAdminPaymentSummaries, loadBillingEmails } from "@/lib/portal/admin/data"
import { installmentDisplayStatus } from "@/lib/portal/admin/payments"
import { byDate } from "@/lib/portal/admin/view-model"
import { formatDate, todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Client payments" }

/** One condensed payment schedule per event (installments belong to an event, migration 0005). */
export default async function AdminClientPaymentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const today = todayInPortalTz()
  const [events, installments, summaries, billing] = await Promise.all([
    loadAdminEvents(id), loadAdminInstallments(id), loadAdminPaymentSummaries(), loadBillingEmails(),
  ])
  if (!events.length) {
    return <section className="card"><EmptyBox title="No events yet.">Payment schedules belong to an event. Create the event first.</EmptyBox></section>
  }
  const totals = events.reduce(
    (t, e) => {
      const s = summaries.get(e.id)
      return s ? { total_contracted_cents: t.total_contracted_cents + s.total_contracted_cents, total_paid_cents: t.total_paid_cents + s.total_paid_cents, balance_cents: t.balance_cents + s.balance_cents } : t
    },
    { total_contracted_cents: 0, total_paid_cents: 0, balance_cents: 0 },
  )
  const overdue = installments.filter((i) => installmentDisplayStatus(i, today) === "overdue").length
  return (
    <>
      {events.length > 1 ? <SummaryLine items={summaryItems(totals, overdue)} /> : null}
      {[...events].sort(byDate).map((e) => (
        <DealPaymentsCard
          key={e.id} eventId={e.id}
          title={<><Link href={clientHref(id, "events", e.id)} className="pc-link">{e.name}</Link> <span className="lbl" style={{ marginLeft: 6 }}>{formatDate(e.date)}</span></>}
          installments={installments.filter((i) => i.event_id === e.id)} summary={summaries.get(e.id)} today={today}
          billTo={billing.get(id) ?? null}
        />
      ))}
    </>
  )
}
