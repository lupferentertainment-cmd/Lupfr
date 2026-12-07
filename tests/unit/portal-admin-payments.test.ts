import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  OVERDUE_INVOICE_DAYS, STATUS_LABEL, centsToInput, dealBadge, effectiveDueDate, formatCents, installmentDisplayStatus, installmentGroups, invoiceDaysUntilDue,
  isLocked, nextUnpaid, paidAtFromDate, parseAmountCents, parseManualMethod, shortDate, sortInstallments, sumCents,
} from "@/lib/portal/admin/payments"
import { todayInPortalTz } from "@/lib/portal/view-model"
import { INSTALLMENT_STATUSES, type PaymentInstallmentRow } from "@/lib/portal/types"

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), "utf8")

const inst = (o: Partial<PaymentInstallmentRow>): PaymentInstallmentRow => ({
  id: "i", event_id: "e", label: "Deposit", amount_cents: 100000, due_date: null, invoice_due_date: null, status: "scheduled", method: "stripe",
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
  it("invoiced rows use the Stripe invoice due date for display + overdue; others the scheduled date (0006)", () => {
    const reinvoiced = inst({ status: "invoiced", stripe_invoice_id: "in_1", due_date: "2026-11-28", invoice_due_date: "2026-12-12" })
    expect(effectiveDueDate(reinvoiced)).toBe("2026-12-12")
    expect(installmentDisplayStatus(reinvoiced, today)).toBe("invoiced")
    expect(installmentDisplayStatus({ ...reinvoiced, invoice_due_date: "2026-12-04" }, today)).toBe("overdue")
    expect(effectiveDueDate(inst({ due_date: "2026-11-28", invoice_due_date: "2026-12-12" }))).toBe("2026-11-28") // not invoiced
    expect(effectiveDueDate(inst({ status: "invoiced", stripe_invoice_id: "in_2", due_date: "2026-11-28" }))).toBe("2026-11-28")
    expect(sortInstallments([reinvoiced, inst({ id: "dec5", due_date: "2026-12-05" })]).map((r) => r.id)).toEqual(["dec5", "i"])
    const sql = read("supabase/migrations/0006_invoice_due_date.sql")
    const expr = "case when i.status = 'invoiced' and i.invoice_due_date is not null then i.invoice_due_date else i.due_date end"
    expect(sql.split(expr).length - 1).toBeGreaterThanOrEqual(3) // summary, client due_date, client overdue
    expect(read("app/admin/(authed)/(portal)/actions.ts")).toContain("invoice_due_date: invoice.due_date ? todayInPortalTz(new Date(invoice.due_date * 1000)) : null")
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
  it("invoice due days: days until the due date, minimum 1; already past → 7 (owner rule)", () => {
    expect(invoiceDaysUntilDue("2026-12-20", today)).toBe(15)
    expect(invoiceDaysUntilDue("2026-12-06", today)).toBe(1)
    expect(invoiceDaysUntilDue(today, today)).toBe(1)
    expect(invoiceDaysUntilDue("2026-11-28", today)).toBe(OVERDUE_INVOICE_DAYS)
    expect(OVERDUE_INVOICE_DAYS).toBe(7)
    expect(invoiceDaysUntilDue("2027-03-14", "2027-03-13")).toBe(1) // across the DST change
  })
  it("sort is stable: undated paid rows by paid day, identical timestamps by id", () => {
    const paid = inst({ id: "z-paid", status: "paid", paid_at: "2026-11-24T20:00:00Z", amount_paid_cents: 1 })
    const open = inst({ id: "a-open" })
    expect(sortInstallments([open, paid]).map((r) => r.id)).toEqual(["z-paid", "a-open"])
    expect(sortInstallments([inst({ id: "b" }), inst({ id: "a" })]).map((r) => r.id)).toEqual(["a", "b"])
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
    const exported = actions.indexOf(`export async function ${name}(`)
    const start = exported > -1 ? exported : actions.indexOf(`\nasync function ${name}(`)
    expect(start, name).toBeGreaterThan(-1)
    const end = actions.indexOf("\n}\n", start) // end of this top-level function
    expect(end, name).toBeGreaterThan(start)
    return actions.slice(start, end + 2)
  }
  it("every installment, invoice and contract action checks the admin session first", () => {
    for (const name of [
      "addInstallmentAction", "updateInstallmentAction", "deleteInstallmentAction", "markInstallmentPaidAction", "sendInvoiceAction",
      "voidInvoiceAction", "confirmContractUploadAction", "setContractSignedDateAction",
    ]) {
      expect(fn(name), name).toMatch(/return run\(async \(\) => \{\s+const \{ actor, db \} = await admin\(\)/)
    }
    expect(fn("createContractUploadAction")).toMatch(/return run\(async \(\) => \{\s+const \{ db \} = await admin\(\)/)
  })
  it("Send invoice: send_invoice, card + ACH, metadata, claims the row before emailing, 7-day rule", () => {
    const body = fn("sendInvoiceAction")
    for (const s of [
      'collection_method: "send_invoice"', 'payment_method_types: ["card", "us_bank_account"]', "metadata = { event_id: event.id, installment_id: id }",
      "invoiceDaysUntilDue(dueDate, todayInPortalTz())", 'pending_invoice_items_behavior: "exclude"', "auto_advance: false",
      "invoice: draft.id", "livemode: invoice.livemode", '"invoice.sent"',
    ]) expect(body, s).toContain(s)
    // The guarded DB claim happens after finalize and before the email; a lost race voids before sending.
    const finalize = body.indexOf("finalizeInvoice(")
    const claim = body.indexOf("editable(db.from(\"payment_installments\").update(patch), id)")
    const send = body.indexOf("sendInvoice(invoice.id)")
    expect(finalize).toBeGreaterThan(-1)
    expect(claim).toBeGreaterThan(finalize)
    expect(send).toBeGreaterThan(claim)
    expect(body.slice(claim, send)).toContain("voidInvoice(invoice.id)")
    expect(body).toContain("invoices.del(draft.id)")
  })
  it("Void only touches invoiced rows and refuses paid Stripe invoices", () => {
    const body = fn("voidInvoiceAction")
    expect(body).toContain('.eq("status", "invoiced").eq("stripe_invoice_id", invoiceId)')
    expect(body).toContain('current.status === "paid"')
    expect(body).toContain('"invoice.voided"')
    // A never-invoiced row is voided locally with the same DB guard as edit/delete (no Stripe call on that path).
    const local = body.slice(body.indexOf("if (inst.status === EDITABLE_STATUS && !invoiceId)"), body.indexOf("const mode = stripeMode()"))
    expect(local).toContain('editable(db.from("payment_installments").update({ status: "void" }), id)')
    expect(local).toContain("if (!data?.length) throw new Reject(LOCKED)")
    expect(local).not.toMatch(/stripe(Client)?\(|invoices\./)
  })
  it("contract upload stays inside client-docs/{client_id}/agreement/ and must be a PDF", () => {
    expect(fn("createContractUploadAction")).toContain("`${event.client_id}/agreement/${event.id}-signed-${Date.now()}.pdf`")
    const confirm = fn("confirmContractUploadAction")
    expect(confirm).toContain('if (!path.startsWith(`${folder}/`) || !new RegExp(`^${event.id}-signed-\\\\d{10,16}\\\\.pdf$`).test(name))')
    expect(confirm).toContain('object.metadata?.mimetype !== "application/pdf"')
    expect(confirm).toContain('contract_status: "signed"')
    expect(confirm).toContain("signed_at: signedAtForDay(signedOn)")
    expect(confirm).not.toContain("new Date().toISOString()")
    const setDate = fn("setContractSignedDateAction")
    expect(setDate).toContain('.eq("contract_status", "signed")')
    expect(setDate).toContain("parseSignedOn(fd.get(\"signed_on\"), todayInPortalTz())")
    expect(setDate).toContain("writeAudit(")
  })
  it("edit / delete / mark paid are guarded in the database and reject locked rows", () => {
    expect(actions).toMatch(/q\.eq\("id", id\)\.eq\("status", EDITABLE_STATUS\)\.is\("stripe_invoice_id", null\)/)
    for (const name of ["updateInstallmentAction", "deleteInstallmentAction", "markInstallmentPaidAction"]) {
      const body = fn(name)
      expect(body, name).toContain("editable(db.from(\"payment_installments\")")
      expect(body, name).toContain("if (!data?.length) throw new Reject(LOCKED)")
    }
  })
  it("mark paid: scheduled rows make no Stripe call; invoiced rows close the Stripe invoice out of band first", () => {
    const body = fn("markInstallmentPaidAction")
    expect(body.replace(/markInvoicedPaidOutOfBand/g, "")).not.toMatch(/stripe(?!_invoice_id)/i)
    expect(body).toContain('if (before.status === "invoiced" && before.stripe_invoice_id) return markInvoicedPaidOutOfBand(')
    expect(body).toContain('"payment.received", `Payment received: ${before.label}`')
    expect(body).toContain("parseManualMethod")
    const oob = fn("markInvoicedPaidOutOfBand")
    const at = (s: string) => { const i = oob.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i }
    // live/test guard → retrieve → refuse if already paid → pay out of band → guarded row update (invoiced, then paid-by-stripe)
    expect(at("stripeMode()")).toBeLessThan(at("invoices.retrieve(invoiceId)"))
    expect(at('current.status === "paid"')).toBeLessThan(at("paid_out_of_band: true"))
    expect(at("paid_out_of_band: true")).toBeLessThan(at('.eq("status", "invoiced")'))
    expect(at('.eq("status", "invoiced")')).toBeLessThan(at('.eq("method", "stripe")'))
    expect(oob).toContain('.eq("stripe_invoice_id", invoiceId)')
  })
  it("Stripe stays server-side: no client file imports it, no NEXT_PUBLIC_ Stripe key, live keys only in Production", () => {
    const files = (dir: string): string[] => fs.readdirSync(path.join(rootDir, dir), { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? files(`${dir}/${d.name}`) : /\.(ts|tsx)$/.test(d.name) ? [`${dir}/${d.name}`] : [])
    const all = [...files("app"), ...files("components"), ...files("lib")]
    for (const f of all) {
      const src = read(f)
      if (/^["']use client["']/.test(src)) expect(src, f).not.toMatch(/from ["'](stripe|@\/lib\/portal\/stripe)["']/)
      expect(src, f).not.toMatch(/NEXT_PUBLIC_STRIPE_SECRET|NEXT_PUBLIC_STRIPE_WEBHOOK/)
    }
    for (const f of all.filter((f) => f.startsWith("app/client/"))) expect(read(f), f).not.toContain("lib/portal/stripe")
    const stripe = read("lib/portal/stripe.ts")
    expect(stripe).toContain('process.env.VERCEL_ENV === "production" ? "live" : null')
    expect(stripe).toContain('if (typeof window !== "undefined") throw new Error("portal Stripe client is server-only")')
  })
  it("the legacy per-client payments table is no longer written by the admin", () => {
    expect(actions).not.toMatch(/from\("payments"\)/)
  })
})
