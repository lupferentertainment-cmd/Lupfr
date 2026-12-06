import type { Metadata } from "next"
import { EmptyBox, PageHead } from "@/components/portal/portal-shell"
import { PaymentsCard, StatusCard } from "@/components/portal/event-money"
import { eventKey, getPortalContext, loadEventMoney, loadEvents, loadZelleSettings } from "@/lib/portal/data"
import { primaryEvent, sortEvents, todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Payments" }

/**
 * Stripe payments (Phase 4): per event — status strip + next step, balance, schedule with Pay now (Stripe hosted
 * invoice) / Receipt, signed contract. Stripe is primary; unpaid rows may also offer "Or pay by Zelle" (2026-12-06).
 */
export default async function PortalPaymentsPage() {
  const { client } = await getPortalContext()
  const today = todayInPortalTz()
  const events = sortEvents(await loadEvents(client.id))
  const [money, zelle] = await Promise.all([loadEventMoney(eventKey(events)), loadZelleSettings()])
  const first = primaryEvent(events, today)
  // The primary event first, then the rest in date order; events with no schedule and no contract are skipped.
  const ordered = first ? [first, ...events.filter((e) => e.id !== first.id)] : events
  const shown = ordered.filter((e) => e.contract_status !== "draft" || money.installments.some((i) => i.event_id === e.id))
  return (
    <>
      <PageHead eyebrow={client.name} title="Payments." />
      {shown.length ? shown.map((e) => {
        const rows = money.installments.filter((i) => i.event_id === e.id)
        const summary = money.summaries.find((s) => s.event_id === e.id) ?? null
        return (
          <div key={e.id} className="cx-stack">
            <StatusCard event={e} rows={rows} summary={summary} today={today} title={e.name} />
            <PaymentsCard event={e} rows={rows} summary={summary} today={today} heading="Schedule" zelle={zelle} />
          </div>
        )
      }) : (
        <section className="card"><EmptyBox title="No payments scheduled yet.">Your producer will add your payment schedule here.</EmptyBox></section>
      )}
    </>
  )
}
