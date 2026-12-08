import { normalizePortalEmail } from "@/lib/portal/login"
import { parseUuid } from "@/lib/portal/actions-input"
import { safeHttpsUrl } from "@/lib/portal/view-model"
import {
  PORTAL_BRANDS, SALES_STAGES, TODO_KINDS, type PortalBrand, type SalesStage, type StepStatus, type TodoKind,
} from "@/lib/portal/types"

/**
 * Form parsing for /admin portal server actions. Every action parses its FormData through these
 * before touching the database; a null from a required field means "reject, change nothing".
 */

export const DOC_CATEGORIES = ["agreement", "shared", "internal"] as const
export type DocCategory = (typeof DOC_CATEGORIES)[number]
export const DOC_STATUSES = ["draft", "awaiting_signature", "signed"] as const
export type DocStatus = (typeof DOC_STATUSES)[number]
export const REQUEST_STATUSES = ["requested", "quoted", "confirmed", "removed"] as const
export type RequestStatus = (typeof REQUEST_STATUSES)[number]
export const TODO_OWNERS = ["client", "lupfr"] as const
export type TodoOwner = (typeof TODO_OWNERS)[number]

const MAX_MONEY = 9_999_999_999.99

function oneOf<T extends string>(list: readonly T[], value: unknown): T | null {
  return typeof value === "string" && (list as readonly string[]).includes(value) ? (value as T) : null
}

/** Trimmed text or null when blank. Over-long input is rejected (undefined), not truncated. */
export function optionalText(value: unknown, max = 2000): string | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== "string") return undefined
  const text = value.replace(/\r\n/g, "\n").trim()
  if (!text) return null
  return text.length <= max ? text : undefined
}

export function requiredText(value: unknown, max = 200): string | null {
  const text = optionalText(value, max)
  return typeof text === "string" ? text : null
}

/** YYYY-MM-DD that is a real calendar date; blank → null; invalid → undefined. */
export function optionalDate(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === "") return null
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value ? value : undefined
}

/**
 * Contract "Signed on" day: a real YYYY-MM-DD from 2020-01-01 up to `today` (Pacific). Blank/invalid/future →
 * undefined (the form always sends a value; upload defaults it to today).
 */
export function parseSignedOn(value: unknown, today: string): string | undefined {
  const day = optionalDate(typeof value === "string" ? value.trim() : value)
  return day && day >= "2020-01-01" && day <= today ? day : undefined
}

/** events.signed_at for a signed day: Pacific noon (−08:00 is noon PST / 1 pm PDT), so its Pacific day is `day`. */
export const signedAtForDay = (day: string) => `${day}T12:00:00-08:00`

/** Dollar amount (accepts "$12,500.50"); blank → null (a blank budget stays blank); invalid → undefined. */
export function optionalMoney(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== "string") return undefined
  const clean = value.replace(/[$,\s]/g, "")
  if (!clean) return null
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return undefined
  const n = Number(clean)
  return n <= MAX_MONEY ? n : undefined
}

/** https-only link; blank → null; anything else (http:, javascript:, garbage) → undefined. */
export function optionalHttpsUrl(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === "") return null
  if (typeof value !== "string" || value.length > 2000) return undefined
  if (!value.trim()) return null
  return safeHttpsUrl(value) ?? undefined
}

export function parseBrand(value: unknown): PortalBrand | null | undefined {
  if (value === null || value === undefined || value === "") return null
  return oneOf(PORTAL_BRANDS, value) ?? undefined
}

export const parseStage = (v: unknown): SalesStage | null => oneOf(SALES_STAGES, v)
export const parseDocCategory = (v: unknown): DocCategory | null => oneOf(DOC_CATEGORIES, v)
export const parseRequestStatus = (v: unknown): RequestStatus | null => oneOf(REQUEST_STATUSES, v)
export const parseTodoOwner = (v: unknown): TodoOwner | null => oneOf(TODO_OWNERS, v)

/** Task type tag (0011); blank → null (no tag), unknown → undefined (rejected). */
export function parseTodoKind(value: unknown): TodoKind | null | undefined {
  if (value === null || value === undefined || value === "") return null
  return oneOf(TODO_KINDS, value) ?? undefined
}

/** Agreement status; blank → null. Only agreements may carry a status (DB check constraint). */
export function parseDocStatus(value: unknown): DocStatus | null | undefined {
  if (value === null || value === undefined || value === "") return null
  return oneOf(DOC_STATUSES, value) ?? undefined
}

export function parseStepIndex(value: unknown): number | null {
  const n = typeof value === "string" && /^[0-7]$/.test(value) ? Number(value) : NaN
  return Number.isInteger(n) ? n : null
}

/** Planning steps are independent statuses; tapping cycles todo → doing → done → todo. */
export function nextStepStatus(status: StepStatus | string | undefined): StepStatus {
  return status === "todo" ? "doing" : status === "doing" ? "done" : "todo"
}

export function parseBool(value: unknown): boolean {
  return value === "on" || value === "true" || value === "1"
}

export { parseUuid, normalizePortalEmail as parseEmail }

/**
 * Zelle recipient (0008): an email address or a US phone number (10 digits, optional +1), formatted
 * "(555) 123-4567". Blank → null (Zelle off); anything else → undefined (invalid).
 */
export function parseZelleRecipient(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== "string") return undefined
  const v = value.trim()
  if (!v) return null
  if (v.includes("@")) return normalizePortalEmail(v) ?? undefined
  const digits = v.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "")
  if (!/^[\d\s().+-]+$/.test(v) || digits.length !== 10) return undefined
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
}
