"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import type { ReactNode } from "react"
import type { NavCounts } from "@/lib/portal/admin/dashboard"

/**
 * Portal admin top navigation (PORTAL_DESIGN_V2 → Admin → Top navigation). URLs keep their v1 paths:
 * Deals = /admin/events, Tasks = /admin/todos. Inbox and Settings are icons on the right (admin-shell).
 */
export const ADMIN_NAV = [
  { key: "overview", href: "/admin", label: "Dashboard", count: null },
  { key: "events", href: "/admin/events", label: "Deals", count: "deals" },
  { key: "todos", href: "/admin/todos", label: "Tasks", count: "tasks" },
  { key: "calendar", href: "/admin/calendar", label: "Calendar", count: null },
  { key: "clients", href: "/admin/clients", label: "Clients", count: null },
  { key: "payments", href: "/admin/payments", label: "Payments", count: "payments" },
] as const satisfies readonly { key: string; href: string; label: string; count: keyof NavCounts | null }[]

const OTHER = [
  { key: "messages", href: "/admin/inbox" },
  { key: "settings", href: "/admin/settings" },
] as const

/** Handles both hosts: lupfr.com/admin/x and admin.lupfr.com/x (rewritten to /admin/x by proxy.ts). */
export function adminNavKey(pathname: string): string {
  const p = pathname.startsWith("/admin") ? pathname : `/admin${pathname === "/" ? "" : pathname}`
  const match = [...ADMIN_NAV, ...OTHER].filter((n) => n.href !== "/admin").find((n) => p === n.href || p.startsWith(`${n.href}/`))
  return match?.key ?? (p === "/admin" || p === "/admin/" ? "overview" : "")
}

function useAdminNavKey() {
  return adminNavKey(usePathname() ?? "/admin")
}

export function AdminNav({ counts }: { counts: NavCounts | null }) {
  const active = useAdminNavKey()
  return (
    <div className="anav" role="navigation" aria-label="Portal admin">
      {ADMIN_NAV.map((n) => {
        const c = n.count && counts ? counts[n.count] : 0
        return (
          <Link key={n.key} href={n.href} className={active === n.key ? "on" : undefined} aria-current={active === n.key ? "page" : undefined}>
            {n.label}
            {c ? <span className={`n${n.key === "payments" ? " bad" : ""}`} data-admin-nav-count={n.key}>{c}</span> : null}
          </Link>
        )
      })}
    </div>
  )
}

/** Right-hand icon link (Inbox / Settings) that lights up on its own page. */
export function AdminIconLink({ navKey, href, label, children, badge }: {
  navKey: string; href: string; label: string; children: ReactNode; badge?: number
}) {
  const on = useAdminNavKey() === navKey
  return (
    <Link href={href} className={`aicon${on ? " on" : ""}`} aria-label={badge ? `${label} (${badge})` : label} title={label}
      aria-current={on ? "page" : undefined}>
      {children}
      {badge ? <span className="n" data-admin-nav-count={navKey}>{badge}</span> : null}
    </Link>
  )
}
