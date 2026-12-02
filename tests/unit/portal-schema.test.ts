import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { PLANNING_STEPS, PORTAL_BRANDS, SALES_STAGES, SERVICE_TIERS } from "@/lib/portal/types"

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

  it("matches the shared constants used by the app", () => {
    for (const brand of PORTAL_BRANDS) expect(schemaSql).toContain(`'${brand}'`)
    for (const stage of SALES_STAGES) expect(schemaSql).toContain(`'${stage}'`)
    for (const tier of SERVICE_TIERS) expect(schemaSql).toContain(`'${tier}'`)
    expect(PLANNING_STEPS).toHaveLength(8)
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
