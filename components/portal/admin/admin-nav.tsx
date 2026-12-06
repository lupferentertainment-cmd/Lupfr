"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { PortalIcon } from "@/components/portal/icons"

/** Portal admin sections (prototype admin role). Settings + Website live in the sidebar footer / top bar. */
export const ADMIN_NAV = [
  { key: "overview", href: "/admin", label: "Dashboard", short: "Home" },
  { key: "events", href: "/admin/events", label: "Events", short: "Events" },
  { key: "todos", href: "/admin/todos", label: "To-dos", short: "To-dos" },
  { key: "payments", href: "/admin/payments", label: "Payments", short: "Pay" },
  { key: "messages", href: "/admin/inbox", label: "Inbox", short: "Inbox" },
  // "Accounts" (owner, 2026-12-05): one organization, many events, many logins. URL + table stay `clients`.
  { key: "clients", href: "/admin/clients", label: "Accounts", short: "Accounts" },
] as const

/** Handles both hosts: lupfr.com/admin/x and admin.lupfr.com/x (rewritten to /admin/x by proxy.ts). */
export function adminNavKey(pathname: string): string {
  const p = pathname.startsWith("/admin") ? pathname : `/admin${pathname === "/" ? "" : pathname}`
  if (p.startsWith("/admin/clients")) return "clients"
  const match = ADMIN_NAV.filter((n) => n.href !== "/admin").find((n) => p === n.href || p.startsWith(`${n.href}/`))
  return match?.key ?? (p === "/admin" || p === "/admin/" ? "overview" : "")
}

const PAGE_LABEL: Record<string, string> = { "/admin/settings": "Settings" }

export function AdminNav() {
  const active = adminNavKey(usePathname() ?? "/admin")
  return (
    <nav aria-label="Portal admin">
      {ADMIN_NAV.map((n) => (
        <Link key={n.key} href={n.href} className={active === n.key ? "on" : undefined} aria-current={active === n.key ? "page" : undefined}>
          <PortalIcon name={n.key} />
          <span className="nl">{n.label}</span>
          <span className="ns">{n.short}</span>
        </Link>
      ))}
    </nav>
  )
}

export function AdminCrumb() {
  const pathname = usePathname() ?? "/admin"
  const key = adminNavKey(pathname)
  if (key === "overview") return <div className="crumb"><b>Dashboard</b></div>
  if (key === "clients" && /\/clients\/[^/]+/.test(pathname)) return <div className="crumb"><Link href="/admin">Dashboard</Link> / <Link href="/admin/clients">Accounts</Link> / <b>Account</b></div>
  const label = ADMIN_NAV.find((n) => n.key === key)?.label ?? PAGE_LABEL[pathname.replace(/^(?!\/admin)/, "/admin")] ?? "Settings"
  return <div className="crumb"><Link href="/admin">Dashboard</Link> / <b>{label}</b></div>
}
