import Image from "next/image"
import Link from "next/link"
import type { ReactNode } from "react"
import { AdminLogoutButton } from "@/components/admin/logout-button"
import { AdminFlash } from "@/components/portal/admin/action-form"
import { AdminIconLink, AdminNav } from "@/components/portal/admin/admin-nav"
import { PortalIcon } from "@/components/portal/icons"
import { firstName, type NavCounts } from "@/lib/portal/admin/dashboard"

/**
 * Portal admin layout (PORTAL_DESIGN_V2): a sticky top bar (logo · tabs with count badges · Inbox · Settings gear ·
 * initial menu) over the page. Uses the client portal's `.pt` tokens; admin-only rules live under
 * `.pt[data-admin-portal]` in portal.css. No `<nav>`/`<aside>`: portal.css pins those for the client's phone tab bar.
 */
export function AdminShell({ username, configured, counts, children }: {
  username: string; configured: boolean; counts: NavCounts | null; children: ReactNode
}) {
  const initial = (firstName(username) || "A")[0]
  return (
    <div className="pt" data-admin-portal="true">
      <header className="atop">
        <div className="abar">
          <Link href="/admin" className="alogo" aria-label="LUPFR portal admin home">
            <Image src="/logos/will_logo.png" alt="" width={30} height={30} priority />LUPFR
          </Link>
          <AdminNav counts={counts} />
          <div className="aright">
            <AdminIconLink navKey="messages" href="/admin/inbox" label="Inbox" badge={counts?.inbox}>
              <PortalIcon name="messages" />
            </AdminIconLink>
            <AdminIconLink navKey="settings" href="/admin/settings" label="Settings">
              <PortalIcon name="settings" />
            </AdminIconLink>
            <details className="ame">
              <summary className="aav" aria-label={`Signed in as ${username}`}>{initial}</summary>
              <div className="amenu">
                <span className="lbl">Signed in as</span>
                <span className="who">{username}</span>
                <Link href="/admin/website">Website stats</Link>
                <AdminLogoutButton className="aout" label="Sign out" />
              </div>
            </details>
          </div>
        </div>
      </header>
      <main className="amain">
        <div className="wrap" id="view">
          <AdminFlash />
          {configured ? children : (
            <section className="card" data-admin-portal-unconfigured>
              <h2>Client portal not configured.</h2>
              <p className="note">Set PORTAL_SUPABASE_URL and PORTAL_SUPABASE_SERVICE_ROLE_KEY. Website stats are still at <Link href="/admin/website">/admin/website</Link>.</p>
            </section>
          )}
        </div>
      </main>
    </div>
  )
}

/** `(02) Pipeline`-style section label + optional right-hand control. */
export function SectionHead({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
      <div className="lbl gold">{label}</div>
      {children}
    </div>
  )
}
