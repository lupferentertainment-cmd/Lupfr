import type { Metadata } from "next"
import Link from "next/link"
import { SheetForm } from "@/components/portal/admin/action-form"
import { InviteFields } from "@/components/portal/admin/parts"
import { STAGE_LABEL } from "@/lib/portal/admin/view-model"
import { PageHead } from "@/components/portal/portal-shell"
import { createClientAction } from "../actions"
import { loadAdminClients, loadAdminEvents, loadAdminMemberCounts } from "@/lib/portal/admin/data"

export const metadata: Metadata = { title: "Accounts" }

/** Accounts (table `clients`): one organization, many events, many portal logins. */
export default async function AdminAccountsPage() {
  const [clients, events, members] = await Promise.all([loadAdminClients(), loadAdminEvents(), loadAdminMemberCounts()])
  return (
    <>
      <div className="head">
        <PageHead eyebrow="Organizations" title="Accounts." />
        <SheetForm label="+ New account" title="New account" action={createClientAction} testId="new-client" buttonClass="btn pri">
          <label>Account name<input name="name" required maxLength={200} placeholder="e.g. a chapter, club or company" /></label>
          <label>Type (admin only, e.g. Fraternity, Corporate)<input name="type" maxLength={80} /></label>
          <InviteFields />
        </SheetForm>
      </div>
      <section className="card" data-admin-clients>
        <div className="scroll">
          <table className="cardt">
            <thead><tr><th>Account</th><th>Type</th><th>Events</th><th>People with access</th><th /></tr></thead>
            <tbody>
              {clients.map((c) => {
                const list = events.filter((e) => e.client_id === c.id)
                const n = members.get(c.id) ?? 0
                return (
                  <tr key={c.id} data-admin-client={c.id}>
                    <td>{c.name}</td>
                    <td style={{ color: "var(--mute)" }}>{c.type ?? "—"}</td>
                    <td style={{ color: "var(--mute)" }}>{list.length ? `${list.length} · ${list.map((e) => STAGE_LABEL[e.sales_stage]).join(", ")}` : "No events"}</td>
                    <td>{n ? <span className="pill g">{n} {n === 1 ? "person" : "people"}</span> : <span style={{ color: "var(--dim)" }}>No access</span>}</td>
                    <td className="n"><Link className="btn sm" href={`/admin/clients/${c.id}`}>Open →</Link></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
      <p className="note">Only booked accounts get portal access. Prospects stay admin-only.</p>
    </>
  )
}
