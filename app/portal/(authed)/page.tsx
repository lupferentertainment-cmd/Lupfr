import type { Metadata } from "next"
import { PortalBrand } from "@/components/portal/portal-brand"
import { PortalSignOutButton } from "@/components/portal/signout-button"
import { getPortalViewer } from "@/lib/portal/viewer"

export const metadata: Metadata = { title: "Overview" }

/** Step-2 placeholder: proves the guard + RLS-scoped identity. Real client pages land in step 3. */
export default async function PortalHomePage() {
  const viewer = await getPortalViewer()
  if (viewer.status !== "ok") return null // the (authed) layout already handled every other state

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-2xl flex-col gap-10 px-6 py-12" data-portal-state="ok">
      <header className="flex items-start justify-between gap-4">
        <PortalBrand />
        <PortalSignOutButton />
      </header>
      <section>
        <p className="font-mono text-[11px] uppercase tracking-[2.4px] text-[#BDB6A9]">Signed in as</p>
        <p className="mt-1 text-lg" data-portal-email>{viewer.email}</p>
        <h1 className="mt-8 font-condensed text-[clamp(34px,9vw,52px)] font-extrabold uppercase leading-[0.95] text-[#FDF6E8]">
          {viewer.clients.length === 1 ? viewer.clients[0].name : "Your accounts"}
        </h1>
        {viewer.clients.length > 1 ? (
          <ul className="mt-4 space-y-1 text-[#BDB6A9]">
            {viewer.clients.map((c) => (
              <li key={c.id} data-portal-client>{c.name}</li>
            ))}
          </ul>
        ) : (
          <span hidden data-portal-client>{viewer.clients[0].name}</span>
        )}
        <p className="mt-6 text-[#BDB6A9]">Your event timeline, to-dos, documents and payments will appear here soon.</p>
      </section>
    </main>
  )
}
