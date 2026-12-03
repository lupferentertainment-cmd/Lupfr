/**
 * Client portal row types — mirror supabase/migrations/0001_portal_schema.sql.
 * Keep in sync with the SQL (the SQL is authoritative). Dates are ISO strings as returned by PostgREST;
 * numeric columns arrive as numbers.
 */

export const PORTAL_BRANDS = ["SEA//SIDE", "IN//SIDE", "OUT//SIDE", "SKI//SIDE", "HIGH//RISE"] as const
export type PortalBrand = (typeof PORTAL_BRANDS)[number]

export const SALES_STAGES = ["qualify", "discovery", "scoping", "booked", "wrapped"] as const
export type SalesStage = (typeof SALES_STAGES)[number]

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

export type ClientRow = { id: string; name: string; type: string | null; created_at: string; updated_at: string }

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
  updated_at: string
}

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
  created_at: string
  updated_at: string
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
  bank_name: string | null
  account_name: string | null
  routing_ach: string | null
  routing_wire: string | null
  account_number: string | null
  swift: string | null
  zelle: string | null
  zelle_name: string | null
  venmo: string | null
  venmo_last4: string | null
  pay_to: string | null
  mail_to: string | null
  memo: string | null
  note: string | null
  updated_at: string
}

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
  | "ticket_url" | "day_of_contact" | "steps" | "updated_at"
> & { phase: ClientPhase }

/** Columns a client may select from `public.clients` (migration 0004). */
export type ClientNameRow = Pick<ClientRow, "id" | "name">

/** Columns the portal pages read from `payments` / `documents` / `service_requests`. */
export type ClientPaymentRow = Pick<PaymentRow, "id" | "client_id" | "label" | "amount" | "due" | "paid" | "pay_url" | "created_at">
export type ClientDocumentRow = Pick<
  DocumentRow, "id" | "client_id" | "event_id" | "category" | "name" | "kind" | "status" | "link" | "created_by_role" | "created_at"
>
export type ClientServiceRequestRow = Pick<ServiceRequestRow, "id" | "event_id" | "service_id" | "tier" | "status" | "created_at">
