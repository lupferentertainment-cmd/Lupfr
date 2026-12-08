/**
 * Client portal row types — mirror supabase/migrations/0001_portal_schema.sql.
 * Keep in sync with the SQL (the SQL is authoritative). Dates are ISO strings as returned by PostgREST;
 * numeric columns arrive as numbers.
 */

export const PORTAL_BRANDS = ["SEA//SIDE", "IN//SIDE", "OUT//SIDE", "SKI//SIDE", "HIGH//RISE"] as const
export type PortalBrand = (typeof PORTAL_BRANDS)[number]

/** Admin-only sales stages (owner, 2026-12-07; migrations 0009/0010). Clients never see these. */
export const SALES_STAGES = ["lead", "quoting", "sent", "signed"] as const
export type SalesStage = (typeof SALES_STAGES)[number]
/** Pre-0010 values still in the database until the promote-time conversion; mapped by `normalizeStage`. */
export const LEGACY_SALES_STAGES = ["qualify", "discovery", "scoping", "booked", "wrapped"] as const
export type LegacySalesStage = (typeof LEGACY_SALES_STAGES)[number]

/**
 * Old or new stored value → one of the four stages. Same mapping as migration 0010 (Discovery splits on whether
 * the deal has a value; a prospect whose contract is already marked sent counts as Sent). Unknown → lead.
 */
export function normalizeStage(raw: string, value: number | null | undefined, contractStatus?: string | null): SalesStage {
  if ((SALES_STAGES as readonly string[]).includes(raw)) return raw as SalesStage
  if (raw === "booked" || raw === "wrapped") return "signed"
  if (contractStatus === "sent" || contractStatus === "signed") return "sent"
  if (raw === "scoping") return "quoting"
  if (raw === "discovery") return (value ?? 0) > 0 ? "quoting" : "lead"
  return "lead"
}

/** Planning steps in display order; `events.steps[i]` is the status of PLANNING_STEPS[i]. */
export const PLANNING_STEPS = [
  "Inquiry",
  "Proposal signed",
  "Deposit paid",
  "Venue locked",
  "Theme & decor",
  "Guest list lock",
  "Event day",
  "Recap & photos",
] as const
export type StepStatus = "todo" | "doing" | "done"

export const SERVICE_TIERS = ["starter", "elevated", "premium"] as const
export type ServiceTier = (typeof SERVICE_TIERS)[number]

export type ProfileRow = {
  id: string
  email: string | null
  full_name: string | null
  role: "admin" | "client"
  created_at: string
  updated_at: string
}

/** An account (organization). `billing_email` (0007) is admin-only: Stripe bill-to override. */
export type ClientRow = { id: string; name: string; type: string | null; billing_email?: string | null; created_at: string; updated_at: string }

export type ClientMemberRow = { client_id: string; user_id: string; created_at: string }

export type EventRow = {
  id: string
  client_id: string
  name: string
  start_time: string | null
  end_time: string | null
  venue: string | null
  address: string | null
  arrival_notes: string | null
  dress_code: string | null
  age_policy: string | null
  ticket_url: string | null
  day_of_contact: string | null
  brand: PortalBrand | null
  sales_stage: SalesStage
  date: string | null
  time_note: string | null
  location: string | null
  guests: string | null
  brief: string | null
  addons: string[]
  steps: StepStatus[]
  // 0005: contract status (signed_contract_path is admin-only; clients get has_signed_contract)
  contract_status: ContractStatus
  signed_at: string | null
  signed_contract_path: string | null
  /** 0011: one-line "Now" note set on the deal page; client-visible (client event page, phase 4). */
  now_note: string | null
  created_at: string
  updated_at: string
}

/** Admin-only. Never select this with a client (anon-key) session. */
export type EventPrivateRow = {
  event_id: string
  value: number | null
  value_note: string | null
  contact: string | null
  owner: string | null
  status: string | null
  next_action: string | null
  /** 0009: "Archive (lost)". Off the board, still in the Deals list. Not a stage. */
  archived_at: string | null
  updated_at: string
}

/** 0009, admin-only: when the admin last opened a client's conversation (Inbox unread state). */
export type AdminThreadReadRow = { client_id: string; last_read_at: string }

/** Admin-only base table (`title` is internal for owner='lupfr'). */
export type TodoRow = {
  id: string
  client_id: string
  event_id: string | null
  title: string
  client_label: string | null
  due: string | null
  owner: "client" | "lupfr"
  done: boolean
  /** 0011, admin-only: type tag on the deal page. "Client task" is derived from owner, not stored. */
  kind?: TodoKind | null
  created_at: string
  updated_at: string
}

/** Task type tags (0011). Money-out tasks never carry an amount: no costs on the site. */
export const TODO_KINDS = ["money_in", "money_out", "auto_email", "checklist"] as const
export type TodoKind = (typeof TODO_KINDS)[number]
export const TODO_KIND_LABEL: Record<TodoKind, string> = {
  money_in: "Money in", money_out: "Money out", auto_email: "Auto email", checklist: "Checklist",
}

/** Client-safe projection (`public.client_todos`). */
export type ClientTodoRow = Pick<TodoRow, "id" | "client_id" | "event_id" | "title" | "due" | "owner" | "done" | "created_at">

export type PaymentRow = {
  id: string
  client_id: string
  label: string
  amount: number
  due: string | null
  paid: boolean
  paid_via: string | null
  pay_url: string | null
  stripe_invoice_id: string | null
  created_at: string
  updated_at: string
}

export type PaymentSettingsRow = {
  id: true
  // No bank data anywhere (owner rule, 2026-12-05): bank columns were dropped in 0005.
  zelle: string | null
  zelle_name: string | null
  venmo: string | null
  venmo_last4: string | null
  pay_to: string | null
  mail_to: string | null
  memo: string | null
  note: string | null
  /** 0008: hide the client Zelle option above this amount (cents); null = no limit. */
  zelle_max_cents: number | null
  updated_at: string
}

/** The only payment_settings columns /client reads (0008): Zelle as the secondary option under Pay now. */
export type ClientZelleSettings = Pick<PaymentSettingsRow, "zelle" | "zelle_name" | "note" | "zelle_max_cents">

export type MessageRow = {
  id: string
  client_id: string
  author_id: string | null
  author_role: "client" | "lupfr"
  text: string
  created_at: string
}

export type DocumentCategory = "agreement" | "shared" | "internal"

export type DocumentRow = {
  id: string
  client_id: string
  event_id: string | null
  category: DocumentCategory
  name: string
  kind: string | null
  status: "draft" | "awaiting_signature" | "signed" | null
  link: string | null
  storage_path: string | null
  drive_file_id: string | null
  created_by: string | null
  created_by_role: "client" | "lupfr"
  esign_request_id: string | null
  created_at: string
}

export type ServiceTierInfo = { tier: ServiceTier; price_label?: string; description: string }

export type ServiceRow = {
  id: string
  category: "core" | "plan" | "guests" | "logi"
  name: string
  subtitle: string | null
  tiers: ServiceTierInfo[]
  sort: number
  active: boolean
  updated_at: string
}

/** Client-safe projection (`public.client_services`); price_label absent when prices are hidden. */
export type ClientServiceRow = Pick<ServiceRow, "id" | "category" | "name" | "subtitle" | "tiers" | "sort">

export type ServiceRequestRow = {
  id: string
  event_id: string
  service_id: string
  tier: ServiceTier
  status: "requested" | "quoted" | "confirmed" | "removed"
  requested_by: string | null
  created_at: string
  updated_at: string
}

export type PortalSettingsRow = { id: true; show_prices: boolean; updated_at: string }

/** Admin-only. */
export type UpdateQueueRow = {
  id: string
  client_id: string | null
  event_id: string | null
  source: "gmail" | "drive" | "calendar" | "stripe" | "esign"
  source_ref: string | null
  summary: string
  proposed_change: Record<string, unknown>
  status: "pending" | "approved" | "rejected"
  created_at: string
  decided_at: string | null
}

/** Admin-only, insert-only. */
export type AuditLogRow = {
  id: number
  actor: string
  action: string
  table_name: string
  row_id: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  created_at: string
}

/** Client-facing phase computed in Postgres (`public.client_events.phase`). Never a sales stage. */
export const CLIENT_PHASES = ["Planning", "Confirmed", "Event week", "Wrapped"] as const
export type ClientPhase = (typeof CLIENT_PHASES)[number]

/**
 * Client-safe projection (`public.client_events`, migration 0004). The only way a client reads
 * events: no sales_stage, no legacy addons, nothing from event_private.
 */
export type ClientEventRow = Pick<
  EventRow,
  | "id" | "client_id" | "name" | "brand" | "date" | "time_note" | "start_time" | "end_time" | "venue"
  | "address" | "location" | "guests" | "brief" | "arrival_notes" | "dress_code" | "age_policy"
  | "ticket_url" | "day_of_contact" | "steps" | "updated_at" | "contract_status" | "signed_at"
> & { phase: ClientPhase; has_signed_contract: boolean }

/** Columns a client may select from `public.clients` (migration 0004). */
export type ClientNameRow = Pick<ClientRow, "id" | "name">

/** Columns the portal pages read from `documents` / `service_requests`. */
export type ClientDocumentRow = Pick<
  DocumentRow, "id" | "client_id" | "event_id" | "category" | "name" | "kind" | "status" | "link" | "created_by_role" | "created_at"
>
export type ClientServiceRequestRow = Pick<ServiceRequestRow, "id" | "event_id" | "service_id" | "tier" | "status" | "created_at">

// ---------------------------------------------------------------------------
// Stripe payments + event status (migration 0005, 2026-12-05). The SQL is authoritative.
// ---------------------------------------------------------------------------
export const INSTALLMENT_STATUSES = ["scheduled", "invoiced", "paid", "void", "refunded"] as const
export type InstallmentStatus = (typeof INSTALLMENT_STATUSES)[number]
/** Client-facing status: stored status, or "overdue" (derived in SQL — never stored). */
export type InstallmentDisplayStatus = Exclude<InstallmentStatus, "void"> | "overdue"
export const PAYMENT_METHODS = ["stripe", "check", "zelle", "other"] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]
export const CONTRACT_STATUSES = ["draft", "sent", "signed"] as const
export type ContractStatus = (typeof CONTRACT_STATUSES)[number]
export const ACTIVITY_ACTORS = ["system", "admin", "client"] as const
export const CLIENT_SAFE_ACTIVITY_TYPES = [
  "contract.sent", "contract.signed", "invoice.sent", "payment.received", "payment.refunded", "event.update",
] as const
export const ADMIN_ONLY_ACTIVITY_TYPES = [
  "payment.failed", "payment.partial_refund", "invoice.voided", "installment.changed", "admin.note",
] as const
export type ActivityType = (typeof CLIENT_SAFE_ACTIVITY_TYPES)[number] | (typeof ADMIN_ONLY_ACTIVITY_TYPES)[number]

/** Admin row (service role). */
export type PaymentInstallmentRow = {
  id: string
  event_id: string
  label: string
  amount_cents: number
  due_date: string | null
  /** Stripe invoice due date (0006); overrides due_date for display/overdue while invoiced. */
  invoice_due_date: string | null
  status: InstallmentStatus
  method: PaymentMethod
  stripe_invoice_id: string | null
  hosted_invoice_url: string | null
  invoice_pdf_url: string | null
  paid_at: string | null
  amount_paid_cents: number | null
  livemode: boolean | null
  created_at: string
  updated_at: string
}

/** public.client_installments — no Stripe ids, method, livemode; void rows excluded. */
export type ClientInstallmentRow = {
  id: string
  event_id: string
  label: string
  amount_cents: number
  due_date: string | null
  display_status: InstallmentDisplayStatus
  pay_url: string | null
  receipt_url: string | null
  paid_at: string | null
  amount_paid_cents: number | null
  updated_at: string
}

export type ActivityRow = {
  id: string
  event_id: string
  actor: (typeof ACTIVITY_ACTORS)[number]
  type: ActivityType
  message: string
  created_at: string
}

/** public.client_payment_summary (event_payment_summary adds client_id, admin only). */
export type PaymentSummaryRow = {
  event_id: string
  total_contracted_cents: number
  total_paid_cents: number
  balance_cents: number
  next_due_date: string | null
  next_due_amount_cents: number | null
  has_overdue: boolean
  installment_count: number
}
