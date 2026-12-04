import Image from "next/image"
import type { ReactNode } from "react"
import { ClientSwitcher } from "@/components/portal/client-switcher"
import { PortalCrumb, PortalNav } from "@/components/portal/portal-nav"
import type { PortalContext } from "@/lib/portal/data"

/** Prototype `.app` layout: sidebar (desktop) / bottom tabs (phone) + top bar + content. */
export function PortalShell({ ctx, children }: { ctx: PortalContext; children: ReactNode }) {
  return (
    <div className="pt" data-portal-state="ok">
      <div className="app">
        <aside>
          <div className="logo">
            <Image src="/logos/will_logo.png" alt="" width={46} height={46} priority />
            <div>LUPFR<small>ENTERTAINMENT</small></div>
          </div>
          <div className="lbl">Client portal</div>
          <PortalNav />
          <div className="sfoot">
            <div className="slash gt" aria-hidden="true">{"//"}</div>
            <div className="who"><span className="lbl">Signed in as</span>{ctx.email ?? ctx.client.name}</div>
          </div>
        </aside>
        <main>
          <div className="top">
            <span className="mlogo" aria-hidden="true">
              <Image src="/logos/will_logo.png" alt="" width={28} height={28} />LUPFR
            </span>
            <PortalCrumb clientName={ctx.client.name} />
            {ctx.clients.length > 1 ? <ClientSwitcher clients={ctx.clients} current={ctx.client.id} /> : null}
            <form method="post" action="/portal/auth/signout" className="toplinks" style={{ flexDirection: "row" }}>
              <button type="submit" className="lnk" data-portal-signout="true">Sign out</button>
            </form>
          </div>
          <div className="wrap" id="view">{children}</div>
          <div className="foot">
            <span className="lbl" style={{ fontSize: 11 }}>LUPFR Entertainment</span>
            <span className="lbl" style={{ fontSize: 11 }}>Questions? <a href="mailto:events@lupfr.com" style={{ color: "var(--champ)" }}>events@lupfr.com</a></span>
          </div>
        </main>
      </div>
    </div>
  )
}

export function EmptyBox({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
    </div>
  )
}

export function Group({ title, sub, children, className = "" }: { title: string; sub?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`card grp ${className}`.trim()}>
      <div className="gh">
        <div>
          <h3>{title}</h3>
          {sub ? <span className="lbl">{sub}</span> : null}
        </div>
      </div>
      {children}
    </section>
  )
}

export function PageHead({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <div className="head">
      <div>
        <div className="lbl gold">{eyebrow}</div>
        <h1>{title}</h1>
        {children ? <p>{children}</p> : null}
      </div>
    </div>
  )
}
