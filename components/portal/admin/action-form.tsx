"use client"

import { useEffect, useRef, useState, useSyncExternalStore, useTransition, type FormEvent, type ReactNode } from "react"
import { usePathname, useRouter } from "next/navigation"
import type { AdminResult } from "@/app/admin/(authed)/(portal)/actions"

type Action = (fd: FormData) => Promise<AdminResult>

const FLASH_KEY = "lupfr-admin-flash"

/** `flash`: the form closes on success (SheetForm), so show its message as a page flash instead. */
function useAdminAction(action: Action, onOk?: (r: Extract<AdminResult, { ok: true }>) => void, flash = false) {
  const router = useRouter()
  const pathname = usePathname() ?? "/"
  const [pending, start] = useTransition()
  const [result, setResult] = useState<AdminResult | null>(null)
  const submit = (fd: FormData) =>
    start(async () => {
      const r = await action(fd)
      setResult(r)
      if (r.ok) {
        onOk?.(r)
        if (r.redirectTo) {
          // The form unmounts on navigation: carry its message (e.g. "Invite sent…") to the destination page.
          if (r.message) writeFlash({ from: flashPath(pathname), path: flashPath(r.redirectTo), message: r.message })
          router.push(r.redirectTo)
        } else {
          if (flash && r.message) writeFlash({ from: flashPath(pathname), path: flashPath(pathname), message: r.message })
          router.refresh()
        }
      }
    })
  return { pending, result, submit, clear: () => setResult(null) }
}

/**
 * Submit without React's `<form action>` auto-reset, which clears every field even when the server refuses
 * the input (e.g. New deal with "Invite to portal now" but no email). Forms reset only on success (onOk).
 */
const keepOnError = (submit: (fd: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  submit(new FormData(e.currentTarget))
}

/** `from`: the page that submitted (still mounted until the push lands — not stale there). */
type Flash = { from: string; path: string; message: string }
const FLASH_EVENT = "lupfr-admin-flash"
/** admin.lupfr.com serves /admin/x at /x: compare paths without the prefix or query. */
const flashPath = (href: string) => href.split("?")[0].replace(/^\/admin(?=\/|$)/, "") || "/"

function writeFlash(f: Flash | null) {
  if (f) window.sessionStorage.setItem(FLASH_KEY, JSON.stringify(f))
  else window.sessionStorage.removeItem(FLASH_KEY)
  window.dispatchEvent(new Event(FLASH_EVENT))
}

const subscribeFlash = (cb: () => void) => {
  window.addEventListener(FLASH_EVENT, cb)
  return () => window.removeEventListener(FLASH_EVENT, cb)
}

/** Message carried across a redirect: shown on the destination page until dismissed or the owner moves on. */
export function AdminFlash() {
  const here = flashPath(usePathname() ?? "/")
  const raw = useSyncExternalStore(subscribeFlash, () => window.sessionStorage.getItem(FLASH_KEY), () => null)
  let flash: Flash | null = null
  try { flash = raw ? (JSON.parse(raw) as Flash) : null } catch { flash = null }
  const stale = !!flash && flash.path !== here && flash.from !== here
  useEffect(() => { if (stale) writeFlash(null) }, [stale])
  if (!flash || stale || flash.path !== here) return null
  return (
    <p className="note flash" role="status" data-admin-flash>
      {flash.message}
      <button type="button" className="lnk" onClick={() => writeFlash(null)} aria-label="Dismiss">✕</button>
    </p>
  )
}

function Feedback({ result }: { result: AdminResult | null }) {
  if (!result) return null
  if (!result.ok) return <p className="note" role="alert" style={{ color: "#E8907A", margin: 0 }} data-admin-error>{result.error}</p>
  return result.message ? <p className="note" role="status" style={{ margin: 0 }} data-admin-ok>{result.message}</p> : null
}

/**
 * Inline form posting to an admin server action; shows the result and resets on success.
 * `closeDialogOnOk`: when the form sits inside a <dialog> (e.g. a MenuDialog), close it after a successful save.
 */
export function ActionForm({
  action, children, submitLabel = "Save", testId, resetOnOk = true, className, closeDialogOnOk = false, submitClass = "btn pri",
}: {
  action: Action; children: ReactNode; submitLabel?: string; testId?: string; resetOnOk?: boolean; className?: string; closeDialogOnOk?: boolean
  submitClass?: string
}) {
  const ref = useRef<HTMLFormElement>(null)
  const { pending, result, submit } = useAdminAction(action, () => {
    if (resetOnOk) ref.current?.reset()
    if (closeDialogOnOk) ref.current?.closest("dialog")?.close()
  })
  return (
    <form ref={ref} onSubmit={keepOnError(submit)} data-admin-form={testId} className={className}>
      {children}
      <Feedback result={result} />
      <button type="submit" className={submitClass} disabled={pending}>{pending ? "Saving…" : submitLabel}</button>
    </form>
  )
}

/**
 * Compact "⋯" row menu: opens a dialog (bottom sheet on phones) holding several independent forms/links,
 * e.g. Edit / Mark paid / Delete for one installment. Keeps dense rows to a single small trigger.
 */
export function MenuDialog({ title, children, ariaLabel, testId }: { title: string; children: ReactNode; ariaLabel: string; testId?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button type="button" className="pg-more" aria-label={ariaLabel} title={ariaLabel} onClick={() => dialog.current?.showModal()} data-admin-open={testId}>⋯</button>
      <dialog ref={dialog} aria-label={title} className="menu-dialog">
        <div className="menu-body">
          {/* Focus lands on the title, not the first input, so opening the menu doesn't pop the iPhone keyboard. */}
          <h2 tabIndex={-1} autoFocus style={{ outline: "none" }}>{title}</h2>
          {children}
          <div className="dfoot">
            <button type="button" className="btn" onClick={() => dialog.current?.close()}>Close</button>
          </div>
        </div>
      </dialog>
    </>
  )
}

/** "+ Add …" button that opens the prototype's dialog (a bottom sheet on phones). */
export function SheetForm({
  label, title, action, children, submitLabel = "Save", testId, buttonClass = "btn sm", ariaLabel,
}: {
  label: string; title: string; action: Action; children: ReactNode; submitLabel?: string; testId?: string; buttonClass?: string
  /** For icon-only triggers (e.g. ✎). */
  ariaLabel?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const { pending, result, submit, clear } = useAdminAction(action, () => {
    form.current?.reset()
    dialog.current?.close()
  }, true)
  return (
    <>
      <button type="button" className={buttonClass} onClick={() => { clear(); dialog.current?.showModal() }} data-admin-open={testId}
        aria-label={ariaLabel} title={ariaLabel}>{label}</button>
      <dialog ref={dialog} aria-label={title}>
        <form ref={form} onSubmit={keepOnError(submit)} data-admin-form={testId}>
          <h2>{title}</h2>
          {children}
          {/* Success messages go to the page flash (the sheet closes); only errors show here. */}
          <Feedback result={result && !result.ok ? result : null} />
          <div className="dfoot">
            <button type="button" className="btn" onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="btn pri" disabled={pending}>{pending ? "Saving…" : submitLabel}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

/** One-tap action (toggle, delete, cycle a step) with hidden fields. `showResult`: render the outcome inline. */
export function ActionButton({
  action, fields, children, className = "btn sm", ariaLabel, confirmText, testId, title, showResult = false,
}: {
  action: Action; fields: Record<string, string>; children: ReactNode; className?: string; ariaLabel?: string
  confirmText?: string; testId?: string; title?: string; showResult?: boolean
}) {
  const { pending, result, submit } = useAdminAction(action)
  return (
    <form
      action={submit}
      style={{ display: "contents" }}
      onSubmit={(e) => { if (confirmText && !window.confirm(confirmText)) e.preventDefault() }}
    >
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <button type="submit" className={className} aria-label={ariaLabel} title={result && !result.ok ? result.error : title} disabled={pending} data-admin-action={testId}>
        {pending && showResult ? "Sending…" : children}
      </button>
      {showResult ? <span className="act-result"><Feedback result={result} /></span> : null}
    </form>
  )
}

/** Select that saves on change (agreement status, service request status). */
export function AutoSelect({
  action, fields, name, value, options, ariaLabel, testId,
}: { action: Action; fields: Record<string, string>; name: string; value: string; options: [string, string][]; ariaLabel: string; testId?: string }) {
  const { pending, result, submit } = useAdminAction(action)
  return (
    <form action={submit} style={{ display: "contents" }}>
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <select
        name={name} defaultValue={value} aria-label={ariaLabel} disabled={pending} data-admin-select={testId}
        title={result && !result.ok ? result.error : undefined}
        style={{ minHeight: 40, padding: "6px 10px", fontSize: 16 }}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
      >
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </form>
  )
}
