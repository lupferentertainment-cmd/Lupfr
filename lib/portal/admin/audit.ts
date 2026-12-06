import type { SupabaseClient } from "@supabase/supabase-js"

/** One `audit_log` row per admin write (insert-only table; admin-only, no client grant). */
export type AuditEntry = {
  actor: string
  action: "insert" | "update" | "delete" | "invite" | "resend"
  table: string
  rowId: string | null
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
}

export function auditRow(entry: AuditEntry) {
  return {
    actor: entry.actor,
    action: entry.action,
    table_name: entry.table,
    row_id: entry.rowId,
    before: entry.before ?? null,
    after: entry.after ?? null,
  }
}

/** Never blocks the admin's change: a failed audit insert is logged server-side. */
export async function writeAudit(db: SupabaseClient, entry: AuditEntry): Promise<void> {
  const { error } = await db.from("audit_log").insert(auditRow(entry))
  if (error) console.error(`[portal admin] audit_log insert failed for ${entry.table}/${entry.rowId}: ${error.message}`)
}
