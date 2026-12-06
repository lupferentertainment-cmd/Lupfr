import Image from "next/image"
import Link from "next/link"
import type { ReactNode } from "react"
import { AdminLogoutButton } from "@/components/admin/logout-button"
import { AdminFlash } from "@/components/portal/admin/action-form"
import { AdminCrumb, AdminNav } from "@/components/portal/admin/admin-nav"

/** Portal admin layout: the client portal's `.pt` shell with admin sections (prototype admin role). */
export function AdminShell({ username, configured, children }: { username: string; configured: boolean; children: ReactNode }) {
  return (
    <div className="pt" data-admin-portal="true">
      <div className="app">
        <aside>
          <div className="logo">
            <Image src="/logos/will_logo.png" alt="" width={46} height={46} priority />
            <div>LUPFR<small>ENTERTAINMENT</small></div>
          </div>
          <div className="lbl">Portal admin</div>
          <AdminNav />
          <div className="sfoot" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
            <Link className="lnk" href="/admin/settings">Portal settings</Link>
            <Link className="lnk" href="/admin/website">Website stats</Link>
            <div className="who"><span className="lbl">Signed in as</span>{username}</div>
          </div>
        </aside>
        <main>
          <div className="top">
            <span className="mlogo" aria-hidden="true">
              <Image src="/logos/will_logo.png" alt="" width={28} height={28} />LUPFR
            </span>
            <AdminCrumb />
            <span className="toplinks">
              <Link href="/admin/settings" className="lnk">Settings</Link>
              <AdminLogoutButton className="lnk" label="Sign out" />
            </span>
          </div>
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
