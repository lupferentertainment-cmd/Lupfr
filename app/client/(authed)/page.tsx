import type { Metadata } from "next"
import Link from "next/link"
import { BrandMark, brandVars } from "@/components/portal/brand-mark"
import { CopyLinkButton } from "@/components/portal/copy-link-button"
import { EmptyBox } from "@/components/portal/portal-shell"
import { ServicesPicker } from "@/components/portal/services-picker"
import { MarkDoneButton } from "@/components/portal/todo-check"
import { PlanHead, Tracker } from "@/components/portal/tracker"
import { StatusCard } from "@/components/portal/event-money"
import {
  getPortalContext, loadDocuments, loadEventMoney, loadEvents, loadMessages, loadServiceRequests, loadServices, loadShowPrices, loadTodos,
} from "@/lib/portal/data"
import { cents, dayLabel } from "@/lib/portal/client-payments"
import {
  daysUntil, formatDate, latestFromLupfr, liveRequests, nextMove, primaryEvent, requestLabel, safeHttpsUrl, todayInPortalTz,
} from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Overview" }

export default async function PortalOverviewPage() {
  const { client } = await getPortalContext()
  const today = todayInPortalTz()
  const [events, todos, documents, messages] = await Promise.all([
    loadEvents(client.id), loadTodos(client.id), loadDocuments(client.id), loadMessages(client.id),
  ])
  const event = primaryEvent(events, today)

  if (!event) {
    return (
      <>
        <div className="head"><div><div className="lbl gold">{client.name}</div><h2>No event yet.</h2></div></div>
        <div className="card"><EmptyBox title="No event yet.">Your producer will set it up here.</EmptyBox></div>
      </>
    )
  }

  const [services, requests, showPrices, money] = await Promise.all([loadServices(), loadServiceRequests(event.id), loadShowPrices(), loadEventMoney(event.id)])
  const summary = money.summaries[0] ?? null
  const live = liveRequests(requests, event.id)
  const days = daysUntil(event.date, today)
  const open = todos.filter((t) => !t.done)
  const mine = open.filter((t) => t.owner === "client")
  const next = nextMove(todos)
  const note = latestFromLupfr(messages)
  const ticket = safeHttpsUrl(event.ticket_url)
  const time = event.start_time ?? event.time_note

  return (
    <>
      <section className="hero compact" style={brandVars(event.brand)} data-portal-event={event.id}>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <BrandMark brand={event.brand} size="22px" />
          <span className="pill" data-portal-phase>{event.phase}</span>
        </div>
        <h1>{event.name}.</h1>
        <div className="meta">
          <span>{formatDate(event.date)}{time ? ` · ${time}` : ""}</span>
          <span className="days" data-portal-days>
            {days == null ? "Date TBD" : days === 0 ? "Today" : <><b>{Math.abs(days)}</b>{" "}{days < 0 ? (Math.abs(days) === 1 ? "day ago" : "days ago") : (days === 1 ? "day to go" : "days to go")}</>}
          </span>
          <span>{event.venue || event.location || "Venue TBD"}</span>
          {event.guests ? <span>{event.guests} guests</span> : null}
        </div>
        <div className="hacts">
          <Link className="btn pri" href="/client/events">Event details →</Link>
          {ticket ? <CopyLinkButton url={ticket} label="Share tickets" /> : null}
        </div>
      </section>

      <StatusCard event={event} rows={money.installments} summary={summary} today={today} />

      <section className="card">
        <PlanHead steps={event.steps} eyebrow="(01) Planning" title="Where we're at." />
        <Tracker steps={event.steps} />
        <div className="next">
          <div>
            <div className="lbl gold">Your next move</div>
            <div className="t" data-portal-next>{next ? next.title : "You're all caught up."}</div>
            {next?.due ? <small style={{ color: "var(--mute)" }}>Due {formatDate(next.due)}</small> : null}
          </div>
          {next ? <MarkDoneButton id={next.id} /> : null}
        </div>
      </section>

      <section className="grid3">
        <div className="card stat">
          <div className="lbl">Your next steps</div>
          <b>{mine.length}</b>
          <p>open to-dos for you · {open.length - mine.length} with LUPFR</p>
        </div>
        <div className="card stat">
          <div className="lbl">Remaining balance</div>
          <b data-portal-remaining>{summary && summary.installment_count > 0 ? cents(Math.max(0, summary.balance_cents)) : "—"}</b>
          <p>
            {!summary || summary.installment_count === 0 ? "Payment schedule not added yet"
              : summary.balance_cents <= 0 ? "Paid in full"
              : summary.next_due_date ? `Next due ${dayLabel(summary.next_due_date, today)}` : "Next due date TBD"}
          </p>
        </div>
        <div className="card stat">
          <div className="lbl">Event documents</div>
          <b>{documents.length}</b>
          <p>Agreements, plans and inspiration</p>
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 16, marginTop: 12 }} data-portal-services>
        <div className="head">
          <div>
            <div className="lbl gold">(02) Level it up</div>
            <h2 style={{ marginTop: 8, fontSize: "clamp(34px,5vw,52px)" }}>Add services.</h2>
          </div>
          <p style={{ maxWidth: 380 }}>
            Mix and match what your event needs.{" "}
            {showPrices ? "Prices are indicative — your producer confirms one fixed quote." : "Your producer will quote each one."}
          </p>
        </div>
        {Object.keys(live).length ? (
          <div className="sel">
            <span className="lbl gold">Requested · {Object.keys(live).length}</span>
            {Object.values(live).map((r) => <span key={r.id} className="pill g">{requestLabel(r, services)}</span>)}
          </div>
        ) : null}
        <ServicesPicker eventId={event.id} services={services} requests={live} />
        <p className="note">
          Indicative only; not a binding offer. Venue, food, alcohol, vehicles, merch units and talent fees are passed through at cost.
          Full-service events start at $5,000; a single service ordered on its own has a $1,500 minimum.
        </p>
      </section>

      <section className="card" style={{ background: "var(--card2)" }}>
        <div className="grid2" style={{ alignItems: "center" }}>
          <div>
            <div className="lbl gold">(03) A note from LUPFR</div>
            <h2 className="serif" style={{ marginTop: 12, fontSize: 38, lineHeight: 1.1, color: "var(--cream)" }}>
              You bring the vision.<br /><em style={{ fontWeight: 500 }}>We bring it to life.</em>
            </h2>
          </div>
          <div>
            <p style={{ margin: "0 0 16px", color: "var(--mute)" }}>
              {note ? `“${note.text}”` : "Share an idea, ask a question, or let us know what matters most."}
            </p>
            <Link className="btn" href="/client/messages" style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }}>
              Open conversation →
            </Link>
          </div>
        </div>
      </section>
    </>
  )
}
