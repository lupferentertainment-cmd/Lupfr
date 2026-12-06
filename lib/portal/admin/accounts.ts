/**
 * Accounts (owner, 2026-12-05): an account = one organization (`public.clients`) with many events and many portal
 * logins (`client_members`). Pure helpers, no I/O — data loading is in lib/portal/admin/data.ts.
 */

export type MemberAuth = { invited_at?: string | null; last_sign_in_at?: string | null; created_at?: string | null }
export type MemberStatus = { state: "invited" | "active"; at: string | null }

/** Active once they've signed in (with their last sign-in); otherwise Invited (with when). */
export function memberStatus(u: MemberAuth | null | undefined): MemberStatus {
  if (u?.last_sign_in_at) return { state: "active", at: u.last_sign_in_at }
  return { state: "invited", at: u?.invited_at ?? u?.created_at ?? null }
}

export type BillTo = { email: string; source: "account" | "first-invited" } | null

/**
 * Stripe bill-to for an account: the per-account override, else the first invited person's email
 * (members in invite order).
 */
export function resolveBillTo(override: string | null | undefined, members: { email: string | null }[]): BillTo {
  if (override) return { email: override, source: "account" }
  const first = members.find((m) => m.email)?.email
  return first ? { email: first, source: "first-invited" } : null
}

/** "Invite to portal now" checkbox (HTML: "on" when ticked). */
export const wantsInvite = (value: FormDataEntryValue | null) => value === "on" || value === "1" || value === "true"
