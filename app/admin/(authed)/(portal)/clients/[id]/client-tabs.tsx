"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

const TABS = [["", "Overview"], ["events", "Events"], ["todos", "To-dos"], ["documents", "Documents"], ["payments", "Payments"], ["messages", "Messages"]] as const

/** Client section tabs. A div, not <nav>: portal.css pins every <nav> to the phone tab bar. */
export function ClientTabs({ clientId }: { clientId: string }) {
  const path = usePathname() ?? ""
  const active = TABS.find(([k]) => k && (path.endsWith(`/${k}`) || path.includes(`/${k}/`)))?.[0] ?? ""
  return (
    <div className="tabs" role="navigation" aria-label="Client sections" data-admin-client-tabs>
      {TABS.map(([k, label]) => (
        <Link key={k || "overview"} href={`/admin/clients/${clientId}${k ? `/${k}` : ""}`} className={active === k ? "on" : undefined} aria-current={active === k ? "page" : undefined}>
          {label}
        </Link>
      ))}
    </div>
  )
}
