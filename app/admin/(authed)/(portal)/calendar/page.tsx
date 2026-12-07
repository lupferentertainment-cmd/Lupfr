import type { Metadata } from "next"
import Link from "next/link"
import type { CSSProperties } from "react"
import { SectionHead } from "@/components/portal/admin/admin-shell"
import { clientHref } from "@/components/portal/admin/parts"
import { BrandMark, brandVars } from "@/components/portal/brand-mark"
import { EmptyBox } from "@/components/portal/portal-shell"
import { BOARD_LABEL, boardStage, calendarMonths } from "@/lib/portal/admin/dashboard"
import { loadAdminClients, loadAdminEvents } from "@/lib/portal/admin/data"
import { clientName } from "@/lib/portal/admin/view-model"
import { todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Calendar" }

const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]

/** Minimal agenda until the full calendar view is designed: dated deals by month, from this month on. */
export default async function AdminCalendarPage() {
  const today = todayInPortalTz()
  const [clients, events] = await Promise.all([loadAdminClients(), loadAdminEvents()])
  const { months, undated } = calendarMonths(events, today)

  return (
    <>
      <div className="dhead">
        <div>
          <div className="lbl gold">Calendar</div>
          <h1 className="gt">What&apos;s on</h1>
        </div>
        {undated ? <Link className="btn sm" href="/admin/events">{undated} deal{undated === 1 ? "" : "s"} without a date →</Link> : null}
      </div>
      {months.length ? months.map((m) => (
        <section className="dsec" key={m.key} data-admin-month={m.key}>
          <SectionHead label={m.label}><span className="lbl">{m.events.length} event{m.events.length === 1 ? "" : "s"}</span></SectionHead>
          <div className="card wkp">
            {m.events.map((e) => {
              const stage = boardStage(e, today)
              return (
                <Link className="ev2" key={e.id} href={clientHref(e.client_id, "events", e.id)} data-admin-cal-event={e.id}
                  style={brandVars(e.brand) as CSSProperties}>
                  <span className="dbox"><small>{MON[Number(e.date.slice(5, 7)) - 1]}</small><b>{e.date.slice(8, 10)}</b></span>
                  <span className="et">
                    <span className="en">{e.name}</span>
                    <span className="es"><BrandMark brand={e.brand} size="12px" /> · {clientName(clients, e.client_id)}</span>
                  </span>
                  <span className={`tag${stage === "signed" ? " ok" : stage ? " warn" : ""}`}>{stage ? BOARD_LABEL[stage] : "Delivered"}</span>
                </Link>
              )
            })}
          </div>
        </section>
      )) : <EmptyBox title="Nothing dated yet.">Deals show up here once they have an exact date.</EmptyBox>}
    </>
  )
}
