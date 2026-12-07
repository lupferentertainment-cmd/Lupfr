import { ActionForm } from "@/components/portal/admin/action-form"
import { MarkThreadRead } from "@/components/portal/admin/mark-read"
import { RefreshOnFocus, ScrollToEnd } from "@/components/portal/message-form"
import { EmptyBox } from "@/components/portal/portal-shell"
import { postAdminMessageAction } from "@/app/admin/(authed)/(portal)/actions"
import type { MessageRow } from "@/lib/portal/types"
import { formatDateTime } from "@/lib/portal/view-model"

/** One client conversation + reply box. Used by /admin/inbox/[clientId] and the account's Messages tab. */
export function AdminThread({ clientId, messages, title = "Client conversation" }: { clientId: string; messages: MessageRow[]; title?: string }) {
  return (
    <section className="card">
      <div className="head" style={{ marginBottom: 18 }}><h3>{title}</h3><span className="pill">Visible to every client member</span></div>
      <div className="msgs" id="msgs" data-admin-messages>
        {messages.length ? messages.map((m) => (
          <div key={m.id} className={`m${m.author_role === "lupfr" ? " me" : ""}`}>
            <small>{m.author_role === "lupfr" ? "LUPFR" : "Client"} · {formatDateTime(m.created_at)}</small>
            <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.text}</span>
          </div>
        )) : <EmptyBox title="No messages yet." />}
      </div>
      <ActionForm action={postAdminMessageAction} submitLabel="Send reply →" testId="admin-message">
        <input type="hidden" name="client_id" value={clientId} />
        <label>Reply<textarea name="text" required maxLength={4000} placeholder="Write a reply…" /></label>
      </ActionForm>
      <RefreshOnFocus />
      <ScrollToEnd targetId="msgs" count={messages.length} />
      <MarkThreadRead clientId={clientId} count={messages.length} />
    </section>
  )
}
