import type { Metadata } from "next"
import Link from "next/link"
import { SheetForm } from "@/components/portal/admin/action-form"
import { ChipLink, EventFields, clientHref } from "@/components/portal/admin/parts"
import { BrandMark } from "@/components/portal/brand-mark"
import { EmptyBox } from "@/components/portal/portal-shell"
import { createEventAction } from "../actions"
import { DealBadgePill, nextDueText } from "@/components/portal/admin/installments"
import { loadAdminClients, loadAdminEvents, loadAdminPaymentSummaries } from "@/lib/portal/admin/data"
import { dealBadge } from "@/lib/portal/admin/payments"
import { STAGE_LABEL, byDate, clientName, matchesBrand, parseBrandFilter, parseStageFilter } from "@/lib/portal/admin/view-model"
import { formatDate, money } from "@/lib/portal/view-model"
import { PORTAL_BRANDS, SALES_STAGES } from "@/lib/portal/types"

export const metadata: Metadata = { title: "Events" }

function href(stage: string | null, brand: string | null) {
  const q = new URLSearchParams()
  if (stage) q.set("stage", stage)
  if (brand) q.set("brand", brand)
  const s = q.toString()
  return `/admin/events${s ? `?${s}` : ""}`
}

export default async function AdminEventsPage({ searchParams }: { searchParams: Promise<{ stage?: string; brand?: string }> }) {
  const sp = await searchParams
  const stage = parseStageFilter(sp.stage)
  const brand = parseBrandFilter(sp.brand)
  const [clients, all, summaries] = await Promise.all([loadAdminClients(), loadAdminEvents(), loadAdminPaymentSummaries()])
  const events = all.filter((e) => (!stage || e.sales_stage === stage) && matchesBrand(e, brand)).sort(byDate)

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <span className="lbl">{events.length} event{events.length === 1 ? "" : "s"}{stage || brand ? " · filtered" : ""}</span>
        <SheetForm label="+ New deal" title="New deal" action={createEventAction} testId="new-deal" buttonClass="btn pri"><EventFields clients={clients} /></SheetForm>
      </div>
      <div className="filters">
        <div>
          <span className="lbl">Stage</span>
          <ChipLink href={href(null, brand)} on={!stage}>All</ChipLink>
          {SALES_STAGES.map((s) => <ChipLink key={s} href={href(s, brand)} on={stage === s}>{STAGE_LABEL[s]}</ChipLink>)}
        </div>
        <div>
          <span className="lbl">Brand</span>
          <ChipLink href={href(stage, null)} on={!brand}>All</ChipLink>
          {PORTAL_BRANDS.map((b) => <ChipLink key={b} href={href(stage, b)} on={brand === b}><BrandMark brand={b} size="15px" /></ChipLink>)}
          <ChipLink href={href(stage, "tbd")} on={brand === "tbd"}>Brand TBD</ChipLink>
        </div>
      </div>
      {SALES_STAGES.filter((s) => !stage || s === stage).map((s) => {
        const list = events.filter((e) => e.sales_stage === s)
        return (
          <section className="card" style={{ padding: "18px 22px" }} key={s} data-admin-stage={s}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, marginBottom: 6 }}>
              <h3>{STAGE_LABEL[s]}</h3>
              <span className="lbl">{list.length} · {money(list.reduce((t, e) => t + (e.private?.value ?? 0), 0))}</span>
            </div>
            {list.length ? (
              <div className="scroll">
                <table className="etab">
                  <thead><tr><th>Event</th><th>Client</th><th>Date</th><th>Payments</th><th className="n">Value</th><th /></tr></thead>
                  <tbody>
                    {list.map((e) => {
                      const s = summaries.get(e.id)
                      const next = nextDueText(s)
                      return (
                      <tr key={e.id} data-admin-event={e.id}>
                        <td><BrandMark brand={e.brand} size="14px" /><span style={{ display: "block" }}>{e.name}</span></td>
                        <td>{clientName(clients, e.client_id)}</td>
                        <td style={{ whiteSpace: "nowrap" }}>{formatDate(e.date)}</td>
                        <td data-admin-event-payments>
                          <DealBadgePill badge={dealBadge(s)} />
                          {next ? <small style={{ display: "block", color: "var(--mute)", marginTop: 4, whiteSpace: "nowrap" }}>{next}</small> : null}
                        </td>
                        <td className="n">{e.private?.value != null ? money(e.private.value) : "—"}</td>
                        <td className="n"><Link className="btn sm" href={clientHref(e.client_id, "events", e.id)}>Open →</Link></td>
                      </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : <EmptyBox title="None." />}
          </section>
        )
      })}
    </>
  )
}
