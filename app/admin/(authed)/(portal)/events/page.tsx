import type { Metadata } from "next"
import { SheetForm } from "@/components/portal/admin/action-form"
import { DealTable } from "@/components/portal/admin/deal-table"
import { ChipLink, EventFields } from "@/components/portal/admin/parts"
import { BrandMark } from "@/components/portal/brand-mark"
import { createEventAction } from "../actions"
import { chipCounts, dealsSummary, matchesQuery, nextStep, parseDealChip, sortDeals, type DealChip } from "@/lib/portal/admin/deal"
import { loadAdminClients, loadAdminEvents, loadAdminTodos } from "@/lib/portal/admin/data"
import { STAGE_LABEL, clientName, isArchived, matchesBrand, parseBrandFilter } from "@/lib/portal/admin/view-model"
import { money, todayInPortalTz } from "@/lib/portal/view-model"
import { PORTAL_BRANDS, SALES_STAGES } from "@/lib/portal/types"

export const metadata: Metadata = { title: "Deals" }

type Params = { stage?: string; brand?: string; q?: string }

function href(p: { stage?: string | null; brand?: string | null; q?: string | null }) {
  const s = new URLSearchParams()
  if (p.stage && p.stage !== "all") s.set("stage", p.stage)
  if (p.brand) s.set("brand", p.brand)
  if (p.q) s.set("q", p.q)
  const qs = s.toString()
  return `/admin/events${qs ? `?${qs}` : ""}`
}

/**
 * Deals list (docs/portal/PORTAL_DESIGN_V2.md → Deals list; mockup "Admin · Deals"). One table: search, stage chips
 * with counts (archived/lost deals only under Archived), brand chips. Rows open the deal page.
 * "Upload signed agreement" arrives with contract import (phase 5); hidden until then (owner, 2026-12-08).
 */
export default async function AdminDealsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams
  const chip: DealChip = parseDealChip(sp.stage)
  const brand = parseBrandFilter(sp.brand)
  const q = (typeof sp.q === "string" ? sp.q : "").slice(0, 80)
  const today = todayInPortalTz()
  const [clients, events, todos] = await Promise.all([loadAdminClients(), loadAdminEvents(), loadAdminTodos()])
  const nameOf = (id: string) => clientName(clients, id)
  const sum = dealsSummary(events)
  const counts = chipCounts(events.filter((e) => matchesBrand(e, brand) && matchesQuery(e, nameOf(e.client_id), q)))
  const shown = events.filter((e) =>
    matchesBrand(e, brand) && matchesQuery(e, nameOf(e.client_id), q)
    && (chip === "archived" ? isArchived(e) : !isArchived(e) && (chip === "all" || e.sales_stage === chip)))
  const rows = sortDeals(shown.map((e) => ({ event: e, client: nameOf(e.client_id), next: nextStep(e, todos, today) })))
  const chips: [DealChip, string][] = [["all", "All"], ...SALES_STAGES.map((s) => [s, STAGE_LABEL[s]] as [DealChip, string]), ["archived", "Archived"]]

  return (
    <>
      <div className="dhead">
        <div>
          <div className="lbl gold" data-admin-deals-summary>{sum.count} deal{sum.count === 1 ? "" : "s"} · {money(sum.open)} open · {money(sum.booked)} booked</div>
          <h1 className="gt">Deals</h1>
        </div>
        <div className="dbtns">
          <SheetForm label="+ Deal" title="New deal" action={createEventAction} testId="new-deal" buttonClass="btn pri"><EventFields clients={clients} /></SheetForm>
        </div>
      </div>

      <div className="fbar">
        <form action="/admin/events" method="get" role="search" className="dsearch">
          {chip !== "all" ? <input type="hidden" name="stage" value={chip} /> : null}
          {brand ? <input type="hidden" name="brand" value={brand} /> : null}
          <label className="sr-only" htmlFor="deal-q">Search deals</label>
          <input id="deal-q" type="search" name="q" defaultValue={q} placeholder="Search client or event" data-admin-deal-search />
          <button type="submit" className="btn sm">Search</button>
          {q ? <a className="btn sm" href={href({ stage: chip, brand })}>Clear</a> : null}
        </form>
        <div className="chips" role="group" aria-label="Stage" data-admin-stage-chips>
          {chips.map(([k, label]) => (
            <ChipLink key={k} href={href({ stage: k, brand, q })} on={chip === k}>{label}<span className="cc">{counts[k]}</span></ChipLink>
          ))}
        </div>
        <div className="chips" role="group" aria-label="Brand" data-admin-brand-chips>
          <ChipLink href={href({ stage: chip, q })} on={!brand}>All brands</ChipLink>
          {PORTAL_BRANDS.map((b) => <ChipLink key={b} href={href({ stage: chip, brand: b, q })} on={brand === b}><BrandMark brand={b} size="13px" /></ChipLink>)}
          <ChipLink href={href({ stage: chip, brand: "tbd", q })} on={brand === "tbd"}>Brand TBD</ChipLink>
        </div>
      </div>

      <DealTable rows={rows} today={today} />
      {chip === "archived" ? <p className="note">Lost deals. Open one and use ⋯ → Restore to put it back on the board.</p> : null}
    </>
  )
}
