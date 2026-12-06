"use client"

import { useRef, useState, useTransition, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import type { AdminResult } from "@/app/admin/(authed)/(portal)/actions"

type Action = (fd: FormData) => Promise<AdminResult>

function useAdminAction(action: Action, onOk?: (r: Extract<AdminResult, { ok: true }>) => void) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [result, setResult] = useState<AdminResult | null>(null)
  const submit = (fd: FormData) =>
    start(async () => {
      const r = await action(fd)
      setResult(r)
      if (r.ok) {
        onOk?.(r)
        if (r.redirectTo) router.push(r.redirectTo)
        else router.refresh()
      }
    })
  return { pending, result, submit }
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
    <form ref={ref} action={submit} data-admin-form={testId} className={className}>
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
  label, title, action, children, submitLabel = "Save", testId, buttonClass = "btn sm",
}: { label: string; title: string; action: Action; children: ReactNode; submitLabel?: string; testId?: string; buttonClass?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const { pending, result, submit } = useAdminAction(action, () => {
    form.current?.reset()
    dialog.current?.close()
  })
  return (
    <>
      <button type="button" className={buttonClass} onClick={() => dialog.current?.showModal()} data-admin-open={testId}>{label}</button>
      <dialog ref={dialog} aria-label={title}>
        <form ref={form} action={submit} data-admin-form={testId}>
          <h2>{title}</h2>
          {children}
          <Feedback result={result} />
          <div className="dfoot">
            <button type="button" className="btn" onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="btn pri" disabled={pending}>{pending ? "Saving…" : submitLabel}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

/** One-tap action (toggle, delete, cycle a step) with hidden fields. */
export function ActionButton({
  action, fields, children, className = "btn sm", ariaLabel, confirmText, testId, title,
}: {
  action: Action; fields: Record<string, string>; children: ReactNode; className?: string; ariaLabel?: string
  confirmText?: string; testId?: string; title?: string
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
        {children}
      </button>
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
