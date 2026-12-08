import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ActionButton, ActionForm, AutoSelect, MenuDialog, SheetForm } from "@/components/portal/admin/action-form"
import { ContractUpload } from "@/components/portal/admin/contract-upload"
import { DealTasks } from "@/components/portal/admin/deal-tasks"
import { DealPaymentsBox } from "@/components/portal/admin/installments"
import { EditableTracker, EventFields } from "@/components/portal/admin/parts"
import { BrandMark, brandVars } from "@/components/portal/brand-mark"
import { PlanHead } from "@/components/portal/tracker"
import {
  deleteEventAction, setContractSignedDateAction, setDealArchivedAction, setEventStageAction, setNowNoteAction, setRequestStatusAction,
  updateEventAction,
} from "../../actions"
import { split } from "@/lib/portal/admin/dashboard"
import { dealTracker } from "@/lib/portal/admin/deal"
import {
  loadAdminClient, loadAdminEvents, loadAdminInstallments, loadAdminPaymentSummaries, loadAdminServiceRequests, loadAdminServices,
  loadAdminTodos, loadBillingEmails, signedContractUrl,
} from "@/lib/portal/admin/data"
import { formatCents } from "@/lib/portal/admin/payments"
import { STAGE_LABEL, clientPhasePreview, isArchived } from "@/lib/portal/admin/view-model"
import { getPortalPublicConfig } from "@/lib/portal/env"
import { SALES_STAGES, type ContractStatus } from "@/lib/portal/types"
import { formatDate, money, requestLabel, todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Deal" }

const CONTRACT_LABEL: Record<ContractStatus, string> = { draft: "Not signed yet", sent: "Sent, not signed", signed: "Signed" }
const REQUEST_OPTIONS: [string, string][] = [["requested", "Requested"], ["quoted", "Quoted"], ["confirmed", "Confirmed"], ["removed", "Removed"]]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** "Valentine's Yacht" → ["Valentine's", "Yacht"]: the last word gets the Playfair italic accent (dashboard style). */
function titleParts(name: string): [string, string] {
  const i = name.trim().lastIndexOf(" ")
  return i > 0 ? [name.slice(0, i), name.slice(i + 1)] : ["", name]
}

/** "Sat, Feb 6" for the Event details box. */
const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })

/**
 * Deal page (docs/portal/PORTAL_DESIGN_V2.md → Deal page; mockup "Admin · Deal page"). Header with the stage tracker,
 * Package / Payments / Event details boxes, the contract row, tasks grouped by phase, then "Where we're at" + the
 * client-visible "Now" note, and the quieter deal notes and service requests. Client view / Run-of-show come with
 * their phases (owner, 2026-12-08); no dead buttons.
 */
export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID.test(id)) notFound()
  const today = todayInPortalTz()
  const event = (await loadAdminEvents()).find((e) => e.id === id)
  if (!event) notFound()
  const [client, todos, services, requests, installments, summaries, billing, contractUrl] = await Promise.all([
    loadAdminClient(event.client_id), loadAdminTodos(event.client_id), loadAdminServices(), loadAdminServiceRequests(event.id),
    loadAdminInstallments(event.client_id), loadAdminPaymentSummaries(), loadBillingEmails(), signedContractUrl(event.signed_contract_path),
  ])
  const portalConfig = getPortalPublicConfig()
  const p = event.private
  const summary = summaries.get(event.id)
  const archived = isArchived(event)
  const signedOn = event.contract_status === "signed" && event.signed_at ? todayInPortalTz(new Date(event.signed_at)) : null
  const tasks = todos.filter((t) => t.event_id === event.id)
  const track = dealTracker(event, summary, today)
  const [lead, accent] = titleParts(event.name)
  const collected = summary ? summary.total_paid_cents / 100 : 0
  const contracted = summary?.total_contracted_cents ? summary.total_contracted_cents / 100 : null
  const pkg = contracted ?? p?.value ?? null
  // No schedule yet → the whole package is outstanding.
  const outstanding = contracted != null && summary ? summary.balance_cents / 100 : pkg ?? 0
  const [cPct, oPct] = split(collected, Math.max(outstanding, 0))
  const time = event.start_time ? `${event.start_time}${event.end_time ? `–${event.end_time}` : ""}` : event.time_note
  const where = [event.venue, event.location].filter(Boolean).join(" · ")
  const clientLink = `/admin/clients/${event.client_id}`
  const editSheet = (label: string, cls: string, aria?: string) => (
    <SheetForm label={label} ariaLabel={aria} title={`Edit — ${event.name}`} action={updateEventAction} testId="edit-event" buttonClass={cls}>
      <EventFields event={event} />
    </SheetForm>
  )

  return (
    <>
      <div className="lbl dcrumb"><Link href="/admin/events">Deals</Link> / <Link href={clientLink}>{client?.name ?? "Account"}</Link></div>
      <section className="dealhead" style={brandVars(event.brand)} data-admin-event={event.id}>
        <div className="dh-top">
          <div className="dh-t">
            <div className="dh-tags">
              <BrandMark brand={event.brand} size="15px" />
              <span className="tag" data-admin-stage-pill>{STAGE_LABEL[event.sales_stage]}</span>
              {archived ? <span className="tag bad" data-admin-archived>Archived (lost)</span> : null}
              <span className="tag" data-admin-client-phase title="What the client's portal shows">Client sees: {clientPhasePreview(event.sales_stage, event.date, today)}</span>
            </div>
            <h1 className="gt">{lead ? <>{lead} </> : null}<em>{accent}</em></h1>
          </div>
          <div className="dbtns">
            {editSheet("Edit", "btn")}
            <MenuDialog title={event.name} ariaLabel="More deal actions" testId="deal-menu">
              <h3 className="mh">Move to</h3>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {SALES_STAGES.map((s) => (
                  <ActionButton key={s} action={setEventStageAction} fields={{ event_id: event.id, stage: s }}
                    className={`btn sm${s === event.sales_stage ? " pri" : ""}`} testId={`deal-move-${s}`}>{STAGE_LABEL[s]}</ActionButton>
                ))}
              </div>
              <h3 className="mh">{archived ? "Restore" : "Archive (lost)"}</h3>
              <ActionButton action={setDealArchivedAction} fields={{ event_id: event.id, archived: archived ? "0" : "1" }}
                testId={archived ? "restore-deal" : "archive-deal"} showResult>
                {archived ? "Restore to the board" : "Archive (lost)"}
              </ActionButton>
              <p className="note" style={{ margin: 0 }}>Archived deals leave the dashboard board and stay under Deals → Archived.</p>
              <h3 className="mh">Delete</h3>
              <ActionForm action={deleteEventAction} submitLabel="Delete event" submitClass="btn" testId="delete-event" resetOnOk={false} closeDialogOnOk>
                <input type="hidden" name="id" value={event.id} />
                <label>Type DELETE to confirm<input name="confirm" required autoComplete="off" /></label>
                <p className="note" style={{ margin: 0 }}>Removes the event, its deal notes and service requests. Tasks and documents stay with the account.</p>
              </ActionForm>
            </MenuDialog>
          </div>
        </div>
        <ol className="stepper" aria-label="Deal progress" data-admin-deal-track>
          {track.map((s) => (
            <li key={s.step} className={s.state === "todo" ? undefined : s.state} aria-current={s.state === "cur" ? "step" : undefined} data-state={s.state}>{s.step}</li>
          ))}
        </ol>
      </section>

      <section className="kpi3 deal3" data-admin-deal-boxes>
        <div className="kbox" data-admin-package>
          <div className="lbl">Package</div>
          <b className="kv gt" data-admin-value>{pkg != null ? money(pkg) : "TBD"}</b>
          {p?.value_note ? <small className="vn">{p.value_note}</small> : null}
          <div className="sbar"><i style={{ width: `${cPct}%`, background: "var(--brass)" }} /><i style={{ width: `${oPct}%`, background: "#3A3631" }} /></div>
          <div className="sleg">
            <span><i style={{ background: "#B2935E" }} />Collected {formatCents(Math.round(collected * 100))}</span>
            <span><i style={{ background: "#3A3631" }} />Outstanding {money(Math.max(outstanding, 0))}</span>
          </div>
        </div>
        <DealPaymentsBox eventId={event.id} installments={installments.filter((i) => i.event_id === event.id)} today={today} billTo={billing.get(event.client_id) ?? null} />
        <div className="kbox" data-admin-event-details>
          <div className="lbl kh">Event details {editSheet("✎", "pg-more", "Edit event details")}</div>
          <div className="drow2"><span>Date</span><b className={event.date ? undefined : "tbd"}>{event.date ? longDay(event.date) : "TBD"}{time ? ` · ${time}` : ""}</b></div>
          <div className="drow2"><span>Where</span><b className={where ? undefined : "tbd"}>{where || "TBD"}</b></div>
          <div className="drow2"><span>Guests</span><b className={event.guests ? undefined : "tbd"}>{event.guests || "TBD"}</b></div>
          <div className="drow2"><span>Contact</span><b className={p?.contact || event.day_of_contact ? undefined : "tbd"}>{p?.contact || event.day_of_contact || "—"}</b></div>
          {event.address ? <div className="drow2"><span>Address</span><b>{event.address}</b></div> : null}
        </div>
      </section>

      {/* One compact row (owner, 2026-12-07): "Contract · Signed Nov 18, 2026 ✎" + View PDF / Replace PDF. */}
      <section className="card crow" data-admin-contract={event.contract_status}>
        <span className="ct">
          <span className="lbl">Contract</span>
          <span aria-hidden="true" style={{ color: "var(--dim)" }}>·</span>
          <span data-admin-contract-state>{signedOn ? `Signed ${formatDate(signedOn)}` : CONTRACT_LABEL[event.contract_status]}</span>
          {signedOn ? (
            <SheetForm label="✎" ariaLabel="Edit signed date" title="Signed on" action={setContractSignedDateAction} testId="contract-signed-on"
              buttonClass="pg-more" submitLabel="Save date">
              <input type="hidden" name="event_id" value={event.id} />
              <label>
                Signed on
                <input type="date" name="signed_on" defaultValue={signedOn} min="2020-01-01" max={today} required key={signedOn} />
              </label>
              <p className="note" style={{ margin: 0 }}>The client sees this date.</p>
            </SheetForm>
          ) : null}
        </span>
        <span className="acts">
          {contractUrl ? <a className="btn sm" href={contractUrl} target="_blank" rel="noopener noreferrer" data-admin-contract-link>View PDF</a> : null}
          {portalConfig ? (
            <ContractUpload eventId={event.id} config={portalConfig} today={today} currentSignedOn={signedOn}
              label={event.signed_contract_path ? "Replace PDF" : "Upload signed PDF"} />
          ) : null}
        </span>
      </section>

      <DealTasks clientId={event.client_id} eventId={event.id} eventDate={event.date} tasks={tasks} />

      <section className="card" data-admin-where>
        <PlanHead steps={event.steps} eyebrow="Client portal" title="Where we're at." />
        <EditableTracker eventId={event.id} steps={event.steps} />
        <p className="note">Tap a step to change it. The client sees these read-only.</p>
        <ActionForm action={setNowNoteAction} submitLabel="Save Now note" submitClass="btn sm" testId="now-note" resetOnOk={false} className="nowf">
          <input type="hidden" name="event_id" value={event.id} />
          <label>Now (one line the client will see)
            <input name="now_note" maxLength={140} defaultValue={event.now_note ?? ""} key={event.now_note ?? ""} placeholder="Vessel locked. Guest list due Feb 2." data-admin-now-note />
          </label>
        </ActionForm>
      </section>

      <section className="card quiet" data-admin-private>
        <div className="dsh"><h3>Deal notes <span className="lbl">Admin only</span></h3>{editSheet("Edit", "btn sm")}</div>
        <div className="dinfo">
          <div className="di-next"><span className="lbl gold">Next action</span><p>{p?.next_action || "—"}</p></div>
          <div className="di-stat"><span className="lbl">Status notes</span><p style={{ whiteSpace: "pre-wrap" }}>{p?.status || "—"}</p></div>
          <div className="di-who"><span className="lbl">Owner</span><p>{p?.owner || "—"}</p></div>
        </div>
        {event.brief ? <p className="note" style={{ marginTop: 12 }}>{event.brief}</p> : null}
      </section>

      <section className="card quiet" data-admin-requests>
        <h3>Service requests</h3>
        {requests.length ? requests.map((r) => (
          <div className="row" key={r.id} data-admin-request={r.service_id}>
            <div className="f">{requestLabel(r, services)}<small style={{ display: "block", color: "var(--dim)" }}>{formatDate(r.created_at.slice(0, 10))}</small></div>
            <AutoSelect action={setRequestStatusAction} fields={{ id: r.id }} name="status" value={r.status} options={REQUEST_OPTIONS} ariaLabel={`Status of ${requestLabel(r, services)}`} testId="request-status" />
          </div>
        )) : <p className="note">No service requests yet. Clients add them from their Overview.</p>}
      </section>
    </>
  )
}
