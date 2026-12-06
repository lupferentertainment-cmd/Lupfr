import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  STATUS_LABEL, centsToInput, dealBadge, formatCents, installmentDisplayStatus, installmentGroups, isLocked, nextUnpaid, paidAtFromDate,
  parseAmountCents, parseManualMethod, shortDate, sortInstallments, sumCents,
} from "@/lib/portal/admin/payments"
import { todayInPortalTz } from "@/lib/portal/view-model"
import { INSTALLMENT_STATUSES, type PaymentInstallmentRow } from "@/lib/portal/types"

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), "utf8")

const inst = (o: Partial<PaymentInstallmentRow>): PaymentInstallmentRow => ({
  id: "i", event_id: "e", label: "Deposit", amount_cents: 100000, due_date: null, status: "scheduled", method: "stripe",
  stripe_invoice_id: null, hosted_invoice_url: null, invoice_pdf_url: null, paid_at: null, amount_paid_cents: null, livemode: null,
  created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", ...o,
})

describe("admin payments: amounts", () => {
  it("parses dollars to integer cents without float drift", () => {
    expect(parseAmountCents("$6,340")).toBe(634000)
    expect(parseAmountCents("0.29")).toBe(29)
    expect(parseAmountCents("1234.5")).toBe(123450)
    expect(parseAmountCents("19.99")).toBe(1999)
    expect(parseAmountCents("")).toBeNull()
    for (const bad of ["0", "0.00", "-5", "1.234", "abc", "100000001", 5]) expect(parseAmountCents(bad), String(bad)).toBeUndefined()
  })
  it("formats cents for display and back into the editor", () => {
    expect(formatCents(950000)).toBe("$9,500")
    expect(formatCents(123450)).toBe("$1,234.50")
    expect(formatCents("75000")).toBe("$750")
    expect(formatCents(null)).toBe("$0")
    expect(centsToInput(634000)).toBe("6340")
    expect(centsToInput(123450)).toBe("1234.50")
  })
})

describe("admin payments: status, locks, badges", () => {
  const today = "2026-12-05"
  it("overdue is derived (scheduled/invoiced and due before today) — same rule as migration 0005", () => {
    expect(installmentDisplayStatus(inst({ due_date: "2026-12-04" }), today)).toBe("overdue")
    expect(installmentDisplayStatus(inst({ due_date: "2026-12-04", status: "invoiced", stripe_invoice_id: "in_1" }), today)).toBe("overdue")
    expect(installmentDisplayStatus(inst({ due_date: today }), today)).toBe("scheduled")
    expect(installmentDisplayStatus(inst({ due_date: null }), today)).toBe("scheduled")
    expect(installmentDisplayStatus(inst({ due_date: "2020-01-01", status: "paid" }), today)).toBe("paid")
    expect(installmentDisplayStatus(inst({ due_date: "2020-01-01", status: "void" }), today)).toBe("void")
    const sql = read("supabase/migrations/0005_stripe_payments.sql")
    expect(sql).toContain("when i.status in ('scheduled', 'invoiced')\n     and i.due_date < (now() at time zone 'America/Los_Angeles')::date then 'overdue'")
    for (const s of [...INSTALLMENT_STATUSES, "overdue" as const]) expect(STATUS_LABEL[s]).toBeTruthy()
  })
  it("invoiced, paid, void, refunded or anything with a Stripe invoice is locked", () => {
    expect(isLocked(inst({}))).toBe(false)
    for (const status of ["invoiced", "paid", "void", "refunded"] as const) expect(isLocked(inst({ status })), status).toBe(true)
    expect(isLocked(inst({ stripe_invoice_id: "in_123" }))).toBe(true)
  })
  it("deal badge: none without a schedule; Overdue beats Balance due; Paid in full at zero balance", () => {
    const s = { total_contracted_cents: 950000, balance_cents: 634000, has_overdue: false, installment_count: 2 }
    expect(dealBadge(null)).toBeNull()
    expect(dealBadge({ ...s, installment_count: 0, total_contracted_cents: 0 })).toBeNull()
    expect(dealBadge(s)).toEqual({ kind: "due", label: "Balance due" })
    expect(dealBadge({ ...s, has_overdue: true })).toEqual({ kind: "overdue", label: "Overdue" })
    expect(dealBadge({ ...s, balance_cents: 0 })).toEqual({ kind: "paid", label: "Paid in full" })
  })
  it("groups and sorts the admin-wide list; void rows are left out", () => {
    const rows = [
      inst({ id: "up", due_date: "2026-12-30" }), inst({ id: "late", due_date: "2026-12-01", status: "invoiced", stripe_invoice_id: "in_x" }),
      inst({ id: "tbd" }), inst({ id: "paid", status: "paid" }), inst({ id: "void", status: "void" }),
    ]
    const g = installmentGroups(rows, today)
    expect([g.overdue, g.upcoming, g.paid].map((l) => l.map((r) => r.id))).toEqual([["late"], ["up", "tbd"], ["paid"]])
    expect(sortInstallments([inst({ id: "b", due_date: null }), inst({ id: "a", due_date: "2027-01-01" })]).map((r) => r.id)).toEqual(["a", "b"])
    expect(sumCents(g.upcoming)).toBe(200000)
  })
  it("short due dates fit the 72px column; year only when the month alone is ambiguous", () => {
    expect(shortDate("2027-01-15", today)).toBe("Jan 15")
    expect(shortDate("2026-11-28", today)).toBe("Nov 28")
    expect(shortDate("2028-03-02", today)).toBe("Mar ’28")
    expect(shortDate(null, today)).toBe("TBD")
    expect(shortDate("garbage", today)).toBe("TBD")
  })
  it("only the next unpaid installment (earliest due, undated last) gets the action", () => {
    const rows = [inst({ id: "paid", status: "paid", due_date: "2026-01-01" }), inst({ id: "tbd" }), inst({ id: "feb", due_date: "2027-02-01" }), inst({ id: "jan", due_date: "2027-01-15", status: "invoiced", stripe_invoice_id: "in_1" })]
    expect(nextUnpaid(rows)?.id).toBe("jan")
    expect(nextUnpaid([inst({ status: "paid" })])).toBeNull()
  })
  it("manual payments: only check / Zelle / other; date stored so the Pacific day never shifts", () => {
    expect(parseManualMethod("zelle")).toBe("zelle")
    expect(parseManualMethod("stripe")).toBeNull()
    expect(parseManualMethod("cash")).toBeNull()
    const at = paidAtFromDate("2026-12-05")
    expect(todayInPortalTz(new Date(at))).toBe("2026-12-05")
    expect(todayInPortalTz(new Date(paidAtFromDate("2026-07-04")))).toBe("2026-07-04")
  })
})

describe("admin payment actions (static guards)", () => {
  const actions = read("app/admin/(authed)/(portal)/actions.ts")
  const fn = (name: string) => {
    const start = actions.indexOf(`export async function ${name}(`)
    expect(start, name).toBeGreaterThan(-1)
    const next = actions.indexOf("\nexport async function ", start + 1)
    return actions.slice(start, next === -1 ? undefined : next)
  }
  it("every installment action checks the admin session first", () => {
    for (const name of ["addInstallmentAction", "updateInstallmentAction", "deleteInstallmentAction", "markInstallmentPaidAction"]) {
      expect(fn(name), name).toMatch(/return run\(async \(\) => \{\s+const \{ actor, db \} = await admin\(\)/)
    }
  })
  it("edit / delete / mark paid are guarded in the database and reject locked rows", () => {
    expect(actions).toMatch(/q\.eq\("id", id\)\.eq\("status", EDITABLE_STATUS\)\.is\("stripe_invoice_id", null\)/)
    for (const name of ["updateInstallmentAction", "deleteInstallmentAction", "markInstallmentPaidAction"]) {
      const body = fn(name)
      expect(body, name).toContain("editable(db.from(\"payment_installments\")")
      expect(body, name).toContain("if (!data?.length) throw new Reject(LOCKED)")
    }
  })
  it("mark paid makes no Stripe call and logs a client-safe 'Payment received' entry", () => {
    const body = fn("markInstallmentPaidAction")
    expect(body).not.toMatch(/stripe/i)
    expect(body).toContain('"payment.received", `Payment received: ${before.label}`')
    expect(body).toContain("parseManualMethod")
  })
  it("the legacy per-client payments table is no longer written by the admin", () => {
    expect(actions).not.toMatch(/from\("payments"\)/)
  })
})
