"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { PortalIcon } from "@/components/portal/icons"
import { PORTAL_NAV, activeNavKey } from "@/components/portal/nav-items"

/** Sidebar on desktop, fixed bottom tab bar on phones (portal.css @media ≤760px). */
export function PortalNav() {
  const active = activeNavKey(usePathname() ?? "/client")
  return (
    <nav aria-label="Client portal">
      {PORTAL_NAV.map((n) => (
        <Link key={n.key} href={n.href} className={active === n.key ? "on" : undefined} aria-current={active === n.key ? "page" : undefined}>
          <PortalIcon name={n.key} />
          <span className="nl">{n.label}</span>
          <span className="ns">{n.short}</span>
        </Link>
      ))}
    </nav>
  )
}

export function PortalCrumb({ clientName }: { clientName: string }) {
  const active = activeNavKey(usePathname() ?? "/client")
  const page = PORTAL_NAV.find((n) => n.key === active)?.label ?? "Overview"
  return (
    <div className="crumb">
      {clientName} / <b>{page}</b>
    </div>
  )
}
