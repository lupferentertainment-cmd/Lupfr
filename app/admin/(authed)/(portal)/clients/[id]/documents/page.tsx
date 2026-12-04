import type { Metadata } from "next"
import { DocumentSection } from "@/components/portal/admin/parts"
import { loadAdminDocuments, loadAdminEvents } from "@/lib/portal/admin/data"
import { DOC_CATEGORIES } from "@/lib/portal/admin/input"

export const metadata: Metadata = { title: "Client documents" }

export default async function AdminClientDocumentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [documents, events] = await Promise.all([loadAdminDocuments(id), loadAdminEvents(id)])
  return (
    <>
      {DOC_CATEGORIES.map((c) => (
        <DocumentSection key={c} clientId={id} category={c} documents={documents.filter((d) => d.category === c)} events={events} />
      ))}
      <p className="note">Links only for now (https). File uploads come in the next step.</p>
    </>
  )
}
