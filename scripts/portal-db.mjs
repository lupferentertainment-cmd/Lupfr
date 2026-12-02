#!/usr/bin/env bun
/**
 * Client portal database tool (Supabase project fdkmdaroowygygbsxues ONLY).
 *
 *   bun scripts/portal-db.mjs migrate   # apply pending supabase/migrations/*.sql (each in a transaction)
 *   bun scripts/portal-db.mjs seed      # apply supabase/seed/portal_catalog.sql (+ portal_leads.local.sql if present)
 *   bun scripts/portal-db.mjs status    # list applied / pending migrations
 *
 * Reads PORTAL_SUPABASE_DB_URL (Bun auto-loads .env.local). Local-only — never set in Vercel.
 * Refuses to run against any other project (e.g. the production contacts/telemetry project).
 * Uses Bun's built-in SQL client; no extra dependency.
 */
import { SQL } from "bun"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"

const PORTAL_PROJECT_REF = "fdkmdaroowygygbsxues"
const ROOT = path.resolve(import.meta.dir, "..")
const MIGRATIONS_DIR = path.join(ROOT, "supabase", "migrations")
const SEED_DIR = path.join(ROOT, "supabase", "seed")
const SEED_FILES = ["portal_catalog.sql", "portal_leads.local.sql"]

function fail(message) {
  console.error(`portal-db: ${message}`)
  process.exit(1)
}

function connect() {
  const url = process.env.PORTAL_SUPABASE_DB_URL?.trim()
  if (!url) fail("PORTAL_SUPABASE_DB_URL is not set (add the Session pooler URI to .env.local).")
  // Pooler URIs carry the ref in the username (postgres.<ref>); direct URIs in the host (db.<ref>.supabase.co).
  if (!url.includes(PORTAL_PROJECT_REF)) {
    fail(`refusing to run: PORTAL_SUPABASE_DB_URL does not point at the portal project (${PORTAL_PROJECT_REF}).`)
  }
  const parsed = new URL(url)
  if (!parsed.searchParams.has("sslmode")) parsed.searchParams.set("sslmode", "require")
  return new SQL(parsed.toString(), { max: 1, idleTimeout: 5 })
}

async function ensureLedger(sql) {
  await sql.unsafe(`
    create schema if not exists portal_private;
    create table if not exists portal_private.schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    );
    revoke all on schema portal_private from public;
  `)
}

function migrationFiles() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
}

async function applied(sql) {
  const rows = await sql`select name from portal_private.schema_migrations order by name`
  return new Set(rows.map((r) => r.name))
}

async function migrate(sql) {
  await ensureLedger(sql)
  const done = await applied(sql)
  const pending = migrationFiles().filter((f) => !done.has(f))
  if (pending.length === 0) {
    console.log("portal-db: no pending migrations.")
    return
  }
  for (const file of pending) {
    const body = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8")
    await sql.begin(async (tx) => {
      await tx.unsafe(body)
      await tx`insert into portal_private.schema_migrations (name) values (${file})`
    })
    console.log(`portal-db: applied ${file}`)
  }
  // Ask PostgREST to pick up new tables/views/functions immediately.
  await sql.unsafe("notify pgrst, 'reload schema'")
}

async function seed(sql) {
  for (const file of SEED_FILES) {
    const full = path.join(SEED_DIR, file)
    if (!existsSync(full)) {
      console.log(`portal-db: skip ${file} (not present)`)
      continue
    }
    await sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(full, "utf8"))
    })
    console.log(`portal-db: seeded ${file}`)
  }
  const [counts] = await sql`
    select
      (select count(*) from public.services)::int as services,
      (select count(*) from public.clients)::int as clients,
      (select count(*) from public.events)::int as events,
      (select count(*) from public.todos)::int as todos,
      (select count(*) from public.payments)::int as payments,
      (select count(*) from public.documents)::int as documents,
      (select count(*) from public.client_members)::int as client_members
  `
  console.log("portal-db: row counts", counts)
}

async function status(sql) {
  await ensureLedger(sql)
  const done = await applied(sql)
  for (const f of migrationFiles()) console.log(`${done.has(f) ? "applied" : "PENDING"}  ${f}`)
}

const command = process.argv[2]
const commands = { migrate, seed, status }
if (!commands[command]) fail("usage: bun scripts/portal-db.mjs <migrate|seed|status>")

const sql = connect()
try {
  await commands[command](sql)
} catch (error) {
  fail(error?.message ?? String(error))
} finally {
  await sql.close()
}
