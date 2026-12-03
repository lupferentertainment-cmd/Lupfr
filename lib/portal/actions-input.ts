import { SERVICE_TIERS, type ServiceTier } from "@/lib/portal/types"

/** Input guards for portal server actions (the RPCs re-check everything in Postgres). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/

export const MESSAGE_MAX_LENGTH = 4000

export function parseUuid(value: unknown): string | null {
  return typeof value === "string" && UUID_RE.test(value) ? value.toLowerCase() : null
}

export function parseServiceId(value: unknown): string | null {
  return typeof value === "string" && SLUG_RE.test(value) ? value : null
}

export function parseTier(value: unknown): ServiceTier | null {
  return typeof value === "string" && (SERVICE_TIERS as readonly string[]).includes(value) ? (value as ServiceTier) : null
}

/** Trimmed message text, 1–4000 chars (matches the messages.text check constraint). */
export function parseMessage(value: unknown): string | null {
  if (typeof value !== "string") return null
  const text = value.replace(/\r\n/g, "\n").trim()
  return text.length >= 1 && text.length <= MESSAGE_MAX_LENGTH ? text : null
}
