import type { Metadata } from "next"
import { ActionForm } from "@/components/portal/admin/action-form"
import { RefreshOnFocus, ScrollToEnd } from "@/components/portal/message-form"
import { EmptyBox } from "@/components/portal/portal-shell"
import { postAdminMessageAction } from "../../../actions"
import { loadAdminMessages } from "@/lib/portal/admin/data"
import { formatDateTime } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Client messages" }

export default async function AdminClientMessagesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const messages = await loadAdminMessages(id)
  return (
    <section className="card">
      <div className="head" style={{ marginBottom: 18 }}><h3>Client conversation</h3><span className="pill">Visible to every client member</span></div>
      <div className="msgs" id="msgs" data-admin-messages>
        {messages.length ? messages.map((m) => (
          <div key={m.id} className={`m${m.author_role === "lupfr" ? " me" : ""}`}>
            <small>{m.author_role === "lupfr" ? "LUPFR" : "Client"} · {formatDateTime(m.created_at)}</small>
            <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.text}</span>
          </div>
        )) : <EmptyBox title="No messages yet." />}
      </div>
      <ActionForm action={postAdminMessageAction} submitLabel="Post →" testId="admin-message">
        <input type="hidden" name="client_id" value={id} />
        <label>Message your client<textarea name="text" required maxLength={4000} placeholder="Share an update…" /></label>
      </ActionForm>
      <RefreshOnFocus />
      <ScrollToEnd targetId="msgs" count={messages.length} />
    </section>
  )
}
