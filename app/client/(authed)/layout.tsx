import type { ReactNode } from "react"
import { redirect } from "next/navigation"
import { PortalBrand } from "@/components/portal/portal-brand"
import { PortalSignOutButton } from "@/components/portal/signout-button"
import { PortalShell } from "@/components/portal/portal-shell"
import { getPortalContext } from "@/lib/portal/data"
import "../portal.css"
import { getPortalViewer } from "@/lib/portal/viewer"
import { PORTAL_LOGIN_PATH } from "@/lib/portal/redirect"

/**
 * Auth gate for every signed-in /client page. Runs on each request (force-dynamic in
 * app/client/layout.tsx): no valid Supabase user → login; user with no client membership →
 * "no access". proxy.ts only refreshes cookies; it never decides access.
 */
export default async function PortalAuthedLayout({ children }: { children: ReactNode }) {
  const viewer = await getPortalViewer()
  if (viewer.status === "signed-out" || viewer.status === "unconfigured") redirect(PORTAL_LOGIN_PATH)

  if (viewer.status === "no-access") {
    return (
      <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-6 py-12" data-portal-state="no-access">
        <PortalBrand />
        <h1 className="mt-10 font-condensed text-4xl font-extrabold uppercase text-[#FDF6E8]">No portal access yet</h1>
        <p className="mt-3 text-[#BDB6A9]">
          {viewer.email ? <>You&apos;re signed in as <b className="text-[#F3EFE6]">{viewer.email}</b>, but </> : null}
          this login isn&apos;t linked to a client account. Email{" "}
          <a className="text-[#E8CAA0] underline" href="mailto:events@lupfr.com">events@lupfr.com</a> and we&apos;ll get you set up.
        </p>
        <div className="mt-8">
          <PortalSignOutButton />
        </div>
      </main>
    )
  }

  return <PortalShell ctx={await getPortalContext()}>{children}</PortalShell>
}
