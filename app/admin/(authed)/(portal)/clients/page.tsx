import type { Metadata } from "next"
import Link from "next/link"
import { SheetForm } from "@/components/portal/admin/action-form"
import { STAGE_LABEL } from "@/lib/portal/admin/view-model"
import { PageHead } from "@/components/portal/portal-shell"
import { createClientAction } from "../actions"
import { loadAdminClients, loadAdminEvents, loadAdminMemberCounts } from "@/lib/portal/admin/data"

export const metadata: Metadata = { title: "Clients" }

export default async function AdminClientsPage() {
  const [clients, events, members] = await Promise.all([loadAdminClients(), loadAdminEvents(), loadAdminMemberCounts()])
  return (
    <>
      <div className="head">
        <PageHead eyebrow="All clients" title="Clients." />
        <SheetForm label="+ New client" title="New client" action={createClientAction} testId="new-client" buttonClass="btn pri">
          <label>Client name<input name="name" required maxLength={200} /></label>
          <label>Type (admin only, e.g. Fraternity, Corporate)<input name="type" maxLength={80} /></label>
        </SheetForm>
      </div>
      <section className="card" data-admin-clients>
        <div className="scroll">
          <table className="cardt">
            <thead><tr><th>Client</th><th>Type</th><th>Events</th><th>Portal members</th><th /></tr></thead>
            <tbody>
              {clients.map((c) => {
                const list = events.filter((e) => e.client_id === c.id)
                const n = members.get(c.id) ?? 0
                return (
                  <tr key={c.id} data-admin-client={c.id}>
                    <td>{c.name}</td>
                    <td style={{ color: "var(--mute)" }}>{c.type ?? "—"}</td>
                    <td style={{ color: "var(--mute)" }}>{list.length ? list.map((e) => STAGE_LABEL[e.sales_stage]).join(", ") : "No events"}</td>
                    <td>{n ? <span className="pill g">{n} member{n === 1 ? "" : "s"}</span> : <span style={{ color: "var(--dim)" }}>No access</span>}</td>
                    <td className="n"><Link className="btn sm" href={`/admin/clients/${c.id}`}>Open →</Link></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
      <p className="note">Only booked clients get portal members. Prospects stay admin-only.</p>
    </>
  )
}
