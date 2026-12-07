import type { Metadata } from "next"
import { AdminThread } from "@/components/portal/admin/thread"
import { loadAdminMessages } from "@/lib/portal/admin/data"

export const metadata: Metadata = { title: "Client messages" }

export default async function AdminClientMessagesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <AdminThread clientId={id} messages={await loadAdminMessages(id)} />
}
