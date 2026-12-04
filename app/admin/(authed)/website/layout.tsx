import Link from "next/link"
import type { ReactNode } from "react"
import { AdminLogoutButton } from "@/components/admin/logout-button"
import { requireAdminSession } from "@/lib/admin-auth"

/** Website stats (moved from /admin when /admin became the client portal Dashboard, step 4). */
export default async function AdminWebsiteLayout({ children }: { children: ReactNode }) {
  const session = await requireAdminSession()
  return (
    <div className="mx-auto min-h-screen max-w-4xl px-6 py-10">
      <header className="mb-10 flex items-start justify-between gap-4 border-b border-zinc-800 pb-6">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-amber-500/90">LUPFR operator</p>
          <h1 className="mt-1 font-condensed text-3xl font-extrabold uppercase tracking-wide">Website</h1>
          <p className="mt-1 text-sm text-zinc-500">Signed in as {session?.username}</p>
          <Link href="/admin" className="mt-3 inline-block text-sm text-amber-400 hover:text-amber-300">← Client portal dashboard</Link>
        </div>
        <AdminLogoutButton />
      </header>
      {children}
    </div>
  )
}
