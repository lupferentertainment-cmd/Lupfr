import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { PortalBrand } from "@/components/portal/portal-brand"
import { PortalLoginForm } from "@/components/portal/login-form"
import { getPortalViewer } from "@/lib/portal/viewer"
import { PORTAL_HOME_PATH } from "@/lib/portal/redirect"

export const metadata: Metadata = { title: "Sign in" }

const ERRORS: Record<string, string> = {
  link: "That sign-in link has expired or was already used. Request a new one below.",
}

export default async function PortalLoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const viewer = await getPortalViewer()
  if (viewer.status === "ok" || viewer.status === "no-access") redirect(PORTAL_HOME_PATH)
  const { error } = await searchParams
  const errorMessage = error ? ERRORS[error] : undefined

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-6 py-12">
      <PortalBrand />
      <h1 className="mt-10 font-condensed text-[clamp(34px,9vw,52px)] font-extrabold uppercase leading-[0.95] tracking-[-0.5px] text-[#FDF6E8]">
        Sign in
      </h1>
      <p className="mt-3 text-[#BDB6A9]">
        Enter the email LUPFR invited. We&apos;ll send a one-time link — no password needed.
      </p>
      {viewer.status === "unconfigured" ? (
        <p role="alert" className="mt-8 text-sm text-[#F0A58F]">The client portal is unavailable right now.</p>
      ) : (
        <>
          {errorMessage ? (
            <p role="alert" className="mt-6 rounded-lg border border-[#F0A58F]/30 p-3 text-sm text-[#F0A58F]" data-portal-error={error}>
              {errorMessage}
            </p>
          ) : null}
          <PortalLoginForm />
        </>
      )}
    </main>
  )
}
