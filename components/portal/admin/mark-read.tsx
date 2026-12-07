"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { markThreadReadAction } from "@/app/admin/(authed)/(portal)/actions"

/**
 * Marks a conversation read once it is actually on screen (after mount, never during render or a link prefetch),
 * and again when new messages arrive while it is open. Refreshes so the Inbox badge drops.
 */
export function MarkThreadRead({ clientId, count }: { clientId: string; count: number }) {
  const router = useRouter()
  useEffect(() => {
    const fd = new FormData()
    fd.set("client_id", clientId)
    void markThreadReadAction(fd).then((r) => { if (r.ok) router.refresh() })
  }, [clientId, count, router])
  return null
}
