import Link from "next/link"
import type { ReactNode } from "react"
import {
  ActionButton, AutoSelect, SheetForm,
} from "@/components/portal/admin/action-form"
import { BrandMark, brandVars } from "@/components/portal/brand-mark"
import { PortalIcon } from "@/components/portal/icons"
import {
  addDocumentLinkAction, cycleStepAction, deleteDocumentAction, deleteTodoAction, setDocumentStatusAction, toggleTodoAdminAction,
} from "@/app/admin/(authed)/(portal)/actions"
import type { AdminEvent } from "@/lib/portal/admin/data"
import type { DocCategory } from "@/lib/portal/admin/input"
import { STAGE_LABEL } from "@/lib/portal/admin/view-model"
import { STEP_STATUS_LABEL, formatDate, money, planningSteps, safeHttpsUrl } from "@/lib/portal/view-model"
import {
  PORTAL_BRANDS, SALES_STAGES, type ClientRow, type DocumentRow, type TodoRow,
} from "@/lib/portal/types"

export const clientHref = (clientId: string, section = "", eventId?: string) =>
  `/admin/clients/${clientId}${section ? `/${section}` : ""}${eventId ? `?event=${eventId}` : ""}`

export function Stat({ label, value, note, gold }: { label: string; value: string; note: string; gold?: boolean }) {
  return (
    <div className="card stat" style={gold ? { borderColor: "rgba(201,168,105,.5)" } : undefined}>
      <div className={`lbl${gold ? " gold" : ""}`}>{label}</div>
      <b>{value}</b>
      <p>{note}</p>
    </div>
  )
}

export function ClientTag({ name }: { name: string }) {
  return <small style={{ color: "var(--mute)", display: "block" }}>{name}</small>
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label>{label}{children}</label>
}

const dv = (v: string | number | null | undefined) => (v == null ? "" : String(v))

/**
 * Contact name + email with an "Invite to portal now" checkbox (New account / New deal). The invite only goes
 * out when the box is ticked; the account/deal is saved either way.
 */
export function InviteFields() {
  return (
    <fieldset className="invitebox" data-admin-invite-fields>
      <legend className="lbl">Portal contact</legend>
      <div className="grid2" style={{ gap: 12 }}>
        <Field label="Contact name"><input name="invite_name" maxLength={120} autoComplete="off" /></Field>
        <Field label="Contact email"><input name="invite_email" type="email" autoComplete="off" placeholder="name@school.edu" /></Field>
      </div>
      <label className="check"><input type="checkbox" name="invite_now" /> Invite to portal now</label>
      <small style={{ color: "var(--mute)" }}>Sends a LUPFR sign-in email (magic link, no password). They&apos;ll see every event on this account.</small>
    </fieldset>
  )
}

/** All event fields (public + admin-only). Used by "New deal" and "Edit event". */
export function EventFields({ event, clients }: { event?: AdminEvent; clients?: Pick<ClientRow, "id" | "name">[] }) {
  const p = event?.private
  return (
    <>
      {clients ? (
        <Field label="Account">
          <select name="client_id" required defaultValue="">
            <option value="" disabled>Pick an account…</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
      ) : null}
      {event ? <input type="hidden" name="id" value={event.id} /> : null}
      <Field label="Event name"><input name="name" required maxLength={200} defaultValue={dv(event?.name)} /></Field>
      <div className="grid2" style={{ gap: 12 }}>
        <Field label="Sales stage (admin only)">
          <select name="sales_stage" defaultValue={event?.sales_stage ?? "qualify"}>
            {SALES_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
          </select>
        </Field>
        <Field label="Brand">
          <select name="brand" defaultValue={event?.brand ?? ""}>
            <option value="">Brand TBD</option>
            {PORTAL_BRANDS.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </Field>
        <Field label="Date"><input name="date" type="date" defaultValue={dv(event?.date)} /></Field>
        <Field label="Deal value $ (admin only)"><input name="value" inputMode="decimal" defaultValue={dv(p?.value)} placeholder="Blank = no budget yet" /></Field>
      </div>
      {event ? null : <InviteFields />}
      <details>
        <summary className="lbl gold" style={{ cursor: "pointer", padding: "8px 0" }}>Event details (client sees)</summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 10 }}>
          <div className="grid2" style={{ gap: 12 }}>
            <Field label="Start time"><input name="start_time" defaultValue={dv(event?.start_time)} placeholder="7:00 PM" /></Field>
            <Field label="End time"><input name="end_time" defaultValue={dv(event?.end_time)} /></Field>
            <Field label="Time note (if no start time)"><input name="time_note" defaultValue={dv(event?.time_note)} placeholder="Evening" /></Field>
            <Field label="Guests"><input name="guests" defaultValue={dv(event?.guests)} /></Field>
            <Field label="Venue"><input name="venue" defaultValue={dv(event?.venue)} /></Field>
            <Field label="Location (city)"><input name="location" defaultValue={dv(event?.location)} /></Field>
          </div>
          <Field label="Address"><input name="address" defaultValue={dv(event?.address)} /></Field>
          <Field label="Brief"><textarea name="brief" defaultValue={dv(event?.brief)} /></Field>
          <Field label="Arrival / boarding"><textarea name="arrival_notes" defaultValue={dv(event?.arrival_notes)} /></Field>
          <div className="grid2" style={{ gap: 12 }}>
            <Field label="Dress code & theme"><input name="dress_code" defaultValue={dv(event?.dress_code)} /></Field>
            <Field label="Age policy"><input name="age_policy" defaultValue={dv(event?.age_policy)} /></Field>
          </div>
          <Field label="Tickets / RSVP link (https://)"><input name="ticket_url" type="url" defaultValue={dv(event?.ticket_url)} /></Field>
          <Field label="Day-of contact"><input name="day_of_contact" defaultValue={dv(event?.day_of_contact)} /></Field>
        </div>
      </details>
      <details open={!!event}>
        <summary className="lbl gold" style={{ cursor: "pointer", padding: "8px 0" }}>Deal notes (admin only — never shown to the client)</summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 10 }}>
          <Field label="Value note"><input name="value_note" defaultValue={dv(p?.value_note)} /></Field>
          <Field label="Next action"><textarea name="next_action" defaultValue={dv(p?.next_action)} /></Field>
          <Field label="Status notes"><textarea name="status" defaultValue={dv(p?.status)} /></Field>
          <div className="grid2" style={{ gap: 12 }}>
            <Field label="Contact"><input name="contact" defaultValue={dv(p?.contact)} /></Field>
            <Field label="Owner"><input name="owner" defaultValue={dv(p?.owner)} /></Field>
          </div>
        </div>
      </details>
    </>
  )
}

export function DealCard({ event, clientName, payment }: { event: AdminEvent; clientName: string; payment?: ReactNode }) {
  return (
    <Link className="deal" href={clientHref(event.client_id, "events", event.id)} style={{ ...brandVars(event.brand), borderLeftColor: "var(--bc)", textDecoration: "none" }} data-admin-deal={event.id}>
      <span className="dr"><BrandMark brand={event.brand} size="13px" /><span className="dv">{event.private?.value != null ? money(event.private.value) : "—"}</span></span>
      <b>{event.name}</b>
      <small>{clientName}</small>
      {payment ? <span className="dpay">{payment}</span> : null}
    </Link>
  )
}

/** Admin to-do row: internal title, plus what the client sees for LUPFR to-dos. */
export function AdminTodoRow({ todo, clientName }: { todo: TodoRow; clientName?: string }) {
  const visibility = todo.owner === "client" ? null : todo.client_label ? `Client sees: “${todo.client_label}”` : "Internal — client never sees this"
  return (
    <div className="row" data-admin-todo={todo.id}>
      <ActionButton action={toggleTodoAdminAction} fields={{ id: todo.id }} className={`chk${todo.done ? " on" : ""}`} ariaLabel={todo.done ? "Reopen" : "Mark done"} testId="todo-toggle">
        {todo.done ? "✓" : ""}
      </ActionButton>
      <div className="f">
        <span className={todo.done ? "done-t" : undefined}>{todo.title}</span>
        {visibility ? <small style={{ color: todo.client_label ? "var(--champ)" : "var(--dim)", display: "block" }}>{visibility}</small> : null}
        {clientName ? <ClientTag name={clientName} /> : null}
      </div>
      <span className="due">{todo.due ? formatDate(todo.due) : ""}</span>
      <ActionButton action={deleteTodoAction} fields={{ id: todo.id }} ariaLabel="Delete to-do" confirmText="Delete this to-do?" testId="todo-delete">✕</ActionButton>
    </div>
  )
}

export const DOC_SECTIONS: Record<DocCategory, { title: string; sub: string; kinds: string[] }> = {
  agreement: { title: "Agreements", sub: "Event agreement, change orders and add-ons. Client sees these.", kinds: ["Event agreement", "Change order", "Add-on"] },
  shared: {
    title: "Requests & shared files", sub: "Guest lists, run of show, inspiration, certificates. Client sees these.",
    kinds: ["Request", "Guest list", "Run of show", "Inspiration", "Certificate (COI)", "Other"],
  },
  internal: {
    title: "Third-party & vendor contracts", sub: "LUPFR only — never visible to the client. Links only; files stay in #LUPFR.",
    kinds: ["Venue agreement", "Vendor contract", "Talent agreement", "Quote", "Email", "Tracker", "Other"],
  },
}

export const DOC_STATUS_OPTIONS: [string, string][] = [["draft", "Draft"], ["awaiting_signature", "Needs client signature"], ["signed", "Signed"]]

export function DocumentSection({ clientId, category, documents, events }: {
  clientId: string; category: DocCategory; documents: DocumentRow[]; events: Pick<AdminEvent, "id" | "name">[]
}) {
  const s = DOC_SECTIONS[category]
  return (
    <section className={`card grp${category === "internal" ? " priv" : ""}`} data-admin-docs={category}>
      <div className="gh">
        <div>
          <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>{category === "internal" ? <span className="lock" style={{ display: "inline-flex" }}><PortalIcon name="lock" strokeWidth={2} /></span> : null}{s.title}</h3>
          <span className="lbl">{s.sub}</span>
        </div>
        <div className="dact">
          <SheetForm label="+ Link" title={`Add link — ${s.title}`} action={addDocumentLinkAction} testId={`doc-add-${category}`}>
            <input type="hidden" name="client_id" value={clientId} />
            <input type="hidden" name="category" value={category} />
            <label>Name<input name="name" required maxLength={200} /></label>
            <label>Link (https://…)<input name="link" type="url" required pattern="https://.*" /></label>
            <label>Type<select name="kind">{s.kinds.map((k) => <option key={k}>{k}</option>)}</select></label>
            {events.length ? (
              <label>Event<select name="event_id" defaultValue=""><option value="">All events</option>{events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
            ) : null}
            {category === "agreement" ? (
              <label>Status<select name="status" defaultValue="draft">{DOC_STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            ) : null}
          </SheetForm>
        </div>
      </div>
      {documents.length ? documents.map((d) => {
        const href = safeHttpsUrl(d.link)
        return (
          <div className="drow" key={d.id} data-admin-doc={d.id}>
            <span className="dic"><PortalIcon name={d.link ? "link" : "file"} /></span>
            <div className="f">
              {href ? <a href={href} target="_blank" rel="noopener noreferrer">{d.name} ↗</a> : <b>{d.name}</b>}
              <small>{[d.kind, formatDate(d.created_at.slice(0, 10)), d.created_by_role === "client" ? "Client" : "LUPFR"].filter(Boolean).join(" · ")}</small>
            </div>
            {category === "agreement" ? (
              <AutoSelect action={setDocumentStatusAction} fields={{ id: d.id }} name="status" value={d.status ?? "draft"} options={DOC_STATUS_OPTIONS} ariaLabel={`Status of ${d.name}`} testId="doc-status" />
            ) : null}
            <ActionButton action={deleteDocumentAction} fields={{ id: d.id }} ariaLabel={`Delete ${d.name}`} confirmText="Delete this document link?" testId="doc-delete">✕</ActionButton>
          </div>
        )
      }) : <p className="note">Nothing here yet.</p>}
    </section>
  )
}

/** Chip-style filter link (prototype `.chip`). */
export function ChipLink({ href, on, children }: { href: string; on: boolean; children: ReactNode }) {
  return <Link href={href} className={`chip${on ? " on" : ""}`} style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }} aria-current={on ? "true" : undefined}>{children}</Link>
}

/** Admin tracker: tap a step to cycle Not started → In progress → Done (independent statuses). */
export function EditableTracker({ eventId, steps }: { eventId: string; steps: AdminEvent["steps"] }) {
  return (
    <div className="track" data-admin-tracker>
      {planningSteps(steps).map((s) => (
        <ActionButton key={s.name} action={cycleStepAction} fields={{ event_id: eventId, index: String(s.index) }}
          className={`st ${s.status} edit`} ariaLabel={`${s.name}: ${STEP_STATUS_LABEL[s.status]} — tap to change`} testId={`step-${s.index}`}>
          <span className="ic">{s.status === "done" ? <PortalIcon name="check" strokeWidth={3} /> : null}</span>
          <span className="tx"><span className="nm">{s.name}</span><span className="ss">{STEP_STATUS_LABEL[s.status]}</span></span>
          <span className="no">{String(s.index + 1).padStart(2, "0")}</span>
        </ActionButton>
      ))}
    </div>
  )
}
