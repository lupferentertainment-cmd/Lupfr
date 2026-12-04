import type { Metadata } from "next"
import { SheetForm } from "@/components/portal/admin/action-form"
import { AdminPaymentRow, Stat } from "@/components/portal/admin/parts"
import { Group } from "@/components/portal/portal-shell"
import { addPaymentAction } from "../../../actions"
import { loadAdminPayments } from "@/lib/portal/admin/data"
import { paymentGroups } from "@/lib/portal/admin/view-model"
import { money, todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Client payments" }

export default async function AdminClientPaymentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const today = todayInPortalTz()
  const payments = await loadAdminPayments(id)
  const g = paymentGroups(payments, today)
  const sum = (l: typeof payments) => l.reduce((s, p) => s + Number(p.amount), 0)
  return (
    <>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <SheetForm label="+ Add payment" title="Add installment" action={addPaymentAction} testId="add-payment" buttonClass="btn pri">
          <input type="hidden" name="client_id" value={id} />
          <label>Label<input name="label" required maxLength={120} placeholder="Deposit" /></label>
          <label>Amount ($)<input name="amount" required inputMode="decimal" /></label>
          <label>Due date<input name="due" type="date" /></label>
        </SheetForm>
      </div>
      <section className="grid3">
        <Stat label="Scheduled" value={money(sum(payments))} note={`${payments.length} installments`} />
        <Stat label="Collected" value={money(sum(g.paid))} note="Marked paid" />
        <Stat label="Outstanding" value={money(sum(g.overdue) + sum(g.upcoming))} note={`${g.overdue.length} overdue`} gold />
      </section>
      {(["overdue", "upcoming", "paid"] as const).map((k) => g[k].length ? (
        <Group key={k} title={k[0].toUpperCase() + k.slice(1)} sub={`${g[k].length} · ${money(sum(g[k]))}`} className={k === "overdue" ? "late" : ""}>
          {g[k].map((p) => <AdminPaymentRow key={p.id} payment={p} today={today} />)}
        </Group>
      ) : null)}
      {payments.length ? null : <p className="note">No installments yet.</p>}
      <p className="note">Payment instructions and per-installment pay links come in the next step.</p>
    </>
  )
}
