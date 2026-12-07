import type { Metadata } from "next"
import Link from "next/link"
import { ChipLink } from "@/components/portal/admin/parts"
import { EmptyBox, PageHead } from "@/components/portal/portal-shell"
import { loadAdminClients, loadAdminMessages, loadThreadReads } from "@/lib/portal/admin/data"
import { clientName, filterThreads, inboxThreads, inboxTime, parseInboxFilter } from "@/lib/portal/admin/view-model"

export const metadata: Metadata = { title: "Inbox" }

const PREVIEW = 140

function href(f: string, q: string) {
  const s = new URLSearchParams()
  if (f === "unread") s.set("f", "unread")
  if (q) s.set("q", q)
  const t = s.toString()
  return `/admin/inbox${t ? `?${t}` : ""}`
}

/**
 * Inbox (owner, 2026-12-07): mail-style list of conversations that have at least one message, newest first.
 * Unread (a client message newer than the admin's last visit) is bold with a gold dot. Search + Unread/All filter.
 */
export default async function AdminInboxPage({ searchParams }: { searchParams: Promise<{ q?: string; f?: string }> }) {
  const sp = await searchParams
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : ""
  const f = parseInboxFilter(sp.f)
  const [clients, messages, reads] = await Promise.all([loadAdminClients(), loadAdminMessages(), loadThreadReads()])
  const nameOf = (id: string) => clientName(clients, id)
  const all = inboxThreads(messages, reads)
  const threads = filterThreads(all, messages, nameOf, q, f)
  const unread = all.filter((t) => t.unread).length

  return (
    <>
      <PageHead eyebrow="All clients" title="Inbox.">{unread ? `${unread} unread conversation${unread === 1 ? "" : "s"}.` : "You're all caught up."}</PageHead>
      <div className="ibar">
        <form role="search" action="/admin/inbox" data-admin-inbox-search>
          {f === "unread" ? <input type="hidden" name="f" value="unread" /> : null}
          <input type="search" name="q" defaultValue={q} placeholder="Search clients and messages" aria-label="Search clients and messages" />
          <button type="submit" className="btn">Search</button>
        </form>
        <div className="filters" style={{ margin: 0 }}>
          <div>
            <ChipLink href={href("all", q)} on={f === "all"}>All</ChipLink>
            <ChipLink href={href("unread", q)} on={f === "unread"}>Unread{unread ? ` (${unread})` : ""}</ChipLink>
          </div>
        </div>
      </div>
      {threads.length ? (
        <section className="ibox" data-admin-inbox>
          {threads.map((t) => {
            const text = t.last.text.replace(/\s+/g, " ").trim()
            return (
              <Link key={t.clientId} href={`/admin/inbox/${t.clientId}`} className={`irow${t.unread ? " unread" : ""}`}
                data-admin-thread={t.clientId} data-unread={t.unread || undefined}>
                <span className="dot" aria-hidden="true" />
                <span className="who">{t.unread ? <span className="sr-only">Unread: </span> : null}{nameOf(t.clientId)}</span>
                <span className="pv">
                  {t.last.author_role === "lupfr" ? "You: " : ""}{text.length > PREVIEW ? `${text.slice(0, PREVIEW)}…` : text}
                </span>
                <time className="tm" dateTime={t.last.created_at}>{inboxTime(t.last.created_at)}</time>
              </Link>
            )
          })}
        </section>
      ) : (
        <section className="card">
          <EmptyBox title={q || f === "unread" ? "No conversations match." : "No messages yet."}>
            {q || f === "unread" ? <Link href="/admin/inbox">Show all</Link> : "Client messages will appear here."}
          </EmptyBox>
        </section>
      )}
    </>
  )
}
