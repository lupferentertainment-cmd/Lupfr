import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { getPortalPublicConfig } from "@/lib/portal/env"
import { portalAuthOrigin, portalConfirmUrl } from "@/lib/portal/redirect"

/**
 * Add a client member from /admin.
 *  - New person → Supabase sends the **Invite** email (template: supabase/templates/invite.html,
 *    link `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite`), then the membership is added.
 *  - Existing portal user → the membership is added and they get the normal Magic Link email.
 * Both land on `/client/auth/confirm` on the MAIN host, even when invited from admin.lupfr.com.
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

export type InviteOptions = { name?: string | null; accountName?: string | null }

export async function addClientMember(
  db: SupabaseClient, clientId: string, email: string, origin: string, opts: InviteOptions = {},
): Promise<MemberResult> {
  const dryRun = isInviteDryRun()
  const redirectTo = portalConfirmUrl(origin)
  let userId = await findUserId(db, email)
  let status: MemberResult["status"] = "linked"
  // Stored on the Supabase user (available to the email template as .Data) — name + account only.
  const data = { ...(opts.name ? { full_name: opts.name } : {}), ...(opts.accountName ? { account_name: opts.accountName } : {}) }

  if (!userId) {
    const res = dryRun
      ? await db.auth.admin.generateLink({ type: "invite", email, options: { redirectTo, data } })
      : await db.auth.admin.inviteUserByEmail(email, { redirectTo, data })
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
  // A name typed by the owner fills an empty profile name; it never overwrites one already set.
  if (opts.name) await db.from("profiles").update({ full_name: opts.name }).eq("id", userId).is("full_name", null)

  if (status === "linked" && !dryRun) await sendSignInLink(email, redirectTo, "Member added, but the sign-in email failed")
  return { status, dryRun, userId }
}

async function sendSignInLink(email: string, redirectTo: string, failPrefix: string): Promise<void> {
  const config = getPortalPublicConfig()
  if (!config) throw new InviteError(`${failPrefix}: the portal isn't configured to send a sign-in link.`)
  const anon = createClient(config.url, config.anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error } = await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: redirectTo } })
  if (error) throw new InviteError(`${failPrefix}: ${error.message}`)
}

export type ResendResult = { kind: "invite" | "sign-in"; dryRun: boolean; email: string }

/**
 * Resend access for one login: someone who has never signed in gets the invite email again; anyone who has
 * gets a magic sign-in link (no password either way). Same templates and redirect as the first invite.
 */
export async function resendAccess(db: SupabaseClient, userId: string, origin: string): Promise<ResendResult> {
  const dryRun = isInviteDryRun()
  const redirectTo = portalConfirmUrl(origin)
  const { data, error } = await db.auth.admin.getUserById(userId)
  const user = data?.user
  if (error || !user?.email) throw new InviteError("Couldn't find that login.")
  const email = user.email
  if (!user.last_sign_in_at && !user.email_confirmed_at) {
    const res = dryRun
      ? await db.auth.admin.generateLink({ type: "invite", email, options: { redirectTo } })
      : await db.auth.admin.inviteUserByEmail(email, { redirectTo, data: user.user_metadata ?? {} })
    if (!res.error) return { kind: "invite", dryRun, email }
    // Supabase refuses a second invite once the address is confirmed; a sign-in link works either way.
  }
  if (dryRun) {
    const res = await db.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo } })
    if (res.error) throw new InviteError(`Couldn't create a sign-in link: ${res.error.message}`)
  } else {
    await sendSignInLink(email, redirectTo, "Couldn't send the sign-in link")
  }
  return { kind: "sign-in", dryRun, email }
}
