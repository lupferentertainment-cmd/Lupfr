import type { Metadata } from "next"
import Link from "next/link"
import { ActionButton, SheetForm } from "@/components/portal/admin/action-form"
import { Stat, clientHref } from "@/components/portal/admin/parts"
import { BrandMark } from "@/components/portal/brand-mark"
import { EmptyBox } from "@/components/portal/portal-shell"
import { addMemberAction, removeMemberAction, resendMemberAction, setBillingEmailAction, updateClientAction } from "../../actions"
import { resolveBillTo, type MemberStatus } from "@/lib/portal/admin/accounts"
import { pacificDay } from "@/lib/portal/client-payments"
import { DealBadgePill } from "@/components/portal/admin/installments"
import {
  loadAdminClient, loadAdminEvents, loadAdminInstallments, loadAdminMembers, loadAdminPaymentSummaries, loadAdminTodos,
} from "@/lib/portal/admin/data"
import { dealBadge, formatCents } from "@/lib/portal/admin/payments"
import { STAGE_LABEL, byDate, clientPhasePreview } from "@/lib/portal/admin/view-model"
import { formatDate, money, todayInPortalTz } from "@/lib/portal/view-model"

export const metadata: Metadata = { title: "Account" }

/** "Invited Dec 5" / "Last sign-in Dec 5" (Pacific day). */
function memberWhen(s: MemberStatus) {
  if (!s.at) return s.state === "active" ? "Signed in" : "Not signed in yet"
  return `${s.state === "active" ? "Last sign-in" : "Invited"} ${formatDate(pacificDay(s.at))}`
}

export default async function AdminClientOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const today = todayInPortalTz()
  const [client, events, members, todos, installments, summaries] = await Promise.all([
    loadAdminClient(id), loadAdminEvents(id), loadAdminMembers(id), loadAdminTodos(id), loadAdminInstallments(id), loadAdminPaymentSummaries(),
  ])
  if (!client) return null
  const billTo = resolveBillTo(client.billing_email, members)
  const firstInvited = resolveBillTo(null, members)?.email ?? null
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
          <div>
            <h2>People with access</h2>
            <small style={{ color: "var(--mute)" }}>Everyone here sees all of {client.name}&apos;s events, and nothing from other accounts.</small>
          </div>
          <SheetForm label="Invite to portal" title="Invite to portal" action={addMemberAction} testId="add-member" buttonClass="btn pri sm" submitLabel="Send invite">
            <input type="hidden" name="client_id" value={client.id} />
            <label>Name<input name="name" maxLength={120} autoComplete="off" placeholder="First and last name" /></label>
            <label>Email<input name="email" type="email" required autoComplete="off" placeholder="name@school.edu" /></label>
            <p className="note" style={{ margin: 0 }}>
              They get a LUPFR email from events@lupfr.com with a one-tap sign-in link — no password. People who already have a portal login get a sign-in link instead.
            </p>
          </SheetForm>
        </div>
        {members.length ? members.map((m) => {
          const who = m.name ?? m.email ?? "this person"
          const isBillTo = !!billTo && !!m.email && billTo.email.toLowerCase() === m.email.toLowerCase()
          return (
            <div className="row member" key={m.user_id} data-admin-member={m.email ?? m.user_id}>
              <div className="f">
                <b style={{ display: "block", fontWeight: 600 }}>{m.name ?? m.email ?? "Unknown"}</b>
                {m.name && m.email ? <small style={{ display: "block", color: "var(--mute)" }}>{m.email}</small> : null}
              </div>
              <span className="mstatus">
                <span className={`pill${m.status.state === "active" ? " g" : ""}`} data-admin-member-status={m.status.state}>
                  {m.status.state === "active" ? "Active" : "Invited"}
                </span>
                <small data-admin-member-when>{memberWhen(m.status)}</small>
                {isBillTo ? <span className="pill" data-admin-billto-tag>Bill-to</span> : null}
              </span>
              <span className="macts">
                <ActionButton action={resendMemberAction} fields={{ client_id: client.id, user_id: m.user_id }} ariaLabel={`Resend sign-in email to ${who}`}
                  testId="member-resend" showResult>Resend</ActionButton>
                <ActionButton action={removeMemberAction} fields={{ client_id: client.id, user_id: m.user_id }} ariaLabel={`Remove ${who}`}
                  confirmText={`Remove ${who}? They lose portal access immediately.`} testId="member-remove">Remove</ActionButton>
              </span>
            </div>
          )
        }) : <p className="note">Nobody has access yet. Invite the account&apos;s main contact first — they become the default bill-to.</p>}

        <div className="row billto" data-admin-billto>
          <div className="f">
            <span className="lbl">Stripe bill-to</span>
            <b style={{ display: "block", fontWeight: 600 }} data-admin-billto-email>{billTo?.email ?? "Not set"}</b>
            <small style={{ color: "var(--mute)" }}>
              {billTo?.source === "account" ? "Set for this account." : billTo ? "First person invited (default)." : "Invite someone, or set an email."}
            </small>
          </div>
          <SheetForm label="Change" title="Stripe bill-to" action={setBillingEmailAction} testId="billing-email" submitLabel="Save">
            <input type="hidden" name="id" value={client.id} />
            <label>Invoice email<input name="billing_email" type="email" autoComplete="off" defaultValue={client.billing_email ?? ""} placeholder={firstInvited ?? "treasurer@school.edu"} /></label>
            <p className="note" style={{ margin: 0 }}>
              Stripe invoices for every event on this account go here. Leave blank to use the first person invited{firstInvited ? ` (${firstInvited})` : ""}.
            </p>
          </SheetForm>
        </div>
      </section>

      <section className="card">
        <div className="head" style={{ marginBottom: 0 }}>
          <div><h2>Account details</h2><small style={{ color: "var(--mute)" }}>Type is admin-only; people with access see the name.</small></div>
          <SheetForm label="Edit" title="Edit account" action={updateClientAction} testId="edit-client">
            <input type="hidden" name="id" value={client.id} />
            <label>Account name<input name="name" required maxLength={200} defaultValue={client.name} /></label>
            <label>Type (admin only)<input name="type" maxLength={80} defaultValue={client.type ?? ""} /></label>
          </SheetForm>
        </div>
      </section>
    </>
  )
}
