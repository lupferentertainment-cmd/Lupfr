import type { Metadata } from "next"
import { MessageForm, RefreshOnFocus, ScrollToEnd } from "@/components/portal/message-form"
import { EmptyBox, PageHead } from "@/components/portal/portal-shell"
import { getPortalContext, loadMessages } from "@/lib/portal/data"
import { formatDateTime, messageAuthor } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Messages" }

export default async function PortalMessagesPage() {
  const { client, userId } = await getPortalContext()
  const messages = await loadMessages(client.id)
  return (
    <>
      <PageHead eyebrow={client.name} title="Messages.">Keep the conversation close to the plan.</PageHead>
      <section className="card">
        <div className="head" style={{ marginBottom: 18 }}>
          <h3>Your event conversation</h3>
          <span className="pill">Shared with your client team</span>
        </div>
        <div className="msgs" id="msgs" data-portal-messages>
          {messages.length ? messages.map((m) => (
            <div key={m.id} className={`m${m.author_role === "client" && m.author_id === userId ? " me" : ""}`}>
              <small>{messageAuthor(m, userId)} · {formatDateTime(m.created_at)}</small>
              <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.text}</span>
            </div>
          )) : <EmptyBox title="Start the conversation.">Questions, ideas and event updates all have a place here.</EmptyBox>}
        </div>
        <MessageForm />
      </section>
      <RefreshOnFocus />
      <ScrollToEnd targetId="msgs" count={messages.length} />
    </>
  )
}
