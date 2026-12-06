import type { Metadata } from "next"
import Link from "next/link"
import { ActionButton, ActionForm, SheetForm } from "@/components/portal/admin/action-form"
import { Stat, clientHref } from "@/components/portal/admin/parts"
import { BrandMark } from "@/components/portal/brand-mark"
import { EmptyBox } from "@/components/portal/portal-shell"
import { addMemberAction, removeMemberAction, updateClientAction } from "../../actions"
import { DealBadgePill } from "@/components/portal/admin/installments"
import {
  loadAdminClient, loadAdminEvents, loadAdminInstallments, loadAdminMembers, loadAdminPaymentSummaries, loadAdminTodos,
} from "@/lib/portal/admin/data"
import { dealBadge, formatCents } from "@/lib/portal/admin/payments"
import { STAGE_LABEL, byDate, clientPhasePreview } from "@/lib/portal/admin/view-model"
import { formatDate, money, todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Client" }

export default async function AdminClientOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const today = todayInPortalTz()
  const [client, events, members, todos, installments, summaries] = await Promise.all([
    loadAdminClient(id), loadAdminEvents(id), loadAdminMembers(id), loadAdminTodos(id), loadAdminInstallments(id), loadAdminPaymentSummaries(),
  ])
  if (!client) return null
  const open = todos.filter((t) => !t.done)
  const outstanding = events.reduce((s, e) => s + (summaries.get(e.id)?.balance_cents ?? 0), 0)
  const live = installments.filter((i) => i.status !== "void")

  return (
    <>
      <section className="grid3">
        <Stat label="Events" value={String(events.length)} note={events.map((e) => STAGE_LABEL[e.sales_stage]).join(" · ") || "No events yet"} />
        <Stat label="Open to-dos" value={String(open.length)} note={`${open.filter((t) => t.owner === "client").length} waiting on the client`} />
        <Stat label="Outstanding" value={formatCents(outstanding)} note={`${live.filter((i) => i.status === "paid").length} of ${live.length} installments paid`} gold />
      </section>

      <section className="card" data-admin-client-events>
        <div className="head" style={{ marginBottom: 12 }}>
          <h2>Events</h2>
          <Link className="btn sm" href={clientHref(client.id, "events")}>Manage events →</Link>
        </div>
        {events.length ? [...events].sort(byDate).map((e) => (
          <div className="row" key={e.id}>
            <div className="f">
              <BrandMark brand={e.brand} size="13px" />
              <b style={{ display: "block", fontWeight: 600 }}>{e.name}</b>
              <small style={{ color: "var(--mute)" }}>{formatDate(e.date)} · {e.private?.value != null ? money(e.private.value) : "No budget yet"}</small>
            </div>
            <DealBadgePill badge={dealBadge(summaries.get(e.id))} />
            <span className="pill g">{STAGE_LABEL[e.sales_stage]}</span>
            <span className="pill" title="What the client sees">Client sees: {clientPhasePreview(e.sales_stage, e.date, today)}</span>
            <Link className="btn sm" href={clientHref(client.id, "events", e.id)}>Open →</Link>
          </div>
        )) : <EmptyBox title="No events yet.">Create one from the Events tab.</EmptyBox>}
      </section>

      <section className="card" data-admin-members>
        <div className="head" style={{ marginBottom: 12 }}>
          <div><h2>Client access</h2><small style={{ color: "var(--mute)" }}>Portal members see only this client&apos;s events, to-dos, documents, payments and messages.</small></div>
        </div>
        {members.length ? members.map((m) => (
          <div className="row" key={m.user_id} data-admin-member={m.email ?? m.user_id}>
            <div className="f">{m.email ?? m.user_id}<small style={{ display: "block", color: "var(--dim)" }}>Added {formatDate(m.created_at.slice(0, 10))}</small></div>
            <ActionButton action={removeMemberAction} fields={{ client_id: client.id, user_id: m.user_id }} ariaLabel={`Remove ${m.email ?? "member"}`}
              confirmText={`Remove ${m.email ?? "this member"}? They lose portal access immediately.`} testId="member-remove">Remove</ActionButton>
          </div>
        )) : <p className="note">No client members yet.</p>}
        <ActionForm action={addMemberAction} submitLabel="Send invite" testId="add-member" className="addmember">
          <input type="hidden" name="client_id" value={client.id} />
          <label>Add client member (email)<input name="email" type="email" required autoComplete="off" placeholder="name@company.com" /></label>
          <p className="note" style={{ margin: 0 }}>New people get an invite email from events@lupfr.com; existing portal users get a sign-in link. Only invite booked clients.</p>
        </ActionForm>
      </section>

      <section className="card">
        <div className="head" style={{ marginBottom: 0 }}>
          <div><h2>Client details</h2><small style={{ color: "var(--mute)" }}>Type is admin-only; clients see the name.</small></div>
          <SheetForm label="Edit" title="Edit client" action={updateClientAction} testId="edit-client">
            <input type="hidden" name="id" value={client.id} />
            <label>Client name<input name="name" required maxLength={200} defaultValue={client.name} /></label>
            <label>Type (admin only)<input name="type" maxLength={80} defaultValue={client.type ?? ""} /></label>
          </SheetForm>
        </div>
      </section>
    </>
  )
}
