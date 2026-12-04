import type { Metadata } from "next"
import { PortalIcon } from "@/components/portal/icons"
import { PageHead } from "@/components/portal/portal-shell"
import { getPortalContext, loadDocuments } from "@/lib/portal/data"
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
      </div>
      {st ? <span className={`pill ${st.tone}`}>{st.label}</span> : null}
    </div>
  )
}

/** Read-only in step 3 (upload, download and e-signature land in step 5). Internal documents are never selected. */
export default async function PortalDocumentsPage() {
  const { client } = await getPortalContext()
  const docs = await loadDocuments(client.id)
  return (
    <>
      <PageHead eyebrow={client.name} title="Documents." />
      {SECTIONS.map(([cat, title, sub, empty]) => {
        const list = docs.filter((d) => d.category === cat)
        return (
          <section key={cat} className="card grp" data-portal-docs={cat}>
            <div className="gh"><div><h3>{title}</h3><span className="lbl">{sub}</span></div></div>
            {list.length ? list.map((d) => <DocRow key={d.id} d={d} />) : <p className="note" style={{ margin: "10px 0 2px" }}>{empty}</p>}
          </section>
        )
      })}
    </>
  )
}
