import type { Metadata } from "next"
import { AdminPaymentRow, Stat } from "@/components/portal/admin/parts"
import { EmptyBox, Group } from "@/components/portal/portal-shell"
import { loadAdminClients, loadAdminPayments } from "@/lib/portal/admin/data"
import { clientName, paymentGroups } from "@/lib/portal/admin/view-model"
import { money, todayInPortalTz } from "@/lib/portal/view-model"
import type { PaymentRow } from "@/lib/portal/types"

export const metadata: Metadata = { title: "Payments" }

const sum = (list: PaymentRow[]) => list.reduce((s, p) => s + Number(p.amount), 0)

export default async function AdminPaymentsPage() {
  const today = todayInPortalTz()
  const [clients, payments] = await Promise.all([loadAdminClients(), loadAdminPayments()])
  const g = paymentGroups(payments, today)
  const section = (title: string, list: PaymentRow[], cls = "") => list.length ? (
    <Group title={title} sub={`${list.length} · ${money(sum(list))}`} className={cls}>
      {list.map((p) => <AdminPaymentRow key={p.id} payment={p} today={today} clientName={clientName(clients, p.client_id)} />)}
    </Group>
  ) : null
  return (
    <>
      <section className="grid3">
        <Stat label="Scheduled" value={money(sum(payments))} note="All installments" />
        <Stat label="Collected" value={money(sum(g.paid))} note="Marked paid" />
        <Stat label="Outstanding" value={money(sum(g.overdue) + sum(g.upcoming))} note={`${g.overdue.length} overdue`} gold />
      </section>
      {section("Overdue", g.overdue, "late")}
      {section("Upcoming", g.upcoming)}
      {section("Paid", g.paid)}
      {payments.length ? null : <section className="card"><EmptyBox title="No payments yet.">Add installments from a client&apos;s Payments tab.</EmptyBox></section>}
    </>
  )
}
