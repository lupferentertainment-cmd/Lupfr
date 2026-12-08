/** @vitest-environment happy-dom */

import { render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/events/e1" }))
vi.mock("@/app/admin/(authed)/(portal)/actions", () => Object.fromEntries([
  "addTodoAction", "deleteTodoAction", "toggleTodoAdminAction", "updateTodoAction", "addInstallmentAction", "deleteInstallmentAction",
  "markInstallmentPaidAction", "sendInvoiceAction", "updateInstallmentAction", "voidInvoiceAction",
].map((k) => [k, vi.fn()])))
vi.mock("@/lib/portal/stripe", () => ({ stripeMode: () => "test" }))

import { DealTable } from "@/components/portal/admin/deal-table"
import { DealTasks } from "@/components/portal/admin/deal-tasks"
import {
  DealBadgePill, DealPaymentsBox, DealPaymentsCard, EventPayRow, InstallmentRows, PaymentGrid, SummaryLine, summaryItems,
} from "@/components/portal/admin/installments"
import type { AdminInstallment } from "@/lib/portal/admin/data"
import type { TodoRow } from "@/lib/portal/types"

/** Deal page pieces (portal v2 phase 2): tasks grouped by phase, compact Payments box. */

const todo = (o: Partial<TodoRow>): TodoRow => ({
  id: "t", client_id: "c", event_id: "e1", title: "Task", client_label: null, due: null, owner: "lupfr", done: false, kind: null,
  created_at: "", updated_at: "", ...o,
})

describe("DealTasks", () => {
  const tasks = [
    todo({ id: "a", title: "Client agreement signed", due: "2026-11-18", done: true }),
    todo({ id: "b", title: "Order step & repeat", due: "2027-01-06", kind: "money_out" }),
    todo({ id: "c", title: "Confirm payment 2 of 3", due: "2027-01-28", kind: "money_in" }),
    todo({ id: "d", title: "Guest list due from chapter", due: "2027-02-02", owner: "client" }),
    todo({ id: "e", title: "Run-of-show", due: "2027-02-06", kind: "checklist" }),
    todo({ id: "f", title: "Rebooking ask", due: null }),
  ]

  it("groups by phase with open counts, owner and type tags; no amounts", () => {
    const { container } = render(<DealTasks clientId="c" eventId="e1" eventDate="2027-02-06" tasks={tasks} />)
    const groups = [...container.querySelectorAll("[data-admin-task-phase]")].map((g) => [
      g.getAttribute("data-admin-task-phase"), g.querySelector(".ph2")!.textContent,
    ])
    expect(groups).toEqual([
      ["t30", "T–30 days1 open"], ["t14", "T–14 days1 open"], ["t7", "T–7 days1 open"], ["day", "Day of · Post1 open"], ["nodate", "No date1 open"],
    ])
    const row = (id: string) => container.querySelector(`[data-admin-todo="${id}"]`)!
    expect(row("a").className).toContain("done")
    expect(row("a").querySelector(".tag")!.textContent).toBe("Done")
    expect(row("b").querySelector(".tag")!.textContent).toBe("Money out")
    expect(row("b").querySelector(".tdue")!.textContent).toBe("Wed Jan 6")
    expect(row("c").querySelector(".tag")!.textContent).toBe("Money in")
    expect(row("d").querySelector(".tag")!.textContent).toBe("Client task")
    expect(row("d").querySelector(".town")!.textContent).toBe("Client")
    expect(row("b").querySelector(".town")!.textContent).toBe("Admin")
    expect(container.querySelector("[data-admin-tasks] h3")!.textContent).toContain("5 open")
    // Task forms have a type select and no amount field (no costs on the site).
    expect(container.querySelector('[data-admin-form="add-task"] select[name="kind"]')).not.toBeNull()
    expect(container.querySelector('[data-admin-tasks] input[name="amount"]')).toBeNull()
  })

  it("empty state", () => {
    const { container } = render(<DealTasks clientId="c" eventId="e1" eventDate={null} tasks={[]} />)
    expect(container.textContent).toContain("No tasks yet")
  })
})

describe("DealTable", () => {
  const event = (o: Record<string, unknown>) => ({
    id: "e1", client_id: "c", name: "Yacht", brand: "SEA//SIDE", sales_stage: "sent", date: "2026-11-01", time_note: null,
    private: { value: 9500, archived_at: null }, ...o,
  }) as never

  it("rows link to the deal page with stage, value, stale date and next step", () => {
    const { container } = render(<DealTable today="2026-12-08" rows={[
      { event: event({}), client: "Phi Psi", next: { title: "Follow up", due: "2026-12-01", late: true } },
      { event: event({ id: "e2", sales_stage: "lead", date: null, private: null, brand: null }), client: "Sigma", next: null },
      { event: event({ id: "e3", private: { value: 100, archived_at: "2026-12-01T00:00:00Z" } }), client: "Lost", next: { title: "x", due: null, late: false } },
    ]} />)
    const r1 = container.querySelector('[data-admin-event="e1"]')!
    expect(r1.getAttribute("href")).toBe("/admin/events/e1")
    expect(r1.querySelector("[data-admin-stale]")).not.toBeNull()
    expect(r1.querySelector(".tag")!.textContent).toBe("Sent")
    expect(r1.querySelector(".va")!.textContent).toBe("$9,500")
    expect(r1.querySelector(".when.late")!.textContent).toBe("Overdue")
    const r2 = container.querySelector('[data-admin-event="e2"]')!
    expect(r2.querySelector(".va.none")!.textContent).toBe("TBD")
    expect(r2.querySelector(".nx")!.className).toContain("none")
    expect(r2.querySelector(".dt")!.textContent).toBe("Date TBD")
    const r3 = container.querySelector('[data-admin-event="e3"]')!
    expect(r3.className).toContain("arch")
    expect(r3.querySelector(".tag")!.textContent).toBe("Lost · Sent")
    expect(r3.querySelector("[data-admin-stale]")).toBeNull()
  })

  it("account view hides the client column; empty state", () => {
    const { container } = render(<DealTable today="2026-12-08" showClient={false} rows={[{ event: event({}), client: "", next: null }]} />)
    expect(container.querySelector(".dtable")!.className).toContain("noclient")
    expect([...container.querySelectorAll('[role="columnheader"]')].map((h) => h.textContent)).not.toContain("Client")
    expect(render(<DealTable today="2026-12-08" rows={[]} />).container.textContent).toBe("No deals match.")
  })
})

describe("DealPaymentsBox", () => {
  const inst = (o: Partial<AdminInstallment>): AdminInstallment => ({
    id: "i", event_id: "e1", client_id: "c", event_name: "Yacht", label: "Payment", amount_cents: 317_000, due_date: "2027-01-15",
    status: "scheduled", method: "stripe", paid_at: null, amount_paid_cents: null, stripe_invoice_id: null, hosted_invoice_url: null,
    invoice_pdf_url: null, invoice_due_date: null, livemode: null, created_at: "", updated_at: "", ...o,
  })

  it("paid rows checked, next unpaid gold with Send invoice, + Add", () => {
    const { container } = render(
      <DealPaymentsBox eventId="e1" today="2026-12-08" installments={[
        inst({ id: "p1", label: "On signing", amount_cents: 316_000, status: "paid", method: "check", paid_at: "2026-11-18T20:00:00Z", due_date: "2026-11-18" }),
        inst({ id: "p2", label: "Payment 2", due_date: "2027-01-15" }),
        inst({ id: "p3", label: "Payment 3", due_date: "2027-02-02" }),
      ]} />,
    )
    const r = (id: string) => container.querySelector(`[data-admin-installment="${id}"]`)!
    expect(r("p1").querySelector(".pk")!.textContent).toBe("✓")
    expect(r("p1").querySelector(".pa")!.textContent).toBe("$3,160")
    expect(r("p2").className).toContain("nextp")
    expect(r("p3").className).not.toContain("nextp")
    expect(container.querySelector('[data-admin-open="send-invoice"]')).not.toBeNull()
    expect(container.querySelector('[data-admin-open="add-installment"]')).not.toBeNull()
    expect(r("p1").querySelector("small")!.textContent).toBe("Paid Nov 18")
  })

  it("invoiced next row → Invoice ↗; overdue and void rows; empty box", () => {
    const { container } = render(
      <DealPaymentsBox eventId="e1" today="2026-12-08" installments={[
        inst({ id: "v", label: "Old", status: "void", due_date: "2026-11-01" }),
        inst({ id: "inv", label: "Deposit", status: "invoiced", due_date: "2026-11-20", invoice_due_date: "2026-12-01", stripe_invoice_id: "in_1",
          hosted_invoice_url: "https://invoice.stripe.com/i/1", invoice_pdf_url: "https://pay.stripe.com/pdf" }),
      ]} />,
    )
    expect(container.querySelector('[data-admin-action="open-invoice"]')!.getAttribute("href")).toBe("https://invoice.stripe.com/i/1")
    expect(container.querySelector('[data-admin-installment="inv"]')!.className).toContain("late")
    const v = container.querySelector('[data-admin-installment="v"]')!
    expect(v.className).toContain("void")
    expect(v.querySelector("small")!.textContent).toBe("Void")
    expect([...container.querySelectorAll("[data-admin-installment]")].map((e) => e.getAttribute("data-admin-installment"))).toEqual(["inv", "v"])
    const empty = render(<DealPaymentsBox eventId="e2" today="2026-12-08" installments={[]} />).container
    expect(empty.textContent).toContain("No installments yet.")
    expect(empty.querySelector('[data-admin-open="send-invoice"]')).toBeNull()
  })

  it("installment ⋯ menus: editable, invoiced (mark paid + void invoice), paid (locked, method + amount)", () => {
    const { container } = render(
      <PaymentGrid testId="e1" withEvents>
        <InstallmentRows today="2026-12-08" billTo="chair@example.com" installments={[
          inst({ id: "s", label: "Final", due_date: "2027-02-02" }),
          inst({ id: "nd", label: "Extra", due_date: null }),
          inst({ id: "i", label: "Second", status: "invoiced", due_date: "2026-12-01", invoice_due_date: "2026-12-20", stripe_invoice_id: "in_2",
            hosted_invoice_url: "https://invoice.stripe.com/i/2", invoice_pdf_url: "https://pay.stripe.com/p2" }),
          inst({ id: "p", label: "Deposit", status: "paid", method: "zelle", due_date: "2026-11-01", paid_at: "2026-11-02T20:00:00Z", amount_paid_cents: 300_000 }),
          inst({ id: "r", label: "Refunded", status: "refunded", method: "check", due_date: "2026-10-01", paid_at: null }),
        ]} />
      </PaymentGrid>,
    )
    expect(container.querySelector('[role="columnheader"]')!.textContent).toBe("Event · installment")
    const menu = (id: string) => container.querySelector(`dialog[aria-label] [data-admin-form="${id}"]`)
    // Scheduled: Edit, Mark paid, Void, Delete.
    for (const f of ["edit-installment-s", "mark-paid-s", "void-installment-s", "delete-installment-s"]) expect(menu(f), f).not.toBeNull()
    expect(container.querySelector('[data-admin-form="mark-paid-s"] select[name="method"]') as HTMLSelectElement).toBeTruthy()
    // Invoiced: Mark paid (closes the Stripe Pay link) + Void invoice; original due date kept in the details.
    expect(menu("mark-paid-i")!.querySelector("[data-admin-markpaid-note]")!.textContent).toContain("Stripe invoice paid outside Stripe")
    expect(menu("void-invoice-i")).not.toBeNull()
    expect(menu("edit-installment-i")).toBeNull()
    expect(container.textContent).toContain("Originally due Dec 1, 2026")
    expect(container.querySelector('a[href="https://pay.stripe.com/p2"]')).not.toBeNull()
    // Paid: locked; shows method and the amount received when it differs.
    const paidMenu = container.querySelector('[data-admin-open="installment-menu-p"]')!.nextElementSibling!
    expect(paidMenu.textContent).toContain("Paid installments are locked.")
    expect(paidMenu.textContent).toContain("$3,000 received")
    expect(container.querySelector('[data-admin-open="installment-menu-r"]')!.nextElementSibling!.textContent).toContain("date not recorded")
    // Only the next unpaid row has an action; others show their status.
    expect(container.querySelectorAll('[data-admin-open="send-invoice"]').length + container.querySelectorAll('[data-admin-action="open-invoice"]').length).toBe(1)
    expect(container.querySelector('[data-admin-installment="p"] .pg-d')!.className).toContain("paid")
  })

  it("Send invoice sheet: past due date note, test mode, bill-to prefilled", () => {
    const { container } = render(
      <InstallmentRows today="2026-12-08" billTo="chair@example.com" installments={[inst({ id: "late", label: "Deposit", due_date: "2026-12-01" })]} />,
    )
    const form = container.querySelector('[data-admin-form="send-invoice"]')!
    expect(form.querySelector("[data-admin-past-due]")).not.toBeNull()
    expect(form.querySelector('[data-admin-stripe-mode="test"]')).not.toBeNull()
    expect((form.querySelector('input[name="email"]') as HTMLInputElement).value).toBe("chair@example.com")
    expect(container.querySelector('[data-admin-installment="late"]')!.getAttribute("data-status")).toBe("overdue")
    const undated = render(<InstallmentRows today="2026-12-08" installments={[inst({ id: "u", due_date: null })]} />).container
    expect(undated.querySelector('[data-admin-open="send-invoice"]')!.className).not.toContain("pri")
  })

  it("payments card, event row, badge and summary line", () => {
    const summary = { event_id: "e1", total_contracted_cents: 950_000, total_paid_cents: 316_000, balance_cents: 634_000,
      next_due_date: "2026-12-01", next_due_amount_cents: 317_000, has_overdue: true, installment_count: 3 }
    const card = render(<DealPaymentsCard eventId="e1" today="2026-12-08" summary={summary} installments={[inst({ id: "a", due_date: "2026-12-01" })]} />).container
    const flat = (s: string | null) => (s ?? "").replace(/\s+/g, " ") // the line uses NBSPs so it only wraps at separators
    expect(flat(card.querySelector("[data-admin-payment-summary]")!.textContent)).toBe("Contracted $9,500 · Paid $3,160 · Balance $6,340 · Overdue 1")
    expect(card.querySelector('[data-admin-deal-badge="overdue"]')).not.toBeNull()
    expect(render(<DealPaymentsCard eventId="e2" today="2026-12-08" summary={null} installments={[]} title="Yacht" />).container.textContent)
      .toContain("No installments yet. Add the deposit")
    const row = render(<EventPayRow eventId="e1" name="Yacht" sub="Phi Psi" href="/admin/events/e1" summary={summary} today="2026-12-08" />).container
    expect(row.textContent).toContain("$3,160 / $9,500")
    expect(row.querySelector(".pg-d")!.className).toContain("bad")
    expect(render(<EventPayRow eventId="e3" name="Empty" summary={undefined} today="2026-12-08" />).container.textContent).toBe("Empty——")
    expect(render(<DealBadgePill badge={{ kind: "paid", label: "Paid in full" }} />).container.textContent).toBe("Paid in full")
    expect(render(<DealBadgePill badge={null} />).container.innerHTML).toBe("")
    expect(summaryItems({ total_contracted_cents: 100, total_paid_cents: 0, balance_cents: 100 })).toHaveLength(3)
    expect(flat(render(<SummaryLine items={[["A", "1"], ["B", "2", "gold"]]} />).container.textContent)).toBe("A 1 · B 2")
    expect(render(<PaymentGrid><span /></PaymentGrid>).container.querySelector('[role="columnheader"]')!.textContent).toBe("Installment")
  })
})
