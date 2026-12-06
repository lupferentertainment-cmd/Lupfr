import type { Metadata } from "next"
import Link from "next/link"
import { SheetForm } from "@/components/portal/admin/action-form"
import { SectionHead } from "@/components/portal/admin/admin-shell"
import { ClientTag, DealCard, EventFields, Stat, clientHref } from "@/components/portal/admin/parts"
import { BrandMark, brandVars } from "@/components/portal/brand-mark"
import { EmptyBox } from "@/components/portal/portal-shell"
import { createEventAction } from "./actions"
import { DealBadgePill } from "@/components/portal/admin/installments"
import {
  loadAdminClients, loadAdminEvents, loadAdminInstallments, loadAdminMessages, loadAdminPaymentSummaries, loadAdminTodos,
} from "@/lib/portal/admin/data"
import { dealBadge } from "@/lib/portal/admin/payments"
import {
  BRAND_TAGLINE, brandTiles, clientName, needsAttention, parseBrandFilter, pipelineColumns, pipelineStats,
} from "@/lib/portal/admin/view-model"
import { formatDate, money } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Portal dashboard" }

export default async function AdminDashboardPage({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  const brand = parseBrandFilter((await searchParams).brand)
  const [clients, events, installments, summaries, todos, messages] = await Promise.all([
    loadAdminClients(), loadAdminEvents(), loadAdminInstallments(), loadAdminPaymentSummaries(), loadAdminTodos(), loadAdminMessages(),
  ])
  const stats = pipelineStats(events, summaries.values())
  const tiles = brandTiles(events)
  const columns = pipelineColumns(events, brand)
  const attention = needsAttention(todos, installments, messages)

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <span className="lbl">{stats.active} active deal{stats.active === 1 ? "" : "s"} · {clients.length} clients</span>
        <SheetForm label="+ New deal" title="New deal" action={createEventAction} testId="new-deal" buttonClass="btn pri">
          <EventFields clients={clients} />
        </SheetForm>
      </div>

      <section className="grid3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))" }} data-admin-stats>
        <Stat label="Prospective budgets" value={money(stats.prospective)} note={`${stats.prospectCount} open deals · ${stats.noBudget} without a budget yet`} />
        <Stat label="Booked revenue" value={money(stats.booked)} note={`${stats.bookedCount} booked or delivered`} />
        <Stat label="Collected" value={money(stats.collected)} note="Stripe + check/Zelle" />
        <Stat label="Outstanding" value={money(stats.outstanding)} note="Contracted, not yet paid" gold />
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <SectionHead label="(01) Brands"><span className="lbl">Tap a brand to filter</span></SectionHead>
        <div className="brands">
          {tiles.map((t) => (
            <Link key={t.brand} href={brand === t.brand ? "/admin" : `/admin?brand=${encodeURIComponent(t.brand)}`}
              className={`btile${brand === t.brand ? " on" : ""}`} style={{ ...brandVars(t.brand), textDecoration: "none" }}
              aria-pressed={brand === t.brand} title={BRAND_TAGLINE[t.brand]}>
              <BrandMark brand={t.brand} size="22px" />
              <span className="bt">{BRAND_TAGLINE[t.brand]}</span>
              <span className="bn"><span>{t.count} deal{t.count === 1 ? "" : "s"}</span><span>{money(t.total)}</span></span>
            </Link>
          ))}
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <SectionHead label={`(02) Pipeline${brand ? ` · ${brand === "tbd" ? "Brand TBD" : brand}` : ""}`}>
          {brand ? <Link className="btn sm" href="/admin">Show all brands</Link> : null}
        </SectionHead>
        <div className="scroll">
          <div className="pipe" data-admin-pipeline>
            {columns.map((col) => (
              <div className="pcol" key={col.stage} data-admin-stage={col.stage}>
                <div className="ph"><span>{col.label}</span><span>{col.events.length} · {money(col.total)}</span></div>
                {col.events.length
                  ? col.events.map((e) => (
                    <DealCard key={e.id} event={e} clientName={clientName(clients, e.client_id)} payment={<DealBadgePill badge={dealBadge(summaries.get(e.id))} />} />
                  ))
                  : <span className="note" style={{ padding: "4px 2px" }}>—</span>}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="card" data-admin-attention>
        <div className="lbl gold" style={{ marginBottom: 4 }}>(03) Needs attention</div>
        {attention.length ? attention.map((x, i) => (
          <div className="row" key={`${x.kind}-${i}`}>
            <span className={`pill${x.kind === "Payment" ? " g" : ""}`} style={{ minWidth: 86, justifyContent: "center" }}>{x.kind}</span>
            <div className="f">
              <span style={{ overflowWrap: "anywhere" }}>{x.text.length > 140 ? `${x.text.slice(0, 140)}…` : x.text}</span>
              <ClientTag name={clientName(clients, x.clientId)} />
            </div>
            <span style={{ whiteSpace: "nowrap", color: "var(--mute)", fontSize: 14 }}>{x.date ? formatDate(x.date) : ""}</span>
            <Link className="btn sm" href={clientHref(x.clientId, x.kind === "Reply" ? "messages" : x.kind === "Payment" ? "payments" : "todos")}>Open →</Link>
          </div>
        )) : <EmptyBox title="All clear.">Nothing waiting on LUPFR.</EmptyBox>}
      </section>
    </>
  )
}
