import { cache } from "react"
import { createPortalServerClient } from "@/lib/portal/supabase/server"

export type PortalViewer =
  | { status: "unconfigured" }
  | { status: "signed-out" }
  | { status: "no-access"; email: string | null }
  | { status: "ok"; userId: string; email: string | null; clients: { id: string; name: string }[] }

/**
 * Who is looking at /portal, resolved once per request. getUser() validates the session with
 * Supabase Auth (not just the cookie), and the client list is read through RLS, so it can only
 * contain clients this user is a member of.
 */
export const getPortalViewer = cache(async (): Promise<PortalViewer> => {
  const supabase = await createPortalServerClient()
  if (!supabase) return { status: "unconfigured" }
  const { data, error } = await supabase.auth.getUser()
  const user = data?.user
  if (error || !user) return { status: "signed-out" }
  const { data: clients, error: clientsError } = await supabase.from("clients").select("id, name").order("name")
  if (clientsError || !clients?.length) return { status: "no-access", email: user.email ?? null }
  return { status: "ok", userId: user.id, email: user.email ?? null, clients }
})
