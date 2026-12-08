import Link from "next/link"
import { BrandMark, brandVars } from "@/components/portal/brand-mark"
import { isStale } from "@/lib/portal/admin/dashboard"
import { dealDate, dealHref, nextDueLabel, stageTag, type NextStep } from "@/lib/portal/admin/deal"
import type { AdminEvent } from "@/lib/portal/admin/data"
import { STAGE_LABEL, isArchived } from "@/lib/portal/admin/view-model"
import { money } from "@/lib/portal/view-model"

export type DealTableRow = { event: AdminEvent; client: string; next: NextStep }

/**
 * Deals table (mockup "Admin · Deals"): Brand · Client · Event · Date · Stage · Value · Next step. Brand-colored left
 * border; each row links to the deal page. Stacks into cards on phones (CSS `.dtable`). Stale dates in red.
 */
export function DealTable({ rows, today, showClient = true }: { rows: DealTableRow[]; today: string; showClient?: boolean }) {
  if (!rows.length) return <div className="dtable"><p className="emptyc">No deals match.</p></div>
  return (
    <div className={`dtable${showClient ? "" : " noclient"}`} role="table" aria-label="Deals" data-admin-deal-table>
      <div className="dhd" role="row">
        <span role="columnheader">Brand</span>{showClient ? <span role="columnheader">Client</span> : null}<span role="columnheader">Event</span>
        <span role="columnheader">Date</span><span role="columnheader">Stage</span><span role="columnheader" className="rt">Value</span>
        <span role="columnheader">Next step</span>
      </div>
      {rows.map(({ event: e, client, next }) => {
        const tag = stageTag(e.sales_stage)
        const archived = isArchived(e)
        const stale = !archived && isStale(e, today)
        const value = e.private?.value
        return (
          <Link key={e.id} href={dealHref(e.id)} className={`drw${archived ? " arch" : ""}`} style={brandVars(e.brand)} role="row" data-admin-event={e.id}>
            <span className="bt" role="cell"><BrandMark brand={e.brand} size="12px" /></span>
            {showClient ? <span className="cl" role="cell">{client}</span> : null}
            <span className="ev" role="cell">{e.name}</span>
            <span className={`dt${stale ? " late" : ""}`} role="cell" data-admin-stale={stale || undefined}>{dealDate(e, today)}</span>
            <span className="sg" role="cell">
              <span className={`tag${tag.tone ? ` ${tag.tone}` : ""}`}>{archived ? `Lost · ${STAGE_LABEL[e.sales_stage]}` : tag.label}</span>
            </span>
            <span className={`va${value != null ? "" : " none"}`} role="cell">{value != null ? money(value) : "TBD"}</span>
            <span className={`nx${next ? "" : " none"}`} role="cell" data-admin-next title={next?.title}>
              {next ? <>{next.title}{next.due ? <span className={`when${next.late ? " late" : ""}`}>{nextDueLabel(next, today)}</span> : null}</> : <span className="when">—</span>}
            </span>
          </Link>
        )
      })}
    </div>
  )
}
