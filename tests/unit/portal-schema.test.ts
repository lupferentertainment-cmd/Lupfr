import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  ACTIVITY_ACTORS, ADMIN_ONLY_ACTIVITY_TYPES, CLIENT_SAFE_ACTIVITY_TYPES, CONTRACT_STATUSES, INSTALLMENT_STATUSES,
  LEGACY_SALES_STAGES, PAYMENT_METHODS, PLANNING_STEPS, PORTAL_BRANDS, SALES_STAGES, SERVICE_TIERS, TODO_KINDS,
} from "@/lib/portal/types"

const root = path.resolve(__dirname, "../..")
const migrationsDir = path.join(root, "supabase/migrations")
const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()
/** Read a migration with `-- …` comments removed so assertions only see executable SQL. */
const readSql = (file: string) => readFileSync(path.join(migrationsDir, file), "utf8").replace(/--.*$/gm, "")
const allSql = migrations.map(readSql).join("\n")
const schemaSql = readSql("0001_portal_schema.sql")
const rlsSql = readSql("0002_portal_rls.sql")

const tables = [...schemaSql.matchAll(/create table public\.([a-z_]+)/g)].map((m) => m[1])

/** Table names inside the `foreach t in array array[...]` loop that enables RLS. */
function rlsLoopTables(): string[] {
  const block = rlsSql.match(/foreach t in array array\[([\s\S]*?)\] loop\s+execute format\('alter table public\.%I enable row level security'/)
  return block ? [...block[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]) : []
}

describe("portal migrations (static guards)", () => {
  it("are numbered sequentially", () => {
    expect(migrations.length).toBeGreaterThanOrEqual(3)
    migrations.forEach((file, i) => expect(file.startsWith(String(i + 1).padStart(4, "0") + "_")).toBe(true))
  })

  it("creates every spec table", () => {
    expect(tables.sort()).toEqual(
      [
        "audit_log", "client_members", "clients", "documents", "event_private", "events", "messages",
        "payment_settings", "payments", "portal_settings", "profiles", "service_requests", "services",
        "todos", "update_queue",
      ].sort()
    )
  })

  it("enables RLS and revokes default grants on every table", () => {
    expect(rlsLoopTables().sort()).toEqual([...tables].sort())
    expect(rlsSql).toContain("execute format('revoke all on table public.%I from anon, authenticated', t)")
  })

  it("never grants anything to anon", () => {
    expect(allSql).not.toMatch(/grant[^;]*\bto\s+[^;]*\banon\b/i)
  })

  it("never adds a client policy to admin-only tables or base todos/services", () => {
    for (const table of ["event_private", "update_queue", "audit_log", "todos", "services"]) {
      expect(allSql).not.toMatch(new RegExp(`create policy [a-z_]+ on public\\.${table}\\b`))
      expect(rlsSql).not.toMatch(new RegExp(`grant [^;]*public\\.${table}\\b[^;]*to authenticated`))
    }
  })

  it("has no write policies (client writes go through RPCs)", () => {
    expect(allSql).not.toMatch(/create policy[^;]*\bfor (insert|update|delete|all)\b/i)
    expect(allSql.match(/create policy[^;]*\bfor select to authenticated/g)?.length).toBe(allSql.match(/create policy/g)?.length)
  })

  it("hides internal documents from clients", () => {
    expect(rlsSql).toMatch(/create policy documents_select_member[\s\S]*?category <> 'internal'/)
  })

  it("client_todos never exposes the internal title of LUPFR to-dos", () => {
    expect(rlsSql).toContain("case when t.owner = 'client' then t.title else t.client_label end as title")
  })

  it("pins search_path on every SECURITY DEFINER function", () => {
    const defs = allSql.split(/create or replace function/).slice(1)
    for (const def of defs.filter((d) => /security definer/.test(d.split("as $$")[0]))) {
      expect(def.split("as $$")[0]).toContain("set search_path = ''")
    }
  })

  it("keeps the client-docs bucket private with no storage policies", () => {
    expect(allSql).toMatch(/'client-docs',\s*'client-docs',\s*false/)
    expect(allSql).not.toMatch(/on storage\.objects/i)
  })

  it("0004: clients reach events only via client_events (no sales stage, client-facing phase)", () => {
    const sql = readSql("0004_portal_client_events.sql")
    expect(sql).toContain("revoke all on table public.events from anon, authenticated")
    expect(sql).toContain("drop policy events_select_member on public.events")
    expect(sql).not.toMatch(/grant[^;]*public\.events\b[^;]*to authenticated/)
    const viewStart = sql.indexOf("create view public.client_events")
    const view = sql.slice(viewStart, sql.indexOf("from public.events e", viewStart))
    // Only the CASE may read sales_stage; it never becomes an output column.
    expect(view.replace(/case[\s\S]*?end as phase/, "")).not.toMatch(/sales_stage|addons/)
    for (const phase of ["'Planning'", "'Confirmed'", "'Event week'", "'Wrapped'"]) expect(view).toContain(phase)
    expect(sql).toContain("with (security_barrier = true)")
    expect(sql).toContain("where e.client_id in (select portal_private.my_client_ids())")
    // clients: names only (type is internal)
    expect(sql).toContain("revoke all on table public.clients from anon, authenticated")
    expect(sql).toContain("grant select (id, name) on public.clients to authenticated")
    // service_requests policy no longer reads events as the caller
    expect(sql).toContain("using (event_id in (select portal_private.my_event_ids()))")
  })

  describe("0005: Stripe payments + event status", () => {
    const sql = readSql("0005_stripe_payments.sql")
    const view = (name: string) => {
      const start = sql.indexOf(`view public.${name}`)
      return sql.slice(start, sql.indexOf(";", start))
    }

    it("is additive: never drops a table, view or the legacy payments data", () => {
      expect(sql).not.toMatch(/drop (table|view|schema)/i)
      expect(sql).not.toMatch(/(delete from|truncate|update)\s+public\.payments\b/i)
      expect(sql).not.toMatch(/alter table public\.payments\b/i)
    })

    it("drops every bank column from payment_settings and stores no bank data anywhere", () => {
      for (const col of ["bank_name", "account_name", "routing_ach", "routing_wire", "account_number", "swift"]) {
        expect(sql).toContain(`drop column ${col}`)
      }
      expect(sql).not.toMatch(/\b(routing|iban|swift|account_number|bank_)\w*\s+text/i)
      expect(sql).not.toMatch(/\b(cost|margin|vendor)\w*\s+(text|numeric|bigint|int)/i)
    })

    it("locks the new tables: RLS on, nothing granted to clients", () => {
      for (const t of ["payment_installments", "stripe_events", "activity_log"]) {
        expect(sql).toContain(`alter table public.${t} enable row level security`)
        expect(sql).not.toMatch(new RegExp(`grant [^;]*public\\.${t}\\b[^;]*to authenticated`))
        expect(sql).not.toMatch(new RegExp(`create policy [a-z_]+ on public\\.${t}\\b`))
      }
      expect(sql).not.toMatch(/grant [^;]*public\.event_payment_summary\b[^;]*to authenticated/)
      expect(sql).toMatch(/grant select on public\.client_installments, public\.client_activity, public\.client_payment_summary to authenticated/)
    })

    it("client views filter to the caller's events and never expose Stripe ids, method, livemode or paths", () => {
      for (const name of ["client_installments", "client_activity", "client_payment_summary"]) {
        const v = view(name)
        expect(v, name).toContain("with (security_barrier = true)")
        expect(v, name).toContain("event_id in (select portal_private.my_event_ids())")
        expect(v, name).not.toMatch(/stripe_invoice_id|stripe_customer_id|\.method\b|livemode|signed_contract_path|client_id/)
      }
      expect(view("client_installments")).toContain("where i.status <> 'void'")
      expect(view("client_activity")).toContain("a.type = any (portal_private.client_safe_activity_types())")
      expect(view("client_events")).toContain("(e.signed_contract_path is not null) as has_signed_contract")
      expect(view("client_events").replace("(e.signed_contract_path is not null)", "")).not.toContain("signed_contract_path,")
    })

    it("derives overdue (Pacific date) instead of storing it", () => {
      expect(sql).toMatch(/status\s+text not null default 'scheduled'\s+check \(status in \('scheduled', 'invoiced', 'paid', 'void', 'refunded'\)\)/)
      expect(view("client_installments")).toContain("(now() at time zone 'America/Los_Angeles')::date then 'overdue'")
      expect(view("event_payment_summary")).toContain("as has_overdue")
    })

    it("matches the app's constants", () => {
      for (const v of [...INSTALLMENT_STATUSES, ...PAYMENT_METHODS, ...CONTRACT_STATUSES, ...ACTIVITY_ACTORS]) expect(sql).toContain(`'${v}'`)
      const safe = sql.match(/client_safe_activity_types\(\)\s+returns text\[\][\s\S]*?select array\[([^\]]+)\]/)?.[1] ?? ""
      expect([...safe.matchAll(/'([a-z_.]+)'/g)].map((m) => m[1])).toEqual([...CLIENT_SAFE_ACTIVITY_TYPES])
      for (const t of ADMIN_ONLY_ACTIVITY_TYPES) {
        expect(sql).toContain(`'${t}'`)
        expect(safe).not.toContain(`'${t}'`)
      }
    })
  })

  it("matches the shared constants used by the app", () => {
    for (const brand of PORTAL_BRANDS) expect(schemaSql).toContain(`'${brand}'`)
    for (const tier of SERVICE_TIERS) expect(schemaSql).toContain(`'${tier}'`)
    expect(PLANNING_STEPS).toHaveLength(8)
  })

  it("sales stages: 0009 accepts old + new values; held-back 0010 converts and allows only the four (owner, 2026-12-07)", () => {
    const additive = readSql("0009_stages_additive_archive_inbox.sql")
    for (const stage of [...SALES_STAGES, ...LEGACY_SALES_STAGES]) expect(additive).toContain(`'${stage}'`)
    expect(additive).not.toMatch(/\bupdate\s+public\.events\b/i) // additive only: no data rewrite before promote
    expect(additive).toMatch(/revoke all on public\.admin_thread_reads from public, anon, authenticated/)
    expect(additive).toMatch(/admin_thread_reads enable row level security/)
    // 0010 lives in supabase/migrations-pending/ until promote, then moves to supabase/migrations/ (never both).
    const file = "0010_four_sales_stages.sql"
    const places = ["supabase/migrations-pending", "supabase/migrations"].filter((d) => existsSync(path.join(root, d, file)))
    expect(places).toHaveLength(1)
    const convert = readFileSync(path.join(root, places[0], file), "utf8").replace(/--.*$/gm, "")
    const check = convert.match(/add constraint events_sales_stage_check check \(sales_stage in \(([^)]*)\)\)/)?.[1] ?? ""
    expect(check.split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual([...SALES_STAGES])
    expect(convert).toContain("insert into public.audit_log")
  })

  it("0011: task type is admin-only, the Now note is client-visible; additive only (owner, 2026-12-08)", () => {
    const sql = readSql("0011_task_kind_now_note.sql")
    expect(sql).toMatch(/alter table public\.todos add column kind text/)
    for (const k of TODO_KINDS) expect(sql).toContain(`'${k}'`)
    expect(sql).toMatch(/alter table public\.events add column now_note text\s+check \(now_note is null or length\(now_note\) <= 140\)/)
    expect(sql).not.toMatch(/\bupdate\s+public\.|\bdelete\s+from\b|drop column/i)
    // client_events gains now_note at the end and still hides the stage and the contract path.
    const v = sql.slice(sql.indexOf("create or replace view public.client_events"), sql.indexOf("from public.events e"))
    expect(v.trim().endsWith("e.now_note")).toBe(true)
    expect(v).not.toMatch(/e\.sales_stage,|signed_contract_path,|e\.addons/)
    expect(sql).toContain("where e.client_id in (select portal_private.my_client_ids())")
    // client_todos is not redefined, and no client view ever selects todos.kind.
    expect(allSql).not.toMatch(/view public\.client_todos[\s\S]*?t\.kind[\s\S]*?from public\.todos/)
    expect(sql).not.toContain("client_todos")
  })
})

describe("portal seed (committed catalog)", () => {
  const catalog = readFileSync(path.join(root, "supabase/seed/portal_catalog.sql"), "utf8")

  it("seeds the 19 indicative services with three tiers each", () => {
    const rows = [...catalog.matchAll(/^\s+\('([a-z]+)', '(core|plan|guests|logi)'.*'(\[.*\])'::jsonb/gm)]
    expect(rows).toHaveLength(19)
    for (const row of rows) {
      const tiers = JSON.parse(row[3].replace(/''/g, "'")) as Array<{ tier: string }>
      expect(tiers.map((t) => t.tier)).toEqual([...SERVICE_TIERS])
    }
  })

  it("contains no bank details or personal contact data", () => {
    expect(catalog).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i)
    expect(catalog).not.toMatch(/\b\d{9,}\b/)
  })
})
