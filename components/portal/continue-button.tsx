"use client"

import { useState } from "react"
import { portalPrimaryButtonClass } from "@/components/portal/portal-brand"

/**
 * Submit button for the magic-link confirm form. Disables itself after the first press so a
 * double tap can't POST the one-time token twice (the second POST would be "expired").
 */
export function PortalContinueButton() {
  const [pending, setPending] = useState(false)
  return (
    <button
      type="submit"
      className={`${portalPrimaryButtonClass} w-full`}
      disabled={pending}
      aria-busy={pending || undefined}
      onClick={(e) => {
        if (pending) return
        if (!e.currentTarget.form?.checkValidity()) return
        // Disable after this event so the browser still submits the form.
        setTimeout(() => setPending(true), 0)
      }}
    >
      {pending ? "Signing in…" : "Continue to portal"}
    </button>
  )
}
