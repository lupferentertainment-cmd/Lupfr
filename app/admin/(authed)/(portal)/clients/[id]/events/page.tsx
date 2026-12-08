import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { SheetForm } from "@/components/portal/admin/action-form"
import { DealTable } from "@/components/portal/admin/deal-table"
import { EventFields } from "@/components/portal/admin/parts"
import { EmptyBox } from "@/components/portal/portal-shell"
import { createEventAction } from "../../../actions"
import { dealHref, nextStep, sortDeals } from "@/lib/portal/admin/deal"
import { loadAdminEvents, loadAdminTodos } from "@/lib/portal/admin/data"
import { todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Account events" }

/**
 * An account's Events tab (portal v2 phase 2): that account's deals in the Deals table; each opens its deal page
 * /admin/events/<id>. Old links (/admin/clients/<id>/events?event=<eventId>) redirect to the deal page.
 */
export default async function AdminClientEventsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ event?: string }> }) {
  const { id } = await params
  const { event: wanted } = await searchParams
  const today = todayInPortalTz()
  const [events, todos] = await Promise.all([loadAdminEvents(id), loadAdminTodos(id)])
  if (typeof wanted === "string" && events.some((e) => e.id === wanted)) redirect(dealHref(wanted))
  const newEvent = (
    <SheetForm label="+ New event" title="New event" action={createEventAction} testId="new-event" buttonClass="btn sm pri">
      <input type="hidden" name="client_id" value={id} />
      <EventFields />
    </SheetForm>
  )
  if (!events.length) return <section className="card"><EmptyBox title="No events yet.">Create one to get planning.</EmptyBox><div style={{ textAlign: "center" }}>{newEvent}</div></section>
  const rows = sortDeals(events.map((e) => ({ event: e, client: "", next: nextStep(e, todos, today) })))
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <span className="lbl">{events.length} event{events.length === 1 ? "" : "s"}</span>
        {newEvent}
      </div>
      <DealTable rows={rows} today={today} showClient={false} />
    </>
  )
}
