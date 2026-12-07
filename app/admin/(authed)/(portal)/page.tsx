import type { Metadata } from "next"
import Link from "next/link"
import type { CSSProperties } from "react"
import { ActionButton, SheetForm } from "@/components/portal/admin/action-form"
import { SectionHead } from "@/components/portal/admin/admin-shell"
import { EventFields, clientHref } from "@/components/portal/admin/parts"
import { BrandMark, brandVars } from "@/components/portal/brand-mark"
import { createEventAction, toggleTodoAdminAction } from "./actions"
import {
  brandCards, boardColumns, clientPaymentsDue, dashboardKpis, dueThisWeek, firstName, greetingParts, isSoon, shortWhen, split,
  tileStatus, upcomingEvents,
} from "@/lib/portal/admin/dashboard"
import {
  loadAdminClients, loadAdminEvents, loadAdminInstallments, loadAdminPaymentSummaries, loadAdminTodos,
} from "@/lib/portal/admin/data"
import { formatCents } from "@/lib/portal/admin/payments"
import { clientName, parseBrandFilter } from "@/lib/portal/admin/view-model"
import { requireAdminSession } from "@/lib/admin-auth"
import { money, todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Portal dashboard" }

/** "$77,500" → "$77.5K" for the small legends. */
const compact = (n: number) => (n >= 10_000 ? `$${Math.round(n / 100) / 10}K` : money(n))
const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]

/** Dashboard v2 (docs/portal/PORTAL_DESIGN_V2.md → Admin → Dashboard). */
export default async function AdminDashboardPage({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  const brand = parseBrandFilter((await searchParams).brand)
  const today = todayInPortalTz()
  const [session, clients, events, installments, summaries, todos] = await Promise.all([
    requireAdminSession(), loadAdminClients(), loadAdminEvents(), loadAdminInstallments(), loadAdminPaymentSummaries(), loadAdminTodos(),
  ])
  const { greeting, kicker } = greetingParts()
  const name = firstName(session?.username ?? "")
  const kpi = dashboardKpis(events, summaries.values(), today)
  const [qPct, sPct] = split(kpi.quoting, kpi.sent)
  const [cPct, oPct] = split(kpi.collected, kpi.outstanding)
  const upcoming = upcomingEvents(events, todos, today)
  const cards = brandCards(events, today)
  const columns = boardColumns(events, brand, todos, today)
  const due = dueThisWeek(todos, today)
  const pay = clientPaymentsDue(installments, today)
  const nameOf = (id: string) => clientName(clients, id)
  const brandHref = (b: string) => (brand === b ? "/admin" : `/admin?brand=${encodeURIComponent(b)}`)

  return (
    <>
      <div className="dhead">
        <div>
          <div className="lbl gold">{kicker}</div>
          <h1 className="gt">{greeting}{name ? <>, <em>{name}</em></> : null}</h1>
        </div>
        <div className="dbtns">
          <SheetForm label="+ Deal" title="New deal" action={createEventAction} testId="new-deal" buttonClass="btn">
            <EventFields clients={clients} />
          </SheetForm>
          <SheetForm label="+ Event" title="New event (booked)" action={createEventAction} testId="new-event" buttonClass="btn pri">
            <EventFields clients={clients} defaultStage="booked" />
          </SheetForm>
        </div>
      </div>

      <section className="kpi3" data-admin-kpis>
        <div data-admin-kpi="pipeline">
          <div className="lbl">Pipeline</div>
          <b className="kv">{money(kpi.pipeline)}</b>
          <div className="sbar"><i style={{ width: `${qPct}%`, background: "#6E6A62" }} /><i style={{ width: `${sPct}%`, background: "var(--champ)" }} /></div>
          <div className="sleg">
            <span><i style={{ background: "#6E6A62" }} />Quoting {compact(kpi.quoting)}</span>
            <span><i style={{ background: "var(--champ)" }} />Sent {compact(kpi.sent)}</span>
          </div>
        </div>
        <div data-admin-kpi="booked">
          <div className="lbl">Booked</div>
          <b className="kv gt">{money(kpi.booked)}</b>
          <div className="sbar"><i style={{ width: `${cPct}%`, background: "var(--brass)" }} /><i style={{ width: `${oPct}%`, background: "#3A3631" }} /></div>
          <div className="sleg">
            <span><i style={{ background: "#B2935E" }} />Collected {money(kpi.collected)}</span>
            <span><i style={{ background: "#3A3631" }} />Outstanding {money(kpi.outstanding)}</span>
          </div>
        </div>
        <div data-admin-kpi="upcoming">
          <div className="lbl">Upcoming</div>
          {upcoming.length ? upcoming.map(({ event: e, tentative, done, total }) => (
            <Link className="ev2" key={e.id} href={clientHref(e.client_id, "events", e.id)} data-admin-upcoming={e.id}>
              <span className="dbox"><small>{MON[Number(e.date!.slice(5, 7)) - 1]}</small><b>{e.date!.slice(8, 10)}</b></span>
              <span className="et">
                <span className="en">{e.name}</span>
                {tentative || !total ? <span className="es">{nameOf(e.client_id)}</span>
                  : <span className="pbar"><i className="d" style={{ width: `${Math.round((done / total) * 100)}%` }} /></span>}
              </span>
              {tentative ? <span className="tag warn">Tentative</span>
                : total ? <span className="tag ok">{done}/{total}</span> : <span className="tag ok">Booked</span>}
            </Link>
          )) : <p className="note" style={{ margin: "12px 0 0" }}>No dated events coming up.</p>}
        </div>
      </section>

      <section className="dsec">
        <SectionHead label="(01) Brands"><span className="lbl">Tap a brand to filter</span></SectionHead>
        <div className="brands">
          {cards.map((t) => (
            <Link key={t.brand} href={brandHref(t.brand)} scroll={false} className={`btile${brand === t.brand ? " on" : ""}`}
              style={{ ...brandVars(t.brand), textDecoration: "none" }} aria-pressed={brand === t.brand} data-admin-brand={t.brand}>
              <BrandMark brand={t.brand} size="22px" />
              <span className="bn"><span>{t.count} deal{t.count === 1 ? "" : "s"}</span><span>{money(t.total)}</span></span>
            </Link>
          ))}
        </div>
      </section>

      <section className="dsec">
        <SectionHead label={`(02) Pipeline${brand ? ` · ${brand === "tbd" ? "Brand TBD" : brand}` : ""}`}>
          {brand ? <Link className="btn sm" href="/admin" scroll={false}>Show all brands</Link> : null}
        </SectionHead>
        <div className="board" data-admin-board>
          {columns.map((col, i) => (
            <div className="bcol" key={col.stage} data-admin-col={col.stage}>
              <div className="bch">
                <div className="r1">
                  <span className="nm"><span className="ix">0{i + 1}</span>{col.label}</span>
                  <span className="cnt">{col.deals.length} deal{col.deals.length === 1 ? "" : "s"}</span>
                </div>
                <div className={`tot${col.total ? "" : " zero"}`}>{money(col.total)}</div>
              </div>
              <div className="blist">
                {col.deals.length ? col.deals.map((e) => {
                  const st = tileStatus(e, col.stage, summaries.get(e.id))
                  const v = e.private?.value
                  return (
                    <Link key={e.id} className="tile" href={clientHref(e.client_id, "events", e.id)} data-admin-deal={e.id}
                      style={{ ...brandVars(e.brand), "--bl": e.brand ? "var(--bc)" : "var(--gold)" } as CSSProperties}>
                      <span className="tt">
                        <BrandMark brand={e.brand} size="12px" />
                        <span className={`wd${isSoon(e.date, today) ? " hot" : ""}`}>{shortWhen(e, today)}</span>
                      </span>
                      <b>{nameOf(e.client_id)}</b>
                      <small>{e.name}</small>
                      <span className="tr">
                        <span className={`tv${v ? "" : " none"}`}>{v ? money(v) : "TBD"}</span>
                        <span className={`tag ${st.tone}`}>{st.label}</span>
                      </span>
                    </Link>
                  )
                }) : <span className="bempty">No deals</span>}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="dsec">
        <SectionHead label="(03) This week" />
        <div className="wk">
          <div className="card wkp" data-admin-due>
            <div className="wkh"><h3>Due this week</h3><span className="lbl">All deals</span></div>
            {due.length ? due.map(({ todo: t, late, when }) => (
              <div className="wr" key={t.id} data-admin-todo={t.id}>
                <ActionButton action={toggleTodoAdminAction} fields={{ id: t.id }} className="chk" ariaLabel={`Mark done: ${t.title}`} testId="todo-toggle">{""}</ActionButton>
                <span className="wt">
                  <span>{t.title}</span>
                  <small>{nameOf(t.client_id)}{t.owner === "client" ? " · Client" : ""}</small>
                </span>
                <span className={`tag${late ? " bad" : ""}`}>{when}</span>
              </div>
            )) : <p className="note">Nothing due this week.</p>}
          </div>
          <div className="card wkp" data-admin-paydue>
            <div className="wkh"><h3>Client payments · 60 days</h3><span className="lbl">Due in</span></div>
            {pay.length ? pay.map(({ installment: p, due: d, late }) => (
              <Link className="cash" key={p.id} href={clientHref(p.client_id, "payments")} data-admin-paydue-row={p.id}>
                <span className={`dt${late ? " late" : ""}`}>{MON[Number(d.slice(5, 7)) - 1]} {Number(d.slice(8, 10))}</span>
                <span className="cl">{p.label} · {nameOf(p.client_id)}</span>
                <span className={late ? "late" : "in"}>{late ? `${formatCents(p.amount_cents)} late` : `+${formatCents(p.amount_cents)}`}</span>
              </Link>
            )) : <p className="note">No client payments due in the next 60 days.</p>}
          </div>
        </div>
      </section>
    </>
  )
}
