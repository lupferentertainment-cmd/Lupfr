"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@supabase/supabase-js"
import { confirmContractUploadAction, createContractUploadAction } from "@/app/admin/(authed)/(portal)/actions"
import type { PortalPublicConfig } from "@/lib/portal/env"

const MAX_BYTES = 25 * 1024 * 1024 // client-docs bucket limit (migration 0003)

/**
 * Signed contract PDF upload: the "Upload signed PDF" / "Replace PDF" button opens a small step holding the only
 * "Signed on" field (owner, 2026-12-07: defaults to the current signed date when replacing, else today) and the
 * file picker. Step 1 (server action, admin-checked) returns a one-time signed upload target under
 * client-docs/{client_id}/agreement/; the browser uploads straight to Storage with it (the anon key alone can't write
 * to the private bucket); step 2 (server action) checks the stored object is a PDF and marks the contract signed.
 */
export function ContractUpload({ eventId, config, label, today, currentSignedOn = null }: {
  eventId: string; config: PortalPublicConfig; label: string; today: string; currentSignedOn?: string | null
}) {
  const router = useRouter()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [signedOn, setSignedOn] = useState(currentSignedOn ?? today)
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false })

  async function upload(file: File) {
    if (!signedOn || signedOn > today) return setState({ busy: false, error: "Enter the date the contract was signed (not in the future)." })
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return setState({ busy: false, error: "Choose a PDF." })
    if (file.size > MAX_BYTES) return setState({ busy: false, error: "The PDF is larger than 25 MB." })
    setState({ busy: true })
    const fd = new FormData()
    fd.set("event_id", eventId)
    fd.set("signed_on", signedOn)
    const ticket = await createContractUploadAction(fd)
    if (!ticket.ok || !ticket.upload) return setState({ busy: false, error: ticket.ok ? "Couldn't start the upload." : ticket.error })
    const storage = createClient(config.url, config.anonKey, { auth: { persistSession: false, autoRefreshToken: false } }).storage
    const { error } = await storage.from("client-docs").uploadToSignedUrl(ticket.upload.path, ticket.upload.token, file, { contentType: "application/pdf" })
    if (error) return setState({ busy: false, error: "Upload failed. Check the connection and try again." })
    fd.set("path", ticket.upload.path)
    const done = await confirmContractUploadAction(fd)
    if (!done.ok) return setState({ busy: false, error: done.error })
    setState({ busy: false })
    dialog.current?.close()
    router.refresh()
  }

  return (
    <>
      <button type="button" className="btn sm" onClick={() => { setState({ busy: false }); setSignedOn(currentSignedOn ?? today); dialog.current?.showModal() }}
        data-admin-open="contract-upload">
        {label}
      </button>
      <dialog ref={dialog} aria-label={label} className="menu-dialog" data-admin-form="contract-upload">
        <div className="menu-body">
          <h2 tabIndex={-1} autoFocus style={{ outline: "none" }}>{label}</h2>
          <label>
            Signed on
            <input
              type="date" name="signed_on" value={signedOn} min="2020-01-01" max={today} required disabled={state.busy}
              onChange={(e) => setSignedOn(e.currentTarget.value)} data-admin-contract-signed-on
            />
          </label>
          <p className="note" style={{ margin: 0 }}>The client sees this date. Then choose the signed PDF (up to 25 MB).</p>
          <input
            ref={input} type="file" accept="application/pdf,.pdf" hidden data-admin-contract-file
            onChange={(e) => {
              const file = e.currentTarget.files?.[0]
              e.currentTarget.value = ""
              if (file) void upload(file)
            }}
          />
          {state.error ? <p className="note" role="alert" style={{ color: "#E8907A", margin: 0 }} data-admin-error>{state.error}</p> : null}
          <div className="dfoot">
            <button type="button" className="btn" onClick={() => dialog.current?.close()} disabled={state.busy}>Cancel</button>
            <button type="button" className="btn pri" disabled={state.busy} onClick={() => input.current?.click()} data-admin-action="contract-upload">
              {state.busy ? "Uploading…" : "Choose PDF…"}
            </button>
          </div>
        </div>
      </dialog>
    </>
  )
}
