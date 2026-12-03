"use client"

import type { ReactNode } from "react"
import { useFormStatus } from "react-dom"

/** Submit button that disables while its form's server action runs (no double submits). */
export function SubmitButton({ children, pendingLabel, className, ...rest }: {
  children: ReactNode
  pendingLabel?: ReactNode
  className?: string
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type" | "children">) {
  const { pending } = useFormStatus()
  return (
    <button type="submit" className={className} disabled={pending || rest.disabled} aria-busy={pending || undefined} {...rest}>
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  )
}
