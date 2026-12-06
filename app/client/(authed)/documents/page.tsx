import type { Metadata } from "next"
import { PortalIcon } from "@/components/portal/icons"
import { PageHead } from "@/components/portal/portal-shell"
import { getPortalContext, loadDocuments, loadEvents } from "@/lib/portal/data"
import { dayLabel, pacificDay } from "@/lib/portal/client-payments"
import { todayInPortalTz } from "@/lib/portal/view-model"
import { documentStatus, formatDate, safeHttpsUrl } from "@/lib/portal/view-model"
import type { ClientDocumentRow } from "@/lib/portal/types"

export const metadata: Metadata = { title: "Documents" }

const SECTIONS = [
  ["agreement", "Agreement", "Your event agreement and change orders", "Your event agreement will appear here once it’s ready."],
  ["shared", "Shared files", "Plans, guest lists and inspiration", "Files you and your producer share will appear here."],
] as const

function DocRow({ d }: { d: ClientDocumentRow }) {
  const link = safeHttpsUrl(d.link)
  const st = documentStatus(d)
  const created = d.created_at.slice(0, 10)
  return (
    <div className="drow" data-portal-doc={d.id}>
      <span className="dic"><PortalIcon name={link ? "link" : "file"} strokeWidth={1.8} /></span>
      <div className="f">
        {link ? <a href={link} target="_blank" rel="noopener noreferrer">{d.name} ↗</a> : <b>{d.name}</b>}
        <small>{[d.kind, formatDate(created), d.created_by_role === "client" ? "You" : "LUPFR"].filter(Boolean).join(" · ")}</small>
        {st?.tone === "text" ? <small className="dnote" data-portal-doc-status>{st.label}</small> : null}
      </div>
      {st && st.tone !== "text" ? <span className={`pill ${st.tone}`} data-portal-doc-status>{st.label}</span> : null}
    </div>
  )
}

/** Read-only in step 3 (upload, download and e-signature land in step 5). Internal documents are never selected. */
export default async function PortalDocumentsPage() {
  const { client } = await getPortalContext()
  const [docs, events] = await Promise.all([loadDocuments(client.id), loadEvents(client.id)])
  const today = todayInPortalTz()
  // Signed contracts uploaded by LUPFR (Phase 4): downloaded through a 60s signed URL after a membership check.
  const contracts = events.filter((e) => e.contract_status === "signed" && e.has_signed_contract)
  return (
    <>
      <PageHead eyebrow={client.name} title="Documents." />
      {SECTIONS.map(([cat, title, sub, empty]) => {
        const list = docs.filter((d) => d.category === cat)
        const signed = cat === "agreement" ? contracts : []
        return (
          <section key={cat} className="card grp" data-portal-docs={cat}>
            <div className="gh"><div><h3>{title}</h3><span className="lbl">{sub}</span></div></div>
            {signed.map((e) => (
              <div key={e.id} className="drow" data-portal-signed-contract={e.id}>
                <span className="dic"><PortalIcon name="file" strokeWidth={1.8} /></span>
                <div className="f">
                  <a href={`/api/portal/contract/${e.id}`} target="_blank" rel="noopener">Signed contract — {e.name} ↗</a>
                  <small>{["PDF", e.signed_at ? `Signed ${dayLabel(pacificDay(e.signed_at), today)}` : null, "LUPFR"].filter(Boolean).join(" · ")}</small>
                </div>
                <span className="pill ok">Signed</span>
              </div>
            ))}
            {list.length ? list.map((d) => <DocRow key={d.id} d={d} />) : signed.length ? null : <p className="note" style={{ margin: "10px 0 2px" }}>{empty}</p>}
          </section>
        )
      })}
    </>
  )
}
