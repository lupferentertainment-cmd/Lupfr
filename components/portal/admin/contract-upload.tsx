"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@supabase/supabase-js"
import { confirmContractUploadAction, createContractUploadAction } from "@/app/admin/(authed)/(portal)/actions"
import type { PortalPublicConfig } from "@/lib/portal/env"

const MAX_BYTES = 25 * 1024 * 1024 // client-docs bucket limit (migration 0003)

/**
 * Signed contract PDF upload. Step 1 (server action, admin-checked) returns a one-time signed upload target under
 * client-docs/{client_id}/agreement/; the browser uploads straight to Storage with it (the anon key alone can't write
 * to the private bucket); step 2 (server action) checks the stored object is a PDF and marks the contract signed.
 */
export function ContractUpload({ eventId, config, label }: { eventId: string; config: PortalPublicConfig; label: string }) {
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<{ busy: boolean; error?: string; ok?: string }>({ busy: false })

  async function upload(file: File) {
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return setState({ busy: false, error: "Choose a PDF." })
    if (file.size > MAX_BYTES) return setState({ busy: false, error: "The PDF is larger than 25 MB." })
    setState({ busy: true })
    const fd = new FormData()
    fd.set("event_id", eventId)
    const ticket = await createContractUploadAction(fd)
    if (!ticket.ok || !ticket.upload) return setState({ busy: false, error: ticket.ok ? "Couldn't start the upload." : ticket.error })
    const storage = createClient(config.url, config.anonKey, { auth: { persistSession: false, autoRefreshToken: false } }).storage
    const { error } = await storage.from("client-docs").uploadToSignedUrl(ticket.upload.path, ticket.upload.token, file, { contentType: "application/pdf" })
    if (error) return setState({ busy: false, error: "Upload failed. Check the connection and try again." })
    fd.set("path", ticket.upload.path)
    const done = await confirmContractUploadAction(fd)
    if (!done.ok) return setState({ busy: false, error: done.error })
    setState({ busy: false, ok: done.message })
    router.refresh()
  }

  return (
    <>
      <input
        ref={input} type="file" accept="application/pdf,.pdf" hidden data-admin-contract-file
        onChange={(e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ""
          if (file) void upload(file)
        }}
      />
      <button type="button" className="btn sm" disabled={state.busy} onClick={() => input.current?.click()} data-admin-action="contract-upload">
        {state.busy ? "Uploading…" : label}
      </button>
      {state.error ? <p className="note" role="alert" style={{ color: "#E8907A", margin: 0, flexBasis: "100%" }} data-admin-error>{state.error}</p> : null}
      {state.ok ? <p className="note" role="status" style={{ margin: 0, flexBasis: "100%" }} data-admin-ok>{state.ok}</p> : null}
    </>
  )
}
