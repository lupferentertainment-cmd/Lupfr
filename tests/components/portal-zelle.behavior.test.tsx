/** @vitest-environment happy-dom */

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { render } from "@testing-library/react"
import { ContractRow, InstallmentList, PaymentsCard, StatusCard, Timeline } from "@/components/portal/event-money"
import { signedAtForDay } from "@/lib/portal/admin/input"
import type { ActivityRow, ClientInstallmentRow, ClientZelleSettings, PaymentSummaryRow } from "@/lib/portal/types"

/**
 * Zelle + "Signed on" rendering with FIXED settings. The browser checks no longer change the shared
 * payment_settings / portal_settings rows (Production clients read them; owner, 2026-12-07), so the
 * on / limit / off cases are proven here instead.
 */

const TODAY = "2026-12-05"
const row = (o: Partial<ClientInstallmentRow>): ClientInstallmentRow => ({
  id: "i", event_id: "e", label: "Deposit", amount_cents: 100_000, due_date: "2026-12-20", display_status: "scheduled",
  pay_url: null, receipt_url: null, paid_at: null, amount_paid_cents: null, updated_at: "", ...o,
})
const rows = [
  row({ id: "paid", label: "Deposit", amount_cents: 300_000, display_status: "paid", paid_at: "2026-11-17T20:00:00Z", receipt_url: "https://pay.stripe.com/r" }),
  row({ id: "inv", label: "Second installment", amount_cents: 450_000, display_status: "invoiced", pay_url: "https://invoice.stripe.com/i/x" }),
  row({ id: "sch", label: "Final balance", amount_cents: 250_000, due_date: "2027-01-15" }),
]
const NOTE = "Zelle limits are set by your bank, usually $1,000–$5,000 per day. For larger amounts, use Pay now."
const zelle = (o: Partial<ClientZelleSettings> = {}): ClientZelleSettings => ({
  zelle: "pay@example.com", zelle_name: "LUPFR Entertainment", note: NOTE, zelle_max_cents: null, ...o,
})
const zelleRows = (c: HTMLElement) => [...c.querySelectorAll("[data-portal-zelle]")].map((d) => d.closest("li")?.getAttribute("data-status"))

describe("client: Or pay by Zelle", () => {
  it("on: collapsed box under each unpaid row (not paid), Pay now stays primary, recipient/name/amount/memo/note", () => {
    const { container } = render(<InstallmentList rows={rows} today={TODAY} zelle={zelle()} eventName="Harbor Lights Gala" />)
    expect(zelleRows(container)).toEqual(["invoiced", "scheduled"])
    const box = container.querySelector<HTMLDetailsElement>('[data-status="invoiced"] details[data-portal-zelle]')!
    expect(box.open).toBe(false)
    expect(box.querySelector("summary")!.textContent).toContain("Or pay by Zelle")
    expect(box.querySelector("[data-portal-zelle-to]")!.textContent).toContain("pay@example.com")
    expect(box.querySelector("[data-portal-zelle-to]")!.textContent).toContain("LUPFR Entertainment")
    expect(box.textContent).toContain("$4,500")
    expect(box.querySelector("[data-portal-zelle-memo]")!.textContent).toBe("Harbor Lights Gala — Second installment")
    expect(box.querySelector("[data-portal-zelle-note]")!.textContent).toBe(NOTE)
    expect(container.querySelector('[data-status="invoiced"] [data-portal-pay]')!.className).toContain("pri")
  })
  it("Hide Zelle above $3,000: the $4,500 row shows only Pay now; the $2,500 row keeps Zelle", () => {
    const { container } = render(<InstallmentList rows={rows} today={TODAY} zelle={zelle({ zelle_max_cents: 300_000 })} eventName="E" />)
    expect(zelleRows(container)).toEqual(["scheduled"])
    expect(container.querySelectorAll('[data-status="invoiced"] [data-portal-pay]')).toHaveLength(1)
  })
  it("off: no recipient (or no settings) → no Zelle anywhere", () => {
    for (const z of [null, zelle({ zelle: null }), zelle({ zelle: "  " })]) {
      const { container, unmount } = render(<InstallmentList rows={rows} today={TODAY} zelle={z} eventName="E" />)
      expect(container.querySelectorAll("[data-portal-zelle]")).toHaveLength(0)
      unmount()
    }
  })
})

describe('client: contract "Signed on" day', () => {
  const event = { id: "e", name: "E", date: "2027-02-06", contract_status: "signed" as const, signed_at: signedAtForDay("2026-11-18"), has_signed_contract: true }
  it("strip: the Signed segment shows the signed day", () => {
    const { container } = render(<StatusCard event={event} rows={rows} summary={null} today={TODAY} />)
    const dates = [...container.querySelectorAll("[data-portal-strip-date]")]
    expect(dates.map((d) => `${d.closest("[data-portal-strip]")!.getAttribute("data-portal-strip")}:${d.textContent}`)).toEqual(["signed:Nov 18"])
  })
  it("timeline: an entry logged at upload time shows and sorts on the signed day", () => {
    const act = (id: string, type: ActivityRow["type"], created_at: string): ActivityRow => ({ id, event_id: "e", actor: "admin", type, message: id, created_at })
    const { container } = render(
      <Timeline today={TODAY} signedAt={event.signed_at} activity={[
        act("Contract signed", "contract.signed", "2026-12-04T20:00:00Z"),
        act("Invoice sent", "invoice.sent", "2026-12-01T20:00:00Z"),
        act("Payment received", "payment.received", "2026-11-20T20:00:00Z"),
      ]} />,
    )
    expect([...container.querySelectorAll("li")].map((li) => `${li.querySelector("time")!.textContent} ${li.querySelector("span")!.textContent}`))
      .toEqual(["Dec 1 Invoice sent", "Nov 20 Payment received", "Nov 18 Contract signed"])
  })
})

describe("client payments card: balance, rows and contract states", () => {
  const sum = (o: Partial<PaymentSummaryRow> = {}): PaymentSummaryRow => ({
    event_id: "e", total_contracted_cents: 1_000_000, total_paid_cents: 300_000, balance_cents: 700_000, next_due_date: null,
    next_due_amount_cents: null, has_overdue: false, installment_count: 3, ...o,
  })
  const ev = (o: Partial<{ contract_status: "draft" | "sent" | "signed"; signed_at: string | null; has_signed_contract: boolean }> = {}) => ({
    id: "e", name: "Gala", date: "2027-02-06", contract_status: "signed" as const, signed_at: signedAtForDay("2026-11-10"), has_signed_contract: true, ...o,
  })
  it("balance card: contracted / paid / balance, bar %, overdue tone; hidden without installments", () => {
    const { container, rerender } = render(<PaymentsCard event={ev()} rows={rows} summary={sum({ has_overdue: true })} today={TODAY} heading="Payments" />)
    expect(container.querySelector("[data-portal-balance]")!.textContent).toContain("$7,000")
    expect(container.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("30")
    expect(container.querySelector("[data-portal-balance] b.late")).not.toBeNull()
    rerender(<PaymentsCard event={ev()} rows={rows} summary={sum({ total_contracted_cents: 0, balance_cents: -5 })} today={TODAY} heading="Payments" />)
    expect(container.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("0")
    expect(container.querySelector("[data-portal-balance]")!.textContent).toContain("$0")
    rerender(<PaymentsCard event={ev()} rows={[]} summary={sum({ installment_count: 0 })} today={TODAY} heading="Payments" />)
    expect(container.querySelector("[data-portal-balance]")).toBeNull()
    expect(container.textContent).toContain("Your payment schedule will appear here")
  })
  it("rows: overdue Pay now, refunded receipt, paid without a date, short payment, unsafe links, TBD due", () => {
    const { container } = render(<InstallmentList today={TODAY} rows={[
      row({ id: "o", label: "Late", display_status: "overdue", due_date: "2026-12-01", pay_url: "https://invoice.stripe.com/i/o" }),
      row({ id: "x", label: "Bad link", display_status: "invoiced", pay_url: "javascript:alert(1)" }),
      row({ id: "r", label: "Refunded", display_status: "refunded", receipt_url: "https://pay.stripe.com/r2" }),
      row({ id: "p", label: "Partial", display_status: "paid", amount_cents: 100_000, amount_paid_cents: 60_000, paid_at: null }),
      row({ id: "t", label: "Later", due_date: null }),
    ]} />)
    const li = (id: string) => container.querySelector(`[data-portal-installment="${id}"]`)!
    expect(li("o").textContent).toContain("Overdue · Dec 1")
    expect(li("o").querySelector("[data-portal-pay]")!.getAttribute("href")).toBe("https://invoice.stripe.com/i/o")
    expect(li("x").querySelector("a")).toBeNull()
    expect(li("x").textContent).toContain("Invoice sent")
    expect(li("r").querySelector("[data-portal-receipt]")).not.toBeNull()
    expect(li("p").textContent).toContain("$600 received")
    expect(li("p").textContent).toContain("Paid")
    expect(li("t").textContent).toContain("Due date TBD")
  })
  it("contract row: signed with download, signed without a date or PDF, sent, being prepared", () => {
    const text = (e: ReturnType<typeof ev>) => {
      const { container, unmount } = render(<ContractRow event={e} today={TODAY} />)
      const out = { t: container.textContent, dl: container.querySelector("[data-portal-contract-download]") !== null }
      unmount()
      return out
    }
    expect(text(ev())).toEqual({ t: expect.stringContaining("Signed Nov 10"), dl: true })
    expect(text(ev({ signed_at: null, has_signed_contract: false }))).toEqual({ t: expect.stringMatching(/Signed(?!\s*\w{3} \d)/), dl: false })
    expect(text(ev({ contract_status: "sent", signed_at: null })).t).toContain("Sent for your signature")
    expect(text(ev({ contract_status: "draft", signed_at: null })).t).toContain("Being prepared")
  })
  it("status card: title, late next step with Pay link; empty timeline message", () => {
    const { container } = render(<StatusCard title="Gala" event={ev()} today={TODAY} summary={null}
      rows={[row({ id: "o", label: "Final", display_status: "overdue", due_date: "2026-12-01", pay_url: "https://invoice.stripe.com/i/o" })]} />)
    expect(container.textContent).toContain("Gala")
    expect(container.querySelector(".cx-next.late")).not.toBeNull()
    expect(container.querySelector("[data-portal-next-pay]")!.getAttribute("href")).toBe("https://invoice.stripe.com/i/o")
    const { container: tl } = render(<Timeline activity={[]} today={TODAY} />)
    expect(tl.textContent).toContain("Updates about your contract and payments will show here.")
  })
})

describe("browser checks never write settings Production clients see (owner, 2026-12-07)", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
  it("no verify script updates/inserts/deletes payment_settings or portal_settings", () => {
    for (const f of fs.readdirSync(path.join(root, "scripts")).filter((n) => /^verify-portal-.*\.mjs$/.test(n))) {
      const src = fs.readFileSync(path.join(root, "scripts", f), "utf8")
      expect(src, f).not.toMatch(/from\(\s*["'](payment_settings|portal_settings)["']\s*\)\s*\.(update|upsert|insert|delete)\b/)
      expect(src, f).not.toMatch(/\b(update|insert\s+into|delete\s+from)\s+(public\.)?(payment_settings|portal_settings)\b/i)
    }
  })
})
