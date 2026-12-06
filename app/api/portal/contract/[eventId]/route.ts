import { NextResponse } from "next/server"
import { createPortalServerClient } from "@/lib/portal/supabase/server"
import { getPortalAdminClient } from "@/lib/portal/supabase/admin"
import { parseUuid } from "@/lib/portal/actions-input"

/**
 * GET /api/portal/contract/[eventId] — a client's signed contract PDF (Phase 4).
 *
 * 1. Membership first, with the CLIENT'S OWN session (anon key + RLS): the event must be visible in
 *    `client_events` (= one of the caller's events) and have a signed contract on file.
 * 2. Only then the service role reads `events.signed_contract_path` (never exposed to clients) and mints a
 *    60-second signed URL in the private `client-docs` bucket → 303 redirect. Same model as migration 0003:
 *    "server code (service role) after a membership check, short-lived signed URLs".
 * Anything else is 404 (no hint whether the event exists). Never cached.
 */
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const SIGNED_URL_SECONDS = 60
const notFound = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } })

export async function GET(_req: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const eventId = parseUuid((await params).eventId)
  if (!eventId) return notFound()

  const session = await createPortalServerClient()
  if (!session) return notFound()
  const { data: auth } = await session.auth.getUser()
  if (!auth?.user) return notFound()
  const { data: own, error: ownError } = await session
    .from("client_events").select("id, has_signed_contract").eq("id", eventId).maybeSingle()
  if (ownError || !own?.has_signed_contract) return notFound()

  // Membership confirmed above; from here on the service role only reads this one event's contract path.
  const db = getPortalAdminClient()
  if (!db) return notFound()
  const { data: ev } = await db.from("events").select("signed_contract_path").eq("id", own.id).maybeSingle()
  const path = ev?.signed_contract_path
  if (typeof path !== "string" || !path) return notFound()
  const { data: signed, error } = await db.storage.from("client-docs").createSignedUrl(path, SIGNED_URL_SECONDS, { download: "LUPFR-signed-contract.pdf" })
  if (error || !signed?.signedUrl) {
    console.error(`[portal] contract download: signed url failed for event ${own.id}`)
    return notFound()
  }
  return NextResponse.redirect(signed.signedUrl, { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } })
}
