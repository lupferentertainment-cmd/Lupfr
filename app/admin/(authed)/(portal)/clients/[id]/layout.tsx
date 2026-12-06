import Link from "next/link"
import { notFound } from "next/navigation"
import type { ReactNode } from "react"
import { ClientTabs } from "./client-tabs"
import { parseUuid } from "@/lib/portal/admin/input"
import { loadAdminClient } from "@/lib/portal/admin/data"

export default async function AdminClientLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const id = parseUuid((await params).id)
  const client = id ? await loadAdminClient(id) : null
  if (!client) notFound()
  return (
    <>
      <div className="cbar" data-admin-client-page={client.id}>
        <Link className="back" href="/admin/clients">← Accounts</Link>
        <b>{client.name}</b>
        {client.type ? <span className="pill">{client.type}</span> : null}
        <ClientTabs clientId={client.id} />
      </div>
      {children}
    </>
  )
}
