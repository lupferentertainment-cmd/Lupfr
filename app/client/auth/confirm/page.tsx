import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { PortalBrand } from "@/components/portal/portal-brand"
import { PortalContinueButton } from "@/components/portal/continue-button"
import { PORTAL_LOGIN_PATH } from "@/lib/portal/redirect"
import { parseOtpType, parseTokenHash } from "@/lib/portal/verify"

export const metadata: Metadata = { title: "Confirm sign-in", referrer: "same-origin" } // token stays off third-party Referer; "no-referrer" would make the form POST send Origin: null

/**
 * Magic-link landing page. The one-time token is only spent when the person presses the
 * button (POST /client/auth/verify) — email security scanners that pre-fetch links with GET
 * would otherwise burn the link before the client ever clicks it.
 */
export default async function PortalConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string; type?: string }>
}) {
  const params = await searchParams
  const tokenHash = parseTokenHash(params.token_hash)
  const type = parseOtpType(params.type)
  if (!tokenHash || !type) redirect(`${PORTAL_LOGIN_PATH}?error=link`)

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-6 py-12">
      <PortalBrand />
      <h1 className="mt-10 font-condensed text-[clamp(34px,9vw,52px)] font-extrabold uppercase leading-[0.95] text-[#FDF6E8]">
        {type === "invite" ? "Welcome" : "Almost in"}
      </h1>
      <p className="mt-3 text-[#BDB6A9]">Tap continue to finish signing in to your LUPFR client portal.</p>
      <form method="post" action="/client/auth/verify" className="mt-8">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="type" value={type} />
        <PortalContinueButton />
      </form>
    </main>
  )
}
