"use client"

import { useState } from "react"

export function CopyLinkButton({ url, label = "Share ticket link →" }: { url: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="btn"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(url)
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        } catch {
          window.open(url, "_blank", "noopener")
        }
      }}
    >
      <span aria-live="polite">{copied ? "Link copied ✓" : label}</span>
    </button>
  )
}
