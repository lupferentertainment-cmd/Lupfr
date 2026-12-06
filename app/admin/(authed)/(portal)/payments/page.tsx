import type { Metadata } from "next"
import { EventPayRow, InstallmentRows, PaymentGrid, SummaryLine, summaryItems } from "@/components/portal/admin/installments"
import { clientHref } from "@/components/portal/admin/parts"
import { EmptyBox } from "@/components/portal/portal-shell"
import { loadAdminClients, loadAdminEvents, loadAdminInstallments, loadAdminPaymentSummaries, loadBillingEmails } from "@/lib/portal/admin/data"
import { installmentDisplayStatus } from "@/lib/portal/admin/payments"
import { clientName } from "@/lib/portal/admin/view-model"
import { todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Payments" }

/**
 * Every event that has a payment schedule, one condensed grid: event row + its installments. Order: anything
 * overdue first, then by next due date (undated after), then paid-in-full events last.
 * Totals come from event_payment_summary (the same numbers the deal pages show).
 */
export default async function AdminPaymentsPage() {
  const today = todayInPortalTz()
  const [clients, events, installments, summaries, billing] = await Promise.all([
    loadAdminClients(), loadAdminEvents(), loadAdminInstallments(), loadAdminPaymentSummaries(), loadBillingEmails(),
  ])
  const withSchedule = events.filter((e) => installments.some((i) => i.event_id === e.id))
  const rank = (id: string) => {
    const s = summaries.get(id)
    if (s?.has_overdue) return 0
    return s && s.balance_cents > 0 ? 1 : 2
  }
  const ordered = withSchedule.sort((a, b) =>
    rank(a.id) - rank(b.id)
    || (summaries.get(a.id)?.next_due_date ?? "9999").localeCompare(summaries.get(b.id)?.next_due_date ?? "9999")
    || a.name.localeCompare(b.name))
  const totals = [...summaries.values()].reduce(
    (t, s) => ({ total_contracted_cents: t.total_contracted_cents + s.total_contracted_cents, total_paid_cents: t.total_paid_cents + s.total_paid_cents, balance_cents: t.balance_cents + s.balance_cents }),
    { total_contracted_cents: 0, total_paid_cents: 0, balance_cents: 0 },
  )
  const overdue = installments.filter((i) => installmentDisplayStatus(i, today) === "overdue").length

  if (!ordered.length) {
    return <section className="card"><EmptyBox title="No installments yet.">Add them from a deal&apos;s Payments card.</EmptyBox></section>
  }
  return (
    <section className="card" data-admin-payment-totals>
      <SummaryLine items={summaryItems(totals, overdue)} />
      <PaymentGrid testId="all" withEvents>
        {ordered.map((e) => (
          <div key={e.id} className="pg-grp" role="rowgroup">
            <EventPayRow eventId={e.id} name={e.name} sub={clientName(clients, e.client_id)} href={clientHref(e.client_id, "events", e.id)} summary={summaries.get(e.id)} today={today} />
            <InstallmentRows installments={installments.filter((i) => i.event_id === e.id)} today={today} billTo={billing.get(e.client_id) ?? null} />
          </div>
        ))}
      </PaymentGrid>
    </section>
  )
}
