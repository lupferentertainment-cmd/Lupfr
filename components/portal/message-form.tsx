"use client"

import { useActionState, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { postMessageAction, type PostMessageState } from "@/app/portal/(authed)/actions"
import { MESSAGE_MAX_LENGTH } from "@/lib/portal/actions-input"

export function MessageForm() {
  const [state, action, pending] = useActionState<PostMessageState, FormData>(postMessageAction, { status: "idle" })
  const ref = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (state.status === "sent") ref.current?.reset()
  }, [state])
  return (
    <form ref={ref} action={action} id="msgForm" style={{ marginTop: 18, flexDirection: "row", alignItems: "flex-end", flexWrap: "wrap" }} data-portal-message-form>
      <label style={{ flex: "1 1 260px" }}>
        Message your event team
        <textarea name="text" required maxLength={MESSAGE_MAX_LENGTH} placeholder="Share an idea, question or update…" />
      </label>
      <button type="submit" className="btn pri" disabled={pending}>{pending ? "Posting…" : "Post →"}</button>
      {state.status === "error" ? <p role="alert" className="note" style={{ flexBasis: "100%", color: "#F08A92", fontSize: 14 }}>{state.message}</p> : null}
    </form>
  )
}

/** Re-fetch the server-rendered thread when the tab regains focus (no realtime in V1). */
export function RefreshOnFocus({ minIntervalMs = 15_000 }: { minIntervalMs?: number }) {
  const router = useRouter()
  const last = useRef(0)
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState !== "visible") return
      const now = Date.now()
      if (now - last.current < minIntervalMs) return
      last.current = now
      router.refresh()
    }
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onFocus)
    return () => {
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onFocus)
    }
  }, [router, minIntervalMs])
  return null
}

/** Keep the newest message in view. */
export function ScrollToEnd({ targetId, count }: { targetId: string; count: number }) {
  useEffect(() => {
    const el = document.getElementById(targetId)
    if (el) el.scrollTop = el.scrollHeight
  }, [targetId, count])
  return null
}
