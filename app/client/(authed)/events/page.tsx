import type { Metadata } from "next"
import Link from "next/link"
import { BrandMark, brandVars } from "@/components/portal/brand-mark"
import { EmptyBox } from "@/components/portal/portal-shell"
import { PlanHead, Tracker } from "@/components/portal/tracker"
import { PaymentsCard, StatusCard, Timeline } from "@/components/portal/event-money"
import { getPortalContext, loadEventMoney, loadEvents, loadServiceRequests, loadServices, loadZelleSettings } from "@/lib/portal/data"
import {
  appleMapsUrl, formatDate, liveRequests, primaryEvent, requestLabel, safeHttpsUrl, semesterGroups, sortEvents, todayInPortalTz,
} from "@/lib/portal/view-model"
import type { ClientEventRow } from "@/lib/portal/types"

export const metadata: Metadata = { title: "Events" }

const KNOW: [keyof ClientEventRow, string][] = [
  ["arrival_notes", "Arrival / boarding"],
  ["dress_code", "Dress code & theme"],
  ["age_policy", "Age policy"],
  ["ticket_url", "Tickets / RSVP"],
  ["day_of_contact", "Day-of contact"],
]

export default async function PortalEventsPage({ searchParams }: { searchParams: Promise<{ event?: string }> }) {
  const { client } = await getPortalContext()
  const events = sortEvents(await loadEvents(client.id))
  const { event: wanted } = await searchParams
  const today = todayInPortalTz()
  const event = events.find((e) => e.id === wanted) ?? primaryEvent(events, today)

  if (!event) return <div className="card"><EmptyBox title="No events yet.">Your producer will set up your event here.</EmptyBox></div>

  const [services, requests, money, zelle] = await Promise.all([
    loadServices(), loadServiceRequests(event.id), loadEventMoney(event.id), loadZelleSettings(),
  ])
  const summary = money.summaries[0] ?? null
  const live = Object.values(liveRequests(requests, event.id))
  const time = event.start_time ? `${event.start_time}${event.end_time ? ` – ${event.end_time}` : ""}` : event.time_note
  const place = event.venue || event.location

  return (
    <>
      {events.length > 1 ? (
        // Not a <nav>: portal.css turns every nav into the phone bottom tab bar.
        // Grouped by semester (owner, 2026-12-05): upcoming semesters first, then Date TBD, then past.
        <div className="semtabs" role="navigation" aria-label="Your events" data-portal-event-tabs>
          {semesterGroups(events, today).map((g) => (
            <div className={`semgroup${g.upcoming ? "" : " past"}`} key={g.label} data-portal-semester={g.label}>
              <span className="lbl">{g.label}</span>
              <div className="tabs">
                {g.events.map((e) => (
                  <Link key={e.id} href={`/client/events?event=${e.id}`} className={`chip${e.id === event.id ? " on" : ""}`} aria-current={e.id === event.id ? "page" : undefined} style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }}>
                    {e.name}
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <StatusCard event={event} rows={money.installments} summary={summary} today={today} />

      <section className="card" style={{ ...brandVars(event.brand), borderTop: "2px solid var(--bc)", padding: "22px 26px" }} data-portal-event={event.id}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 14 }}>
          <BrandMark brand={event.brand} size="18px" />
          <h2 style={{ fontSize: 34, color: "var(--cream)" }}>{event.name}</h2>
          <span className="pill" data-portal-phase>{event.phase}</span>
        </div>
        <div className="emeta">
          <div><span className="lbl">Date</span><b className={event.date ? undefined : "tbd"}>{formatDate(event.date)}</b></div>
          <div><span className="lbl">Time</span><b className={time ? undefined : "tbd"}>{time || "TBD"}</b></div>
          <div>
            <span className="lbl">Venue</span>
            <b className={place ? undefined : "tbd"}>{place || "TBD"}</b>
            {event.address ? (
              <a className="vn" href={appleMapsUrl(event.address)} target="_blank" rel="noopener noreferrer">{event.address} ↗</a>
            ) : event.venue && event.location ? <small className="vn">{event.location}</small> : null}
          </div>
          <div><span className="lbl">Guests</span><b className={event.guests ? undefined : "tbd"}>{event.guests || "TBD"}</b></div>
        </div>
        <div className="kbg">
          <span className="lbl gold">Know before you go</span>
          <dl>
            {KNOW.map(([key, label]) => {
              const value = event[key] as string | null
              const link = key === "ticket_url" ? safeHttpsUrl(value) : null
              return (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd className={value ? undefined : "tbd"}>
                    {!value ? "To be confirmed" : key === "ticket_url" ? (link ? <a href={link} target="_blank" rel="noopener noreferrer">Open link ↗</a> : "To be confirmed") : value}
                  </dd>
                </div>
              )
            })}
          </dl>
        </div>
        {event.brief || live.length ? (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 14px", marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
            {event.brief ? <span style={{ flex: "1 1 300px", color: "var(--mute)", fontSize: 15 }}>{event.brief}</span> : null}
            {live.map((r) => <span key={r.id} className="pill g">+ {requestLabel(r, services)}</span>)}
          </div>
        ) : null}
      </section>

      <PaymentsCard event={event} rows={money.installments} summary={summary} today={today} heading="Payments" zelle={zelle} />

      <section className="card grp" data-portal-timeline-card>
        <div className="gh"><div><h3>Timeline</h3></div></div>
        <Timeline activity={money.activity} today={today} signedAt={event.contract_status === "signed" ? event.signed_at : null} />
      </section>

      <section className="card">
        <PlanHead steps={event.steps} eyebrow="Planning" title="What's in motion." />
        <Tracker steps={event.steps} />
      </section>
    </>
  )
}
