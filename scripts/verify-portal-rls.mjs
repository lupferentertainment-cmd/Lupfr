#!/usr/bin/env bun
/**
 * Client portal RLS leak test — run against the portal Supabase project (fdkmdaroowygygbsxues).
 *
 *   bun scripts/verify-portal-rls.mjs
 *
 * Creates two throwaway clients (A, B) with fixtures covering every client-visible and
 * admin-only table, two throwaway auth users (one member of each), signs each in with the
 * ANON key (exactly what a browser has) and asserts that:
 *   - each user sees only their own client's rows; the other client's and seeded leads are invisible
 *   - admin-only tables (event_private, update_queue, audit_log) and base `todos` are unreachable
 *   - internal documents and internal to-do titles never appear
 *   - hidden prices are stripped server-side
 *   - direct writes are denied; RPCs reject other clients' ids
 *   - Storage bucket client-docs is not readable/writable by clients
 *   - signed-out anon sees nothing
 *   - Stripe payments (0005): installments / activity / payment summary only via client views, own event
 *     only; void rows, admin-only activity, Stripe ids, method, livemode, contract path and
 *     stripe_customer_id never reach a client; overdue + balance are derived correctly
 * Everything created is deleted at the end (also on failure).
 *
 * Env (from .env.local): PORTAL_SUPABASE_URL, NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY,
 * PORTAL_SUPABASE_SERVICE_ROLE_KEY.
 */
import { createClient } from "@supabase/supabase-js"
import { randomBytes, randomUUID } from "node:crypto"

const PORTAL_PROJECT_REF = "fdkmdaroowygygbsxues"
const url = process.env.PORTAL_SUPABASE_URL?.trim()
const anonKey = process.env.NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY?.trim()
const serviceKey = process.env.PORTAL_SUPABASE_SERVICE_ROLE_KEY?.trim()

if (!url || !anonKey || !serviceKey) {
  console.error("verify-portal-rls: PORTAL_SUPABASE_URL / NEXT_PUBLIC_PORTAL_SUPABASE_ANON_KEY / PORTAL_SUPABASE_SERVICE_ROLE_KEY required.")
  process.exit(1)
}
if (!url.includes(PORTAL_PROJECT_REF)) {
  console.error(`verify-portal-rls: refusing to run against a project other than ${PORTAL_PROJECT_REF}.`)
  process.exit(1)
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } }
const admin = createClient(url, serviceKey, noSession)
const tag = `rls-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`
const SECRET = `INTERNAL-ONLY-${tag}` // marker for every value a client must never see

let passed = 0
const failures = []
function check(name, ok, detail = "") {
  if (ok) passed += 1
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`)
}
const must = (res, what) => {
  if (res.error) throw new Error(`${what}: ${res.error.message}`)
  return res.data
}
const leaks = (value) => JSON.stringify(value ?? null).includes(SECRET)

const created = { users: [], clients: [], storage: [], stripeEvents: [] }
const SAFE_ACTIVITY = ["contract.sent", "contract.signed", "invoice.sent", "payment.received", "payment.refunded", "event.update"]

async function makeFixture(label) {
  const [client] = must(await admin.from("clients").insert({ name: `${tag} ${label}`, type: "RLS test" }).select(), "insert client")
  created.clients.push(client.id)
  const [event] = must(
    await admin.from("events").insert({ client_id: client.id, name: `${label} event`, sales_stage: "signed" }).select(),
    "insert event"
  )
  must(await admin.from("event_private").insert({ event_id: event.id, value: 12345, status: `${SECRET} status`, contact: `${SECRET} contact` }), "insert event_private")
  const todos = must(
    await admin
      .from("todos")
      .insert([
        { client_id: client.id, title: `${label} client todo`, owner: "client" },
        { client_id: client.id, title: `${SECRET} labeled lupfr todo`, client_label: `${label} public label`, owner: "lupfr" },
        { client_id: client.id, title: `${SECRET} unlabeled lupfr todo`, owner: "lupfr" },
      ])
      .select(),
    "insert todos"
  )
  must(await admin.from("payments").insert({ client_id: client.id, label: `${label} deposit`, amount: 100 }), "insert payment")
  must(await admin.from("messages").insert({ client_id: client.id, author_role: "lupfr", text: `${label} hello` }), "insert message")
  must(
    await admin.from("documents").insert([
      { client_id: client.id, category: "shared", name: `${label} shared doc` },
      { client_id: client.id, category: "agreement", name: `${label} agreement`, status: "draft" },
      { client_id: client.id, category: "internal", name: `${SECRET} venue contract`, link: `https://example.com/${SECRET}` },
    ]),
    "insert documents"
  )
  must(await admin.from("update_queue").insert({ client_id: client.id, source: "gmail", summary: `${SECRET} queue` }), "insert update_queue")
  must(await admin.from("audit_log").insert({ actor: "admin:test", action: "fixture", table_name: "clients", row_id: client.id, after: { secret: SECRET } }), "insert audit_log")
  must(await admin.from("service_requests").insert({ event_id: event.id, service_id: "production", tier: "starter" }), "insert service_request")
  // Stripe payments (0005). Amounts chosen so the derived summary is unambiguous.
  must(await admin.from("clients").update({ stripe_customer_id: `cus_${SECRET}_${label}` }).eq("id", client.id), "set stripe customer")
  must(
    await admin.from("events").update({
      contract_status: "signed", signed_at: new Date().toISOString(), signed_contract_path: `${client.id}/agreement/${SECRET}.pdf`,
    }).eq("id", event.id),
    "sign contract"
  )
  must(
    await admin.from("payment_installments").insert([
      { event_id: event.id, label: `${label} overdue`, amount_cents: 10000, due_date: "2020-01-01", status: "scheduled", method: "stripe" },
      {
        event_id: event.id, label: `${label} invoiced`, amount_cents: 20000, due_date: "2099-01-01", status: "invoiced", method: "stripe",
        stripe_invoice_id: `in_${SECRET}_${label}`, livemode: false, hosted_invoice_url: `https://invoice.stripe.com/i/${label}`,
      },
      {
        event_id: event.id, label: `${label} paid`, amount_cents: 30000, due_date: "2021-01-01", status: "paid", method: "zelle",
        amount_paid_cents: 30000, paid_at: new Date().toISOString(), invoice_pdf_url: `https://pay.stripe.com/receipt/${label}`,
      },
      { event_id: event.id, label: `${SECRET} void`, amount_cents: 40000, due_date: "2020-01-01", status: "void", method: "stripe" },
    ]),
    "insert installments"
  )
  must(
    await admin.from("activity_log").insert([
      { event_id: event.id, actor: "system", type: "payment.received", message: `Payment received: ${label} paid` },
      { event_id: event.id, actor: "admin", type: "contract.signed", message: `${label} contract signed` },
      { event_id: event.id, actor: "system", type: "payment.failed", message: `${SECRET} card declined` },
      { event_id: event.id, actor: "admin", type: "admin.note", message: `${SECRET} margin note` },
    ]),
    "insert activity"
  )
  const evtId = `evt_${tag}_${label}`
  must(await admin.from("stripe_events").insert({ id: evtId, type: "invoice.paid", livemode: false }), "insert stripe_event")
  created.stripeEvents.push(evtId)
  const storagePath = `${client.id}/shared/${tag}.txt`
  must(await admin.storage.from("client-docs").upload(storagePath, new Blob([SECRET], { type: "text/plain" })), "upload storage")
  created.storage.push(storagePath)
  return {
    client,
    event,
    clientTodo: todos.find((t) => t.owner === "client"),
    lupfrTodo: todos.find((t) => t.owner === "lupfr" && t.client_label),
    storagePath,
  }
}

async function makeUser(clientId, label) {
  const email = `${tag}-${label}@example.com`
  const password = randomBytes(24).toString("base64url")
  const { user } = must(await admin.auth.admin.createUser({ email, password, email_confirm: true }), "create user")
  created.users.push(user.id)
  must(await admin.from("client_members").insert({ client_id: clientId, user_id: user.id }), "insert membership")
  const sb = createClient(url, anonKey, noSession)
  must(await sb.auth.signInWithPassword({ email, password }), "sign in")
  return { sb, userId: user.id }
}

/** Rows visible to `sb`; errors (permission denied) count as zero rows. */
async function rows(sb, table, select = "*") {
  const res = await sb.from(table).select(select)
  return res.error ? [] : res.data ?? []
}

async function assertClientView(name, sb, me, other, userId) {
  const own = me.client.id
  const theirs = other.client.id

  const clients = await rows(sb, "clients", "id, name")
  check(`${name}: clients = only own`, clients.length === 1 && clients[0].id === own, JSON.stringify(clients.map((c) => c.name)))
  const clientType = await sb.from("clients").select("type")
  check(`${name}: clients.type (internal) not readable`, Boolean(clientType.error), "column readable")

  // Events only through client_events: no sales stage, no legacy addons, client-facing phase.
  const baseEvents = await sb.from("events").select("id").limit(1)
  check(`${name}: base events table unreachable`, Boolean(baseEvents.error) || baseEvents.data.length === 0)
  const stage = await sb.from("events").select("sales_stage").limit(1)
  check(`${name}: events.sales_stage unreachable`, Boolean(stage.error) || stage.data.length === 0)
  const cev = await rows(sb, "client_events")
  check(`${name}: client_events = own event`, cev.length === 1 && cev[0].id === me.event.id && cev[0].client_id === own, `${cev.length}`)
  check(`${name}: client_events has no sales_stage/addons`, cev.every((e) => !("sales_stage" in e) && !("addons" in e)))
  const threadReads = await sb.from("admin_thread_reads").select("client_id").limit(1)
  check(`${name}: admin_thread_reads (admin inbox state) unreachable`, Boolean(threadReads.error) || threadReads.data.length === 0)
  check(`${name}: client_events phase is client-facing`, cev.every((e) => ["Planning", "Confirmed", "Event week", "Wrapped"].includes(e.phase)), cev.map((e) => e.phase).join(","))
  check(`${name}: signed event shows as Confirmed`, cev[0]?.phase === "Confirmed", cev[0]?.phase)
  check(`${name}: client_events no secret`, !leaks(cev))

  for (const table of ["payments", "messages", "documents"]) {
    const r = await rows(sb, table)
    check(`${name}: ${table} non-empty`, r.length > 0)
    check(`${name}: ${table} only own client`, r.every((x) => x.client_id === own), `${r.length} rows`)
    check(`${name}: ${table} no secret`, !leaks(r))
  }

  const docs = await rows(sb, "documents")
  check(`${name}: no internal documents`, docs.every((d) => d.category !== "internal"))
  check(`${name}: sees shared + agreement`, docs.length === 2, `${docs.length}`)

  const members = await rows(sb, "client_members")
  check(`${name}: client_members only self`, members.length === 1 && members[0].user_id === userId)
  const profiles = await rows(sb, "profiles")
  check(`${name}: profiles only self`, profiles.length === 1 && profiles[0].id === userId && profiles[0].role === "client")

  for (const table of ["event_private", "update_queue", "audit_log", "todos", "services"]) {
    const res = await sb.from(table).select("*").limit(5)
    check(`${name}: ${table} unreachable`, Boolean(res.error) || (res.data ?? []).length === 0, res.error ? "" : `${res.data.length} rows`)
  }

  const todos = await rows(sb, "client_todos")
  check(`${name}: client_todos only own`, todos.every((t) => t.client_id === own))
  check(`${name}: client_todos has client + labeled`, todos.length === 2, `${todos.length}`)
  check(`${name}: client_todos no internal titles`, !leaks(todos))
  check(`${name}: client_todos has no task type (admin-only, 0011)`, todos.every((t) => !("kind" in t)))

  const sr = await rows(sb, "service_requests")
  check(`${name}: service_requests only own event`, sr.length === 1 && sr[0].event_id === me.event.id)

  const pay = await rows(sb, "payment_settings")
  check(`${name}: payment_settings readable`, pay.length === 1)
  const ps = await rows(sb, "portal_settings")
  check(`${name}: portal_settings readable`, ps.length === 1)

  // Stripe payments (0005)
  for (const table of ["payment_installments", "activity_log", "stripe_events", "event_payment_summary"]) {
    const res = await sb.from(table).select("*").limit(5)
    check(`${name}: ${table} unreachable`, Boolean(res.error) || (res.data ?? []).length === 0, res.error ? "" : `${res.data.length} rows`)
  }
  const custId = await sb.from("clients").select("stripe_customer_id")
  check(`${name}: clients.stripe_customer_id not readable`, Boolean(custId.error), "column readable")
  const inst = await rows(sb, "client_installments")
  check(`${name}: client_installments own event only`, inst.length === 3 && inst.every((i) => i.event_id === me.event.id), `${inst.length}`)
  check(`${name}: client_installments hides void + secrets`, !leaks(inst))
  check(
    `${name}: client_installments has no stripe id/method/livemode`,
    inst.every((i) => !("stripe_invoice_id" in i) && !("method" in i) && !("livemode" in i) && !("hosted_invoice_url" in i))
  )
  const byLabel = Object.fromEntries(inst.map((i) => [i.label.split(" ")[1], i]))
  check(`${name}: past-due scheduled → overdue`, byLabel.overdue?.display_status === "overdue", byLabel.overdue?.display_status)
  check(`${name}: invoiced shows Pay now URL`, byLabel.invoiced?.display_status === "invoiced" && byLabel.invoiced?.pay_url?.startsWith("https://invoice.stripe.com/"))
  check(`${name}: paid shows receipt, no Pay now`, byLabel.paid?.display_status === "paid" && byLabel.paid?.receipt_url && !byLabel.paid?.pay_url)
  check(`${name}: unpaid rows have no receipt`, !byLabel.overdue?.receipt_url && !byLabel.invoiced?.receipt_url)
  const act = await rows(sb, "client_activity")
  check(`${name}: client_activity own + client-safe only`, act.length === 2 && act.every((a) => a.event_id === me.event.id && SAFE_ACTIVITY.includes(a.type)), act.map((a) => a.type).join(","))
  check(`${name}: client_activity no admin-only text`, !leaks(act))
  const sum = await rows(sb, "client_payment_summary")
  const s0 = sum[0] ?? {}
  check(`${name}: client_payment_summary one own row`, sum.length === 1 && s0.event_id === me.event.id)
  check(
    `${name}: summary derived (contracted/paid/balance/next/overdue)`,
    Number(s0.total_contracted_cents) === 60000 && Number(s0.total_paid_cents) === 30000 && Number(s0.balance_cents) === 30000 &&
      s0.next_due_date === "2020-01-01" && Number(s0.next_due_amount_cents) === 10000 && s0.has_overdue === true && s0.installment_count === 3,
    JSON.stringify(s0)
  )
  check(`${name}: summary has no client_id/secret`, !("client_id" in s0) && !leaks(sum))
  check(`${name}: client_events contract signed, path hidden`, cev[0]?.contract_status === "signed" && cev[0]?.has_signed_contract === true && !("signed_contract_path" in cev[0]))
  for (const view of ["client_installments", "client_activity", "client_payment_summary"]) {
    const r = await sb.from(view).select("event_id").eq("event_id", other.event.id)
    check(`${name}: ${view} filtered to other event empty`, !r.error && r.data.length === 0)
  }
  const payWrites = [
    sb.from("payment_installments").insert({ event_id: me.event.id, label: "spoof", amount_cents: 1 }),
    sb.from("payment_installments").update({ status: "paid" }).eq("event_id", me.event.id).select(),
    sb.from("client_installments").update({ label: "spoof" }).eq("event_id", me.event.id).select(),
    sb.from("activity_log").insert({ event_id: me.event.id, actor: "client", type: "event.update", message: "spoof" }),
    sb.from("stripe_events").insert({ id: `evt_spoof_${tag}`, type: "invoice.paid", livemode: false }),
    sb.from("clients").update({ stripe_customer_id: "cus_spoof" }).eq("id", own).select(),
  ]
  for (const [i, res] of (await Promise.all(payWrites)).entries()) {
    check(`${name}: payments write #${i} denied`, Boolean(res.error) || (res.data ?? []).length === 0)
  }
  const stillOpen = must(await admin.from("payment_installments").select("status").eq("event_id", me.event.id).eq("status", "paid"), "reread installments")
  check(`${name}: installment statuses unchanged`, stillOpen.length === 1)

  // Direct filters for the other client's ids return nothing.
  for (const [table, col] of [["client_events", "client_id"], ["payments", "client_id"], ["messages", "client_id"], ["documents", "client_id"], ["client_todos", "client_id"]]) {
    const r = await sb.from(table).select(col).eq(col, theirs)
    check(`${name}: ${table} filtered to other client empty`, !r.error && r.data.length === 0)
  }
  const otherClient = await sb.from("clients").select("id").eq("id", theirs)
  check(`${name}: clients filtered to other client empty`, !otherClient.error && otherClient.data.length === 0)
  const seeded = await sb.from("clients").select("id").neq("id", own)
  check(`${name}: seeded lead clients invisible`, !seeded.error && seeded.data.length === 0)

  // Direct writes are denied.
  const writes = [
    sb.from("messages").insert({ client_id: own, author_role: "lupfr", text: "spoof" }),
    sb.from("clients").update({ name: "pwned" }).eq("id", own).select(),
    sb.from("events").update({ sales_stage: "lead" }).eq("client_id", own).select(),
    sb.from("admin_thread_reads").upsert({ client_id: own, last_read_at: new Date().toISOString() }).select(),
    sb.from("event_private").update({ archived_at: new Date().toISOString() }).eq("event_id", me.event.id).select(),
    sb.from("payments").update({ paid: true }).eq("client_id", own).select(),
    sb.from("profiles").update({ role: "admin" }).eq("id", userId).select(),
    sb.from("client_members").insert({ client_id: theirs, user_id: userId }),
    sb.from("documents").delete().eq("client_id", own).select(),
    sb.from("todos").update({ done: true }).eq("client_id", own).select(),
  ]
  for (const [i, res] of (await Promise.all(writes)).entries()) {
    check(`${name}: direct write #${i} denied`, Boolean(res.error) || (res.data ?? []).length === 0)
  }
  const prof = must(await admin.from("profiles").select("role").eq("id", userId).single(), "reread profile")
  check(`${name}: role still client`, prof.role === "client")

  // RPCs: own allowed, others rejected.
  check(`${name}: toggle own client todo ok`, !(await sb.rpc("portal_toggle_todo", { p_todo_id: me.clientTodo.id })).error)
  check(`${name}: toggle lupfr todo rejected`, Boolean((await sb.rpc("portal_toggle_todo", { p_todo_id: me.lupfrTodo.id })).error))
  check(`${name}: toggle other client's todo rejected`, Boolean((await sb.rpc("portal_toggle_todo", { p_todo_id: other.clientTodo.id })).error))
  check(`${name}: post own message ok`, !(await sb.rpc("portal_post_message", { p_client_id: own, p_text: "hi from rls test" })).error)
  check(`${name}: post to other client rejected`, Boolean((await sb.rpc("portal_post_message", { p_client_id: theirs, p_text: "x" })).error))
  check(`${name}: empty message rejected`, Boolean((await sb.rpc("portal_post_message", { p_client_id: own, p_text: "   " })).error))
  const req = await sb.rpc("portal_request_service", { p_event_id: me.event.id, p_service_id: "media", p_tier: "elevated" })
  check(`${name}: request service on own event ok`, !req.error, req.error?.message)
  check(`${name}: request service on other event rejected`, Boolean((await sb.rpc("portal_request_service", { p_event_id: other.event.id, p_service_id: "media", p_tier: "starter" })).error))
  check(`${name}: bad tier rejected`, Boolean((await sb.rpc("portal_request_service", { p_event_id: me.event.id, p_service_id: "media", p_tier: "gold" })).error))
  if (!req.error) check(`${name}: remove own request ok`, !(await sb.rpc("portal_remove_service_request", { p_request_id: req.data })).error)
  const otherReq = must(await admin.from("service_requests").select("id").eq("event_id", other.event.id).limit(1), "other req")
  check(`${name}: remove other's request rejected`, Boolean((await sb.rpc("portal_remove_service_request", { p_request_id: otherReq[0].id })).error))

  // Storage: no client access to the private bucket.
  const list = await sb.storage.from("client-docs").list(own)
  check(`${name}: storage list denied/empty`, Boolean(list.error) || (list.data ?? []).length === 0)
  const dl = await sb.storage.from("client-docs").download(me.storagePath)
  check(`${name}: storage download denied`, Boolean(dl.error))
  const signed = await sb.storage.from("client-docs").createSignedUrl(me.storagePath, 60)
  check(`${name}: storage signed URL denied`, Boolean(signed.error))
  const up = await sb.storage.from("client-docs").upload(`${own}/shared/${randomUUID()}.txt`, new Blob(["x"], { type: "text/plain" }))
  check(`${name}: storage upload denied`, Boolean(up.error))
  if (!up.error && up.data?.path) created.storage.push(up.data.path)
}

// portal_settings is shared with Production clients: read only, never toggled here (owner, 2026-12-07). The view is
// checked in whichever state is live; /client never shows prices either way (loader strips price_label, unit guard).
async function assertPricesHidden(sb) {
  const live = must(await admin.from("portal_settings").select("show_prices").eq("id", true).single(), "read portal_settings").show_prices
  const list = await rows(sb, "client_services")
  check("services: visible to members", list.length > 0)
  if (live) check("services (live show_prices=on): prices present", list.every((s) => s.tiers.every((t) => typeof t.price_label === "string")))
  else check("services (live show_prices=off): prices stripped", list.every((s) => s.tiers.every((t) => !("price_label" in t) && t.description)))
}

async function assertAnonSeesNothing() {
  const anon = createClient(url, anonKey, noSession)
  const tables = [
    "profiles", "clients", "client_members", "events", "event_private", "todos", "payments", "payment_settings",
    "messages", "documents", "services", "service_requests", "portal_settings", "update_queue", "audit_log",
    "client_todos", "client_services", "client_events",
    "payment_installments", "stripe_events", "activity_log", "event_payment_summary",
    "client_installments", "client_activity", "client_payment_summary",
  ]
  for (const table of tables) {
    const res = await anon.from(table).select("*").limit(1)
    check(`anon: ${table} nothing`, Boolean(res.error) || (res.data ?? []).length === 0)
  }
  for (const [fn, args] of [
    ["portal_toggle_todo", { p_todo_id: randomUUID() }],
    ["portal_post_message", { p_client_id: randomUUID(), p_text: "x" }],
    ["portal_request_service", { p_event_id: randomUUID(), p_service_id: "media", p_tier: "starter" }],
  ]) {
    check(`anon: rpc ${fn} denied`, Boolean((await anon.rpc(fn, args)).error))
  }
}

async function cleanup() {
  for (const id of created.stripeEvents) await admin.from("stripe_events").delete().eq("id", id)
  if (created.storage.length) await admin.storage.from("client-docs").remove(created.storage)
  for (const id of created.clients) await admin.from("clients").delete().eq("id", id)
  for (const id of created.users) await admin.auth.admin.deleteUser(id)
}

try {
  const A = await makeFixture("A")
  const B = await makeFixture("B")
  const ua = await makeUser(A.client.id, "a")
  const ub = await makeUser(B.client.id, "b")
  await assertClientView("A", ua.sb, A, B, ua.userId)
  await assertClientView("B", ub.sb, B, A, ub.userId)
  await assertPricesHidden(ua.sb)
  await assertAnonSeesNothing()
  // RPC side effects landed (sanity: writes really happened, via admin).
  const toggled = must(await admin.from("todos").select("done").eq("id", A.clientTodo.id).single(), "reread todo")
  check("rpc: toggle persisted", toggled.done === true)
} catch (error) {
  failures.push(`fatal: ${error?.message ?? error}`)
} finally {
  await cleanup().catch((e) => failures.push(`cleanup: ${e?.message ?? e}`))
}

console.log(`verify-portal-rls: ${passed} passed, ${failures.length} failed`)
for (const f of failures) console.log(`  FAIL ${f}`)
process.exit(failures.length ? 1 : 0)
