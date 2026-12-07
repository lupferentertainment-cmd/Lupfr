import type { ReactNode } from "react"
import "../../../client/portal.css"
import { AdminShell } from "@/components/portal/admin/admin-shell"
import { requireAdminSession } from "@/lib/admin-auth"
import { navCounts, type NavCounts } from "@/lib/portal/admin/dashboard"
import { loadAdminEvents, loadAdminInstallments, loadAdminMessages, loadAdminTodos, loadThreadReads } from "@/lib/portal/admin/data"
import { getPortalAdminClient } from "@/lib/portal/supabase/admin"
import { todayInPortalTz } from "@/lib/portal/view-model"

/** Nav badges. Same cached loaders the pages use; a failed read only hides the badges (the page shows the error). */
async function loadCounts(): Promise<NavCounts | null> {
  try {
    const [events, todos, installments, messages, reads] = await Promise.all([
      loadAdminEvents(), loadAdminTodos(), loadAdminInstallments(), loadAdminMessages(), loadThreadReads(),
    ])
    return navCounts({ events, todos, installments, messages, reads }, todayInPortalTz())
  } catch (err) {
    console.error(`[portal admin] nav counts: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/** Client portal admin: top navigation (Dashboard · Deals · Tasks · Calendar · Clients · Payments) + Inbox, Settings. */
export default async function AdminPortalLayout({ children }: { children: ReactNode }) {
  const session = await requireAdminSession()
  const configured = getPortalAdminClient() !== null
  const counts = configured ? await loadCounts() : null
  return (
    <AdminShell username={session?.username ?? ""} configured={configured} counts={counts}>
      {children}
    </AdminShell>
  )
}
