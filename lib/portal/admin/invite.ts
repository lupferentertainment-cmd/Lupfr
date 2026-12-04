import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { getPortalPublicConfig } from "@/lib/portal/env"
import { portalAuthOrigin, portalConfirmUrl } from "@/lib/portal/redirect"

/**
 * Add a client member from /admin.
 *  - New person → Supabase sends the **Invite** email (template: supabase/templates/invite.html,
 *    link `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite`), then the membership is added.
 *  - Existing portal user → the membership is added and they get the normal Magic Link email.
 * Both land on `/portal/auth/confirm` on the MAIN host, even when invited from admin.lupfr.com.
 */

export type MemberResult = { status: "invited" | "linked" | "already-member"; dryRun: boolean; userId: string }

/** admin.lupfr.com → lupfr.com, admin.localhost:3000 → localhost:3000; the rest as for sign-in links. */
export function portalInviteOrigin(host: string | null, proto: string | null): string {
  const h = (host ?? "").trim().toLowerCase()
  return portalAuthOrigin(h.startsWith("admin.") ? h.slice("admin.".length) : h, proto)
}

/**
 * Local verification only: create users/links without sending email. Ignored on Vercel and in
 * production builds, so it can never silently swallow a real invite.
 */
export function isInviteDryRun(): boolean {
  return process.env.PORTAL_INVITE_DRY_RUN === "1" && !process.env.VERCEL && process.env.NODE_ENV !== "production"
}

export class InviteError extends Error {}

async function findUserId(db: SupabaseClient, email: string): Promise<string | null> {
  const { data, error } = await db.from("profiles").select("id").ilike("email", email).limit(1)
  if (error) throw new InviteError(`Couldn't look up ${email}.`)
  return (data?.[0]?.id as string | undefined) ?? null
}

export async function addClientMember(db: SupabaseClient, clientId: string, email: string, origin: string): Promise<MemberResult> {
  const dryRun = isInviteDryRun()
  const redirectTo = portalConfirmUrl(origin)
  let userId = await findUserId(db, email)
  let status: MemberResult["status"] = "linked"

  if (!userId) {
    const res = dryRun
      ? await db.auth.admin.generateLink({ type: "invite", email, options: { redirectTo } })
      : await db.auth.admin.inviteUserByEmail(email, { redirectTo })
    if (res.error || !res.data.user) throw new InviteError(`Couldn't send the invite: ${res.error?.message ?? "no user returned"}.`)
    userId = res.data.user.id
    status = "invited"
  } else {
    const { data, error } = await db.from("client_members").select("user_id").eq("client_id", clientId).eq("user_id", userId)
    if (error) throw new InviteError("Couldn't check existing members.")
    if (data?.length) return { status: "already-member", dryRun, userId }
  }

  const { error: memberError } = await db.from("client_members").insert({ client_id: clientId, user_id: userId })
  if (memberError) throw new InviteError(`Couldn't add the member: ${memberError.message}`)

  if (status === "linked" && !dryRun) {
    const config = getPortalPublicConfig()
    if (!config) throw new InviteError("Member added, but the portal isn't configured to send a sign-in link.")
    const anon = createClient(config.url, config.anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const { error } = await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: redirectTo } })
    if (error) throw new InviteError(`Member added, but the sign-in email failed: ${error.message}`)
  }
  return { status, dryRun, userId }
}
