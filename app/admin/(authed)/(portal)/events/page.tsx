import type { Metadata } from "next"
import Link from "next/link"
import { ActionButton, SheetForm } from "@/components/portal/admin/action-form"
import { ChipLink, EventFields, clientHref } from "@/components/portal/admin/parts"
import { BrandMark } from "@/components/portal/brand-mark"
import { EmptyBox } from "@/components/portal/portal-shell"
import { createEventAction, setDealArchivedAction } from "../actions"
import { DealBadgePill, nextDueText } from "@/components/portal/admin/installments"
import { isDelivered, isStale } from "@/lib/portal/admin/dashboard"
import { loadAdminClients, loadAdminEvents, loadAdminPaymentSummaries, type AdminEvent } from "@/lib/portal/admin/data"
import { dealBadge } from "@/lib/portal/admin/payments"
import { STAGE_LABEL, byDate, clientName, isArchived, matchesBrand, parseBrandFilter, parseStageFilter } from "@/lib/portal/admin/view-model"
import { formatDate, money, todayInPortalTz } from "@/lib/portal/view-model"
import { PORTAL_BRANDS, SALES_STAGES } from "@/lib/portal/types"

export const metadata: Metadata = { title: "Deals" }

function href(stage: string | null, brand: string | null) {
  const q = new URLSearchParams()
  if (stage) q.set("stage", stage)
  if (brand) q.set("brand", brand)
  const s = q.toString()
  return `/admin/events${s ? `?${s}` : ""}`
}

/**
 * Deals list: every deal grouped by stage (Lead / Quoting / Sent / Signed), delivered events included under Signed.
 * Lost deals ("Archive (lost)", not a stage) sit in their own Archived group, where they can be restored.
 */
export default async function AdminEventsPage({ searchParams }: { searchParams: Promise<{ stage?: string; brand?: string }> }) {
  const sp = await searchParams
  const stage = parseStageFilter(sp.stage)
  const brand = parseBrandFilter(sp.brand)
  const today = todayInPortalTz()
  const [clients, all, summaries] = await Promise.all([loadAdminClients(), loadAdminEvents(), loadAdminPaymentSummaries()])
  const branded = all.filter((e) => matchesBrand(e, brand)).sort(byDate)
  const groups: { key: string; title: string; list: AdminEvent[] }[] = [
    ...SALES_STAGES.map((s) => ({ key: s, title: STAGE_LABEL[s], list: branded.filter((e) => e.sales_stage === s && !isArchived(e)) })),
    { key: "archived", title: "Archived (lost)", list: branded.filter(isArchived) },
  ].filter((g) => !stage || g.key === stage)
  const shown = groups.reduce((n, g) => n + g.list.length, 0)

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <span className="lbl">{shown} deal{shown === 1 ? "" : "s"}{stage || brand ? " · filtered" : ""}</span>
        <SheetForm label="+ New deal" title="New deal" action={createEventAction} testId="new-deal" buttonClass="btn pri"><EventFields clients={clients} /></SheetForm>
      </div>
      <div className="filters">
        <div>
          <span className="lbl">Stage</span>
          <ChipLink href={href(null, brand)} on={!stage}>All</ChipLink>
          {SALES_STAGES.map((s) => <ChipLink key={s} href={href(s, brand)} on={stage === s}>{STAGE_LABEL[s]}</ChipLink>)}
          <ChipLink href={href("archived", brand)} on={stage === "archived"}>Archived</ChipLink>
        </div>
        <div>
          <span className="lbl">Brand</span>
          <ChipLink href={href(stage, null)} on={!brand}>All</ChipLink>
          {PORTAL_BRANDS.map((b) => <ChipLink key={b} href={href(stage, b)} on={brand === b}><BrandMark brand={b} size="15px" /></ChipLink>)}
          <ChipLink href={href(stage, "tbd")} on={brand === "tbd"}>Brand TBD</ChipLink>
        </div>
      </div>
      {groups.map(({ key, title, list }) => (
        <section className="card" style={{ padding: "18px 22px" }} key={key} data-admin-stage={key}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, marginBottom: 6 }}>
            <h3>{title}</h3>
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
                    const stale = !isArchived(e) && isStale(e, today)
                    return (
                      <tr key={e.id} data-admin-event={e.id}>
                        <td>
                          <BrandMark brand={e.brand} size="14px" />
                          <span style={{ display: "block" }}>{e.name}</span>
                          {key === "archived" ? <small style={{ color: "var(--mute)" }}>Was {STAGE_LABEL[e.sales_stage]}</small> : null}
                          {key === "signed" && isDelivered(e, today) ? <small style={{ color: "var(--mute)" }}>Delivered</small> : null}
                        </td>
                        <td>{clientName(clients, e.client_id)}</td>
                        <td style={{ whiteSpace: "nowrap", color: stale ? "#E8907A" : undefined }} data-admin-stale={stale || undefined}>{formatDate(e.date)}</td>
                        <td data-admin-event-payments>
                          <DealBadgePill badge={dealBadge(s)} />
                          {next ? <small style={{ display: "block", color: "var(--mute)", marginTop: 4, whiteSpace: "nowrap" }}>{next}</small> : null}
                        </td>
                        <td className="n">{e.private?.value != null ? money(e.private.value) : "—"}</td>
                        <td className="n" style={{ whiteSpace: "nowrap" }}>
                          {key === "archived" ? (
                            <ActionButton action={setDealArchivedAction} fields={{ event_id: e.id, archived: "0" }} testId="restore-deal">Restore</ActionButton>
                          ) : null}{" "}
                          <Link className="btn sm" href={clientHref(e.client_id, "events", e.id)}>Open →</Link>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : <EmptyBox title="None." />}
        </section>
      ))}
    </>
  )
}
