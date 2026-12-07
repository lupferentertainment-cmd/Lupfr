import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { clientHref } from "@/components/portal/admin/parts"
import { AdminThread } from "@/components/portal/admin/thread"
import { parseUuid } from "@/lib/portal/admin/input"
import { loadAdminClient, loadAdminMessages } from "@/lib/portal/admin/data"

export const metadata: Metadata = { title: "Conversation" }

/** One conversation opened from the Inbox: thread + reply box. Opening it marks it read (MarkThreadRead). */
export default async function AdminInboxThreadPage({ params }: { params: Promise<{ clientId: string }> }) {
  const id = parseUuid((await params).clientId)
  const client = id ? await loadAdminClient(id) : null
  if (!id || !client) notFound()
  return (
    <>
      <div className="cbar" data-admin-inbox-thread={client.id}>
        <Link className="back" href="/admin/inbox">← Inbox</Link>
        <b>{client.name}</b>
        <Link className="btn sm" href={clientHref(client.id)} style={{ marginLeft: "auto" }}>Open account →</Link>
      </div>
      <AdminThread clientId={client.id} messages={await loadAdminMessages(client.id)} title="Conversation" />
    </>
  )
}
