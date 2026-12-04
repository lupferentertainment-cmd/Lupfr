import type { Metadata } from "next"
import Link from "next/link"
import { clientHref } from "@/components/portal/admin/parts"
import { PageHead } from "@/components/portal/portal-shell"
import { loadAdminClients, loadAdminMessages } from "@/lib/portal/admin/data"
import { inboxThreads } from "@/lib/portal/admin/view-model"
import { formatDateTime } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Inbox" }

export default async function AdminInboxPage() {
  const [clients, messages] = await Promise.all([loadAdminClients(), loadAdminMessages()])
  const threads = inboxThreads(messages)
  const withThread = new Set(threads.map((t) => t.clientId))
  const quiet = clients.filter((c) => !withThread.has(c.id))
  const name = (id: string) => clients.find((c) => c.id === id)?.name ?? "Unknown client"
  return (
    <>
      <PageHead eyebrow="All clients" title="Inbox.">Every client conversation.</PageHead>
      <section className="card" data-admin-inbox>
        {threads.map((t) => (
          <div className="row" key={t.clientId} data-admin-thread={t.clientId}>
            <div className="f">
              <b>{name(t.clientId)}</b>{t.replyNeeded ? <> <span className="pill g">Reply needed</span></> : null}
              <small style={{ display: "block", color: "var(--mute)", overflowWrap: "anywhere" }}>
                {t.last.author_role === "lupfr" ? "LUPFR" : "Client"}: {t.last.text.length > 120 ? `${t.last.text.slice(0, 120)}…` : t.last.text} · {formatDateTime(t.last.created_at)}
              </small>
            </div>
            <Link className="btn sm" href={clientHref(t.clientId, "messages")}>Open →</Link>
          </div>
        ))}
        {quiet.map((c) => (
          <div className="row" key={c.id}>
            <div className="f"><b>{c.name}</b><small style={{ display: "block", color: "var(--dim)" }}>No messages yet</small></div>
            <Link className="btn sm" href={clientHref(c.id, "messages")}>Open →</Link>
          </div>
        ))}
      </section>
    </>
  )
}
