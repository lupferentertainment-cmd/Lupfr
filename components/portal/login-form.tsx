"use client"

import { useActionState } from "react"
import { requestMagicLinkAction } from "@/app/client/login/actions"
import type { PortalLoginState } from "@/lib/portal/login"
import { portalPrimaryButtonClass } from "@/components/portal/portal-brand"

const initial: PortalLoginState = { status: "idle" }

export function PortalLoginForm() {
  const [state, action, pending] = useActionState(requestMagicLinkAction, initial)

  if (state.status === "sent") {
    return (
      <div role="status" className="mt-8 rounded-xl border border-white/10 bg-[#0D0C0A] p-5" data-portal-login="sent">
        <p className="font-condensed text-2xl font-extrabold uppercase text-[#FDF6E8]">Check your email</p>
        <p className="mt-2 text-sm leading-relaxed text-[#BDB6A9]">
          If <b className="text-[#F3EFE6]">{state.email}</b> has portal access, a sign-in link is on its way. It
          works once and expires in 15 minutes.
        </p>
        <p className="mt-3 text-sm text-[#8F887C]">
          Nothing after a few minutes? Check spam, or email{" "}
          <a className="text-[#E8CAA0] underline" href="mailto:events@lupfr.com">events@lupfr.com</a>.
        </p>
      </div>
    )
  }

  return (
    <form action={action} className="mt-8 flex flex-col gap-3" data-portal-login="form" noValidate>
      <label htmlFor="portal-email" className="font-mono text-[11px] uppercase tracking-[2.4px] text-[#BDB6A9]">
        Email
      </label>
      <input
        id="portal-email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        required
        maxLength={254}
        className="min-h-12 rounded-lg border border-white/10 bg-[#0D0C0A] px-4 text-base text-[#F3EFE6] placeholder:text-[#8F887C] focus:border-[#C9A869] focus:outline-none"
        placeholder="you@company.com"
        aria-invalid={state.status === "error" || undefined}
        aria-describedby={state.status === "error" ? "portal-login-error" : undefined}
      />
      {state.status === "error" ? (
        <p id="portal-login-error" role="alert" className="text-sm text-[#F0A58F]">
          {state.message}
        </p>
      ) : null}
      <button type="submit" className={`${portalPrimaryButtonClass} mt-2 w-full`} disabled={pending}>
        {pending ? "Sending…" : "Email me a sign-in link"}
      </button>
    </form>
  )
}
