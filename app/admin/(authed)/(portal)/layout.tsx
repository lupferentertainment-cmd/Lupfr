import type { ReactNode } from "react"
import "../../../client/portal.css"
import { AdminShell } from "@/components/portal/admin/admin-shell"
import { requireAdminSession } from "@/lib/admin-auth"
import { getPortalAdminClient } from "@/lib/portal/supabase/admin"

/** Client portal admin (spec "Pages"): Dashboard, Events, To-dos, Payments, Inbox, Clients, Settings. */
export default async function AdminPortalLayout({ children }: { children: ReactNode }) {
  const session = await requireAdminSession()
  return (
    <AdminShell username={session?.username ?? ""} configured={getPortalAdminClient() !== null}>
      {children}
    </AdminShell>
  )
}
