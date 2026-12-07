import type { Metadata } from "next"
import Link from "next/link"
import { ActionButton, AutoSelect, SheetForm } from "@/components/portal/admin/action-form"
import { EditableTracker, EventFields, clientHref } from "@/components/portal/admin/parts"
import { BrandMark, brandVars } from "@/components/portal/brand-mark"
import { EmptyBox } from "@/components/portal/portal-shell"
import { PlanHead } from "@/components/portal/tracker"
import {
  createEventAction, deleteEventAction, setContractSignedDateAction, setDealArchivedAction, setRequestStatusAction, updateEventAction,
} from "../../../actions"
import { ContractUpload } from "@/components/portal/admin/contract-upload"
import { DealPaymentsCard } from "@/components/portal/admin/installments"
import {
  loadAdminEvents, loadAdminInstallments, loadAdminPaymentSummaries, loadAdminServiceRequests, loadAdminServices, loadBillingEmails,
  signedContractUrl,
} from "@/lib/portal/admin/data"
import { getPortalPublicConfig } from "@/lib/portal/env"
import type { ContractStatus } from "@/lib/portal/types"
import { STAGE_LABEL, byDate, clientPhasePreview, isArchived } from "@/lib/portal/admin/view-model"
import { formatDate, money, requestLabel, todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Client events" }

const CONTRACT_LABEL: Record<ContractStatus, string> = { draft: "Not signed yet", sent: "Sent, not signed", signed: "Signed" }
const REQUEST_OPTIONS:[string, string][] = [["requested", "Requested"], ["quoted", "Quoted"], ["confirmed", "Confirmed"], ["removed", "Removed"]]

export default async function AdminClientEventsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ event?: string }> }) {
  const { id } = await params
  const { event: wanted } = await searchParams
  const today = todayInPortalTz()
  const events = [...(await loadAdminEvents(id))].sort(byDate)
  const event = events.find((e) => e.id === wanted) ?? events.find((e) => (e.date ?? "9999") >= today) ?? events[0]
  const newEvent = (
    <SheetForm label="+ New event" title="New event" action={createEventAction} testId="new-event">
      <input type="hidden" name="client_id" value={id} />
      <EventFields />
    </SheetForm>
  )
  if (!event) return <section className="card"><EmptyBox title="No events yet.">Create one to get planning.</EmptyBox><div style={{ textAlign: "center" }}>{newEvent}</div></section>

  const [services, requests, installments, summaries, billing, contractUrl] = await Promise.all([
    loadAdminServices(), loadAdminServiceRequests(event.id), loadAdminInstallments(id), loadAdminPaymentSummaries(), loadBillingEmails(),
    signedContractUrl(event.signed_contract_path),
  ])
  const portalConfig = getPortalPublicConfig()
  const p = event.private
  const time = event.start_time ? `${event.start_time}${event.end_time ? ` – ${event.end_time}` : ""}` : event.time_note
  const signedOn = event.contract_status === "signed" && event.signed_at ? todayInPortalTz(new Date(event.signed_at)) : null
  const archived = isArchived(event)

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <div className="tabs" role="navigation" aria-label="Client events" data-admin-event-tabs>
          {events.map((e) => (
            <Link key={e.id} href={clientHref(id, "events", e.id)} className={`chip${e.id === event.id ? " on" : ""}`} style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }}>{e.name}</Link>
          ))}
        </div>
        {newEvent}
      </div>

      <section className="card" style={{ ...brandVars(event.brand), borderTop: "2px solid var(--bc)" }} data-admin-event={event.id}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 12 }}>
          <BrandMark brand={event.brand} size="18px" />
          <h2 style={{ fontSize: 30, color: "var(--cream)" }}>{event.name}</h2>
          <span className="pill g" data-admin-stage-pill>{STAGE_LABEL[event.sales_stage]}</span>
          {archived ? <span className="pill" style={{ color: "#E8907A" }} data-admin-archived>Archived (lost)</span> : null}
          <span className="pill" data-admin-client-phase>Client sees: {clientPhasePreview(event.sales_stage, event.date, today)}</span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
            <SheetForm label="Edit event" title={`Edit — ${event.name}`} action={updateEventAction} testId="edit-event"><EventFields event={event} /></SheetForm>
            <ActionButton action={setDealArchivedAction} fields={{ event_id: event.id, archived: archived ? "0" : "1" }}
              testId={archived ? "restore-deal" : "archive-deal"} showResult
              confirmText={archived ? undefined : "Archive this deal as lost? It leaves the dashboard board and stays under Deals → Archived."}>
              {archived ? "Restore" : "Archive (lost)"}
            </ActionButton>
          </span>
        </div>
        <div className="emeta">
          <div><span className="lbl">Date</span><b className={event.date ? undefined : "tbd"}>{formatDate(event.date)}</b></div>
          <div><span className="lbl">Time</span><b className={time ? undefined : "tbd"}>{time || "TBD"}</b></div>
          <div><span className="lbl">Venue</span><b className={event.venue || event.location ? undefined : "tbd"}>{event.venue || event.location || "TBD"}</b></div>
          <div><span className="lbl">Deal value</span><b data-admin-value>{p?.value != null ? money(p.value) : "—"}</b>{p?.value_note ? <small className="vn">{p.value_note}</small> : null}</div>
        </div>
        <div className="dinfo" data-admin-private>
          <div className="di-next"><span className="lbl gold">Next action</span><p>{p?.next_action || "—"}</p></div>
          <div className="di-stat"><span className="lbl">Status notes</span><p style={{ whiteSpace: "pre-wrap" }}>{p?.status || "—"}</p></div>
          <div className="di-who">
            <span className="lbl">Contact</span><p>{p?.contact || "—"}</p>
            {p?.owner ? <><span className="lbl" style={{ marginTop: 10 }}>Owner</span><p>{p.owner}</p></> : null}
          </div>
        </div>
        {event.brief ? <p style={{ color: "var(--mute)", marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--line)" }}>{event.brief}</p> : null}
      </section>

      {/* One compact row (owner, 2026-12-07): "Contract · Signed Nov 18, 2026 ✎" + View PDF / Replace PDF. */}
      <section className="card crow" data-admin-contract={event.contract_status}>
        <span className="ct">
          <span className="lbl">Contract</span>
          <span aria-hidden="true" style={{ color: "var(--dim)" }}>·</span>
          <span data-admin-contract-state>
            {signedOn ? `Signed ${formatDate(signedOn)}` : CONTRACT_LABEL[event.contract_status]}
          </span>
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

      <DealPaymentsCard
        eventId={event.id} installments={installments.filter((i) => i.event_id === event.id)} summary={summaries.get(event.id)} today={today}
        billTo={billing.get(id) ?? null}
      />

      <section className="card">
        <PlanHead steps={event.steps} eyebrow="Planning" title="Where we're at." />
        <EditableTracker eventId={event.id} steps={event.steps} />
        <p className="note">Tap a step to change it. Steps are independent, not a sequence. The client sees these read-only.</p>
      </section>

      <section className="card" data-admin-requests>
        <h3>Service requests</h3>
        {requests.length ? requests.map((r) => (
          <div className="row" key={r.id} data-admin-request={r.service_id}>
            <div className="f">{requestLabel(r, services)}<small style={{ display: "block", color: "var(--dim)" }}>{formatDate(r.created_at.slice(0, 10))}</small></div>
            <AutoSelect action={setRequestStatusAction} fields={{ id: r.id }} name="status" value={r.status} options={REQUEST_OPTIONS} ariaLabel={`Status of ${requestLabel(r, services)}`} testId="request-status" />
          </div>
        )) : <p className="note">No service requests yet. Clients add them from their Overview.</p>}
      </section>

      <section className="card">
        <div className="head" style={{ marginBottom: 0 }}>
          <div><h3>Delete event</h3><small style={{ color: "var(--mute)" }}>Removes the event, its deal notes and service requests. To-dos and documents stay with the client.</small></div>
          <SheetForm label="Delete…" title={`Delete ${event.name}?`} action={deleteEventAction} submitLabel="Delete event" testId="delete-event">
            <input type="hidden" name="id" value={event.id} />
            <label>Type DELETE to confirm<input name="confirm" required autoComplete="off" /></label>
          </SheetForm>
        </div>
      </section>
    </>
  )
}
