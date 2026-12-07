import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  cents, dayLabel, isOpen, nextStep, pacificDay, progressStrip, sortClientInstallments, timelineDays, zelleOption,
} from "@/lib/portal/client-payments"
import { parseSignedOn, parseZelleRecipient, signedAtForDay } from "@/lib/portal/admin/input"
import type { ClientInstallmentRow, ContractStatus } from "@/lib/portal/types"

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), "utf8")

const TODAY = "2026-12-05"
const row = (o: Partial<ClientInstallmentRow>): ClientInstallmentRow => ({
  id: "i", event_id: "e", label: "Deposit", amount_cents: 100_000, due_date: null, display_status: "scheduled",
  pay_url: null, receipt_url: null, paid_at: null, amount_paid_cents: null, updated_at: "", ...o,
})
const ev = (contract_status: ContractStatus = "signed", date: string | null = "2027-02-06") => ({ contract_status, date })
const sum = (total: number, balance: number) => ({ total_contracted_cents: total, balance_cents: balance })
const states = (s: ReturnType<typeof progressStrip>) => s.map((x) => x.state).join(",")

describe("client payments: dates + sort", () => {
  it("short day labels, year only when far away", () => {
    expect(dayLabel("2027-01-15", TODAY)).toBe("Jan 15")
    expect(dayLabel("2028-03-01", TODAY)).toBe("Mar 1, 2028")
    expect(dayLabel("2025-11-01", TODAY)).toBe("Nov 1, 2025")
    expect(pacificDay("2026-11-25T03:00:00Z")).toBe("2026-11-24") // evening in LA
  })
  it("earliest due first, undated paid by paid day, undated open last, id breaks ties", () => {
    const list = [
      row({ id: "open-undated" }), row({ id: "b", due_date: "2027-01-15" }), row({ id: "a", due_date: "2027-01-15" }),
      row({ id: "paid", display_status: "paid", paid_at: "2026-11-24T20:00:00Z" }),
    ]
    expect(sortClientInstallments(list).map((r) => r.id)).toEqual(["paid", "a", "b", "open-undated"])
    expect(isOpen(row({ display_status: "overdue" }))).toBe(true)
    expect(isOpen(row({ display_status: "refunded" }))).toBe(false)
  })
  it("cents", () => {
    expect(cents(634_000)).toBe("$6,340")
    expect(cents(5_050)).toBe("$50.50")
  })
})

describe("progress strip (Signed · Deposit · Payments · Event)", () => {
  const paidDeposit = row({ id: "d", due_date: "2026-11-01", display_status: "paid", paid_at: "2026-11-01T20:00:00Z", amount_paid_cents: 100_000 })
  const open = row({ id: "f", label: "Final", due_date: "2027-01-15", display_status: "invoiced", pay_url: "https://invoice.stripe.com/i/x" })
  it("nothing done: first segment is current, the rest future", () => {
    expect(states(progressStrip(ev("sent"), [open], sum(200_000, 200_000), TODAY))).toBe("current,future,future,future")
    expect(progressStrip(ev(), [], null, TODAY).map((s) => s.label)).toEqual(["Signed", "Deposit", "Payments", "Event"])
  })
  it("signed + deposit paid → Payments current", () => {
    expect(states(progressStrip(ev(), [paidDeposit, open], sum(200_000, 100_000), TODAY))).toBe("done,done,current,future")
  })
  it("deposit = the earliest-due installment, not just any paid one", () => {
    const laterPaid = row({ id: "x", due_date: "2027-03-01", display_status: "paid", amount_paid_cents: 1 })
    expect(progressStrip(ev(), [open, laterPaid], sum(1, 1), TODAY)[1].state).toBe("current")
  })
  it("paid in full needs a contract total; event done once the date has passed", () => {
    expect(states(progressStrip(ev("signed", "2026-12-01"), [paidDeposit], sum(100_000, 0), TODAY))).toBe("done,done,done,done")
    expect(progressStrip(ev(), [], sum(0, 0), TODAY)[2].state).toBe("future")
    expect(progressStrip(ev("signed", null), [paidDeposit], sum(100_000, 0), TODAY)[3].state).toBe("current")
  })
  it("a later segment already done stays done after the current one", () => {
    expect(states(progressStrip(ev("draft"), [paidDeposit], sum(100_000, 0), TODAY))).toBe("current,done,done,future")
  })
})

describe("next step", () => {
  it("an unsigned contract comes first", () => {
    const pay = row({ display_status: "invoiced", pay_url: "https://invoice.stripe.com/i/x", due_date: "2027-01-15" })
    expect(nextStep(ev("draft"), [pay], TODAY)).toEqual({ kind: "contract", text: "Your contract is being prepared" })
    // No e-sign: a sent contract is plain text, no sign call to action or link.
    expect(nextStep(ev("sent"), [pay], TODAY)).toEqual({ kind: "contract", text: "Contract awaiting signature — your producer will send it" })
  })
  it("invoiced → its own label + due date and a Pay link to the Stripe invoice", () => {
    const s = nextStep(ev(), [row({ label: "Installment 2", display_status: "invoiced", pay_url: "https://invoice.stripe.com/i/x", due_date: "2027-01-15" })], TODAY)
    expect(s).toEqual({ kind: "payment", text: "Installment 2 due Jan 15", href: "https://invoice.stripe.com/i/x", linkLabel: "Pay", late: false })
  })
  it("overdue says 'was due' and is flagged; undated invoice is ready to pay", () => {
    expect(nextStep(ev(), [row({ display_status: "overdue", pay_url: "https://invoice.stripe.com/i/x", due_date: "2026-11-28" })], TODAY))
      .toMatchObject({ text: "Deposit was due Nov 28", late: true })
    expect(nextStep(ev(), [row({ display_status: "invoiced", pay_url: "https://invoice.stripe.com/i/x" })], TODAY).text).toBe("Deposit is ready to pay")
  })
  it("not invoiced yet → 'invoice coming before …', no Pay link; unsafe pay_url never linked", () => {
    expect(nextStep(ev(), [row({ label: "Final payment", due_date: "2027-02-01" })], TODAY)).toEqual({ kind: "payment", text: "Final payment: invoice coming before Feb 1" })
    expect(nextStep(ev(), [row({})], TODAY)).toEqual({ kind: "payment", text: "Deposit: invoice coming soon" })
    expect(nextStep(ev(), [row({ display_status: "invoiced", pay_url: "javascript:alert(1)", due_date: "2027-02-01" })], TODAY).href).toBeUndefined()
  })
  it("nothing open → paid in full (see you on the date), or the schedule is on its way", () => {
    const paid = row({ display_status: "paid", amount_paid_cents: 100_000 })
    expect(nextStep(ev("signed", "2027-02-06"), [paid], TODAY)).toEqual({ kind: "payment", text: "Paid in full — see you Feb 6" })
    expect(nextStep(ev("signed", "2026-11-01"), [paid], TODAY).text).toBe("Paid in full — thank you")
    expect(nextStep(ev("signed", null), [paid], TODAY).text).toBe("Paid in full — thank you")
    expect(nextStep(ev(), [], TODAY).text).toBe("Your payment schedule is on its way")
  })
})

describe("Or pay by Zelle (2026-12-06)", () => {
  const z = { zelle: "events@lupfr.com", zelle_name: "LUPFR Entertainment", note: "Bank limits apply.", zelle_max_cents: null }
  const row = (display_status: ClientInstallmentRow["display_status"], amount_cents = 150000) => ({ display_status, amount_cents, label: "Deposit" })
  it("unpaid rows (scheduled / invoiced / overdue) get recipient, name, memo = event — label, note", () => {
    for (const s of ["scheduled", "invoiced", "overdue"] as const) {
      expect(zelleOption(row(s), z, "Spring Formal")).toEqual({ recipient: "events@lupfr.com", name: "LUPFR Entertainment", memo: "Spring Formal — Deposit", note: "Bank limits apply." })
    }
  })
  it("never on paid / refunded rows, or when no recipient is set", () => {
    expect(zelleOption(row("paid"), z, "E")).toBeNull()
    expect(zelleOption(row("refunded"), z, "E")).toBeNull()
    expect(zelleOption(row("invoiced"), { ...z, zelle: "  " }, "E")).toBeNull()
    expect(zelleOption(row("invoiced"), null, "E")).toBeNull()
  })
  it("Hide Zelle above $X: amounts above the limit show only Pay now; at the limit Zelle stays", () => {
    const capped = { ...z, zelle_max_cents: 150000 }
    expect(zelleOption(row("invoiced", 150000), capped, "E")).not.toBeNull()
    expect(zelleOption(row("invoiced", 150001), capped, "E")).toBeNull()
  })
  it("blank name / note are omitted", () => {
    expect(zelleOption(row("invoiced"), { ...z, zelle_name: "", note: null }, "E")).toMatchObject({ name: null, note: null })
  })
  it("admin recipient: email or 10-digit US phone, formatted; blank = off", () => {
    expect(parseZelleRecipient("Events@LUPFR.com ")).toBe("events@lupfr.com")
    expect(parseZelleRecipient("+1 (626) 555-0100")).toBe("(626) 555-0100")
    expect(parseZelleRecipient("626.555.0100")).toBe("(626) 555-0100")
    expect(parseZelleRecipient("")).toBeNull()
    expect(parseZelleRecipient(null)).toBeNull()
    expect(parseZelleRecipient("555-0100")).toBeUndefined()
    expect(parseZelleRecipient("not an email@")).toBeUndefined()
    expect(parseZelleRecipient(42)).toBeUndefined()
  })
})

describe("client view wiring", () => {
  it("/client reads only the client views — never payments, installments or activity base tables", () => {
    const data = read("lib/portal/data.ts")
    for (const view of ["client_installments", "client_payment_summary", "client_activity"]) expect(data).toContain(`from("${view}")`)
    expect(data).not.toMatch(/from\("(payments|payment_installments|activity_log|events|event_payment_summary)"\)/)
    expect(data).not.toMatch(/stripe_invoice_id|livemode|signed_contract_path|method/)
    for (const f of ["app/client/(authed)/page.tsx", "app/client/(authed)/payments/page.tsx", "app/client/(authed)/events/page.tsx"]) {
      expect(read(f), f).not.toMatch(/loadPayments|instructions|Venmo|pay_to|mail_to/i)
    }
  })

  it("Zelle (2026-12-06): /client reads only four payment_settings columns; no Venmo/check/bank anywhere in the client view", () => {
    const data = read("lib/portal/data.ts")
    expect(data).toContain('from("payment_settings").select("zelle, zelle_name, note, zelle_max_cents")')
    expect(data).not.toMatch(/venmo|pay_to|mail_to|memo|routing|account_number/i)
    const ui = read("components/portal/event-money.tsx")
    expect(ui).not.toMatch(/venmo|routing|account_number|mail_to|pay_to/i)
    expect(read("app/client/(authed)/page.tsx")).not.toMatch(/zelle/i) // the Overview "Next payment" box stays Stripe-only
  })

  it("no prices in /client: loader strips price_label; no price copy or minimums on the overview", () => {
    expect(read("lib/portal/data.ts")).toContain("tiers: s.tiers.map(({ tier, description }) => ({ tier, description }))")
    expect(read("components/portal/services-picker.tsx")).not.toContain("price_label")
    const overview = read("app/client/(authed)/page.tsx")
    expect(overview).not.toMatch(/\$5,000|\$1,500|Prices are indicative|showPrices|loadShowPrices/)
    expect(overview).toContain("Your to-do")
  })

  it("contract download proves membership with the caller's own session before touching the service role", () => {
    const src = read("app/api/portal/contract/[eventId]/route.ts")
    const session = src.indexOf('.from("client_events").select("id, has_signed_contract")')
    const guard = src.indexOf("if (ownError || !own?.has_signed_contract) return notFound()")
    const service = src.indexOf("getPortalAdminClient()")
    expect(src).toContain("createPortalServerClient()")
    expect(src).toContain("session.auth.getUser()")
    expect(session).toBeGreaterThan(-1)
    expect(guard).toBeGreaterThan(session)
    expect(service).toBeGreaterThan(guard)
    // The service role reads only that one event's path (the id from the RLS-checked row) and signs it briefly.
    expect(src).toContain('db.from("events").select("signed_contract_path").eq("id", own.id)')
    expect(src).toMatch(/SIGNED_URL_SECONDS = 60\b/)
    expect(src).toContain('"Cache-Control": "no-store"')
    expect(src).not.toMatch(/\.(insert|update|delete|upsert)\(/)
  })
})

describe('contract "Signed on" date (owner, 2026-12-06)', () => {
  it("accepts a real day from 2020 up to today; refuses future, blank and invalid", () => {
    expect(parseSignedOn("2026-11-18", TODAY)).toBe("2026-11-18")
    expect(parseSignedOn(" 2026-12-05 ", TODAY)).toBe("2026-12-05")
    for (const bad of ["2026-12-06", "", null, undefined, "2026-02-30", "11/18/2026", "2019-12-31"]) expect(parseSignedOn(bad, TODAY), String(bad)).toBeUndefined()
  })
  it("stored as Pacific noon, so its Pacific day is the chosen day in PST and PDT", () => {
    for (const day of ["2026-11-18", "2026-07-04", "2026-03-08", "2026-11-01", "2026-12-31"]) expect(pacificDay(signedAtForDay(day)), day).toBe(day)
  })
  it("the done Signed segment carries the signed day; nothing else does", () => {
    const strip = progressStrip({ ...ev(), signed_at: signedAtForDay("2026-11-18") }, [], null, TODAY)
    expect(strip[0]).toMatchObject({ key: "signed", state: "done", date: "Nov 18" })
    expect(strip.slice(1).every((s) => s.date === undefined)).toBe(true)
    expect(progressStrip({ ...ev("sent"), signed_at: null }, [], null, TODAY)[0].date).toBeUndefined()
    const signedDay = timelineDays([
      { id: "i", type: "invoice.sent", created_at: "2026-12-01T18:00:00Z" },
      { id: "c", type: "contract.signed", created_at: "2026-12-04T18:00:00Z" },
      { id: "p", type: "payment.received", created_at: "2026-11-20T18:00:00Z" },
    ], signedAtForDay("2026-11-18"))
    expect(signedDay.map((a) => `${a.id}:${a.day}`).join()).toBe("i:2026-12-01,p:2026-11-20,c:2026-11-18")
    expect(timelineDays([{ type: "contract.signed", created_at: "2026-12-04T18:00:00Z" }], null)[0].day).toBe("2026-12-04")
    const undated = progressStrip(ev(), [], null, TODAY)[0]
    expect(undated.state).toBe("done")
    expect(undated.date).toBeUndefined()
  })
})
