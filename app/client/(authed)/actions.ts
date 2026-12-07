"use server"

import { cookies, headers } from "next/headers"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { after } from "next/server"
import { getPortalContext, PORTAL_CLIENT_COOKIE } from "@/lib/portal/data"
import { forwardClientMessage } from "@/lib/portal/notify"
import { portalAuthOrigin } from "@/lib/portal/redirect"
import { createPortalServerClient } from "@/lib/portal/supabase/server"
import { parseMessage, parseServiceId, parseTier, parseUuid, MESSAGE_MAX_LENGTH } from "@/lib/portal/actions-input"

/**
 * Client writes. Each one goes through a SECURITY DEFINER RPC (migration 0002) that re-checks the
 * caller's membership; nothing here uses the service-role key. Inputs are validated first so bad
 * requests never reach Postgres.
 */

async function rpc(fn: string, args: Record<string, unknown>) {
  const supabase = await createPortalServerClient()
  if (!supabase) throw new Error("Client portal is not configured")
  const { error } = await supabase.rpc(fn, args)
  if (error) console.warn(`[portal] ${fn} rejected`, { code: error.code })
  return !error
}

const refresh = () => revalidatePath("/client", "layout")

export async function toggleTodoAction(formData: FormData): Promise<void> {
  await getPortalContext()
  const id = parseUuid(formData.get("todo_id"))
  if (id) await rpc("portal_toggle_todo", { p_todo_id: id })
  refresh()
}

export async function requestServiceAction(formData: FormData): Promise<void> {
  await getPortalContext()
  const eventId = parseUuid(formData.get("event_id"))
  const serviceId = parseServiceId(formData.get("service_id"))
  const tier = parseTier(formData.get("tier"))
  if (eventId && serviceId && tier) {
    await rpc("portal_request_service", { p_event_id: eventId, p_service_id: serviceId, p_tier: tier })
  }
  refresh()
}

export async function removeServiceRequestAction(formData: FormData): Promise<void> {
  await getPortalContext()
  const id = parseUuid(formData.get("request_id"))
  if (id) await rpc("portal_remove_service_request", { p_request_id: id })
  refresh()
}

export type PostMessageState = { status: "idle" | "sent" | "error"; message?: string; at?: number }

export async function postMessageAction(_prev: PostMessageState, formData: FormData): Promise<PostMessageState> {
  const ctx = await getPortalContext()
  const text = parseMessage(formData.get("text"))
  if (!text) return { status: "error", message: `Write a message (up to ${MESSAGE_MAX_LENGTH.toLocaleString("en-US")} characters).` }
  const ok = await rpc("portal_post_message", { p_client_id: ctx.client.id, p_text: text })
  if (!ok) return { status: "error", message: "Your message couldn't be sent. Wait a minute and try again." }
  refresh()
  // Forward to events@ after the response is sent; a failed email never affects the saved message.
  const h = await headers()
  const threadUrl = `${portalAuthOrigin(h.get("x-forwarded-host") ?? h.get("host"), h.get("x-forwarded-proto"))}/admin/inbox/${ctx.client.id}`
  after(() => forwardClientMessage({ clientName: ctx.client.name, senderEmail: ctx.email, text, threadUrl }))
  return { status: "sent", at: Date.now() }
}

/** Switch client (only for members of several clients). The id must be one of theirs. */
export async function selectClientAction(formData: FormData): Promise<void> {
  const ctx = await getPortalContext()
  const id = parseUuid(formData.get("client_id"))
  if (id && ctx.clients.some((c) => c.id === id)) {
    ;(await cookies()).set(PORTAL_CLIENT_COOKIE, id, {
      path: "/client", httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 180,
    })
  }
  redirect("/client")
}
