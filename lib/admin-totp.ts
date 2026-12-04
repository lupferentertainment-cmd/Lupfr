import { createHmac, timingSafeEqual } from "node:crypto"

/**
 * Admin TOTP 2FA (RFC 6238: HMAC-SHA1, 30 s steps, 6 digits), no dependencies.
 *
 * Enabled when `ADMIN_TOTP_SECRET` is set (base32, ≥ 128 bits). If the variable is set but
 * malformed, login fails closed — a typo must never silently switch 2FA off.
 * Set it up with `bun scripts/admin-totp-setup.mjs` (prints the setup key in your own terminal only).
 */

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
export const TOTP_STEP_SECONDS = 30
export const TOTP_DIGITS = 6
export const MIN_TOTP_SECRET_BYTES = 16

export function base32Encode(buf: Buffer): string {
  let bits = 0
  let value = 0
  let out = ""
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

/** Accepts spaces, dashes, lowercase and `=` padding (as authenticator apps display keys). */
export function base32Decode(input: string): Buffer | null {
  const clean = input.replace(/[\s=-]/g, "").toUpperCase()
  if (!clean || /[^A-Z2-7]/.test(clean)) return null
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    value = (value << 5) | BASE32.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export function totpCode(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(counter))
  const hmac = createHmac("sha1", secret).update(msg).digest()
  const offset = hmac[hmac.length - 1] & 0x0f
  const bin = (hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** TOTP_DIGITS
  return bin.toString().padStart(TOTP_DIGITS, "0")
}

export function totpCounter(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS)
}

/** Returns the matched time step (±1 step for clock drift), or null. Constant-time compare. */
export function verifyTotp(secret: Buffer, code: string, nowMs = Date.now()): number | null {
  const clean = code.replace(/\s/g, "")
  if (!/^\d{6}$/.test(clean)) return null
  const now = totpCounter(nowMs)
  let matched: number | null = null
  for (const counter of [now - 1, now, now + 1]) {
    if (timingSafeEqual(Buffer.from(totpCode(secret, counter)), Buffer.from(clean))) matched = counter
  }
  return matched
}

function rawSecret(): string | null {
  const value = process.env.ADMIN_TOTP_SECRET?.trim()
  return value ? value : null
}

/** 2FA is required whenever ADMIN_TOTP_SECRET is set (even if malformed → fail closed). */
export function isAdminTotpRequired(): boolean {
  return rawSecret() !== null
}

export function getAdminTotpSecret(): Buffer | null {
  const raw = rawSecret()
  if (!raw) return null
  const secret = base32Decode(raw)
  return secret && secret.length >= MIN_TOTP_SECRET_BYTES ? secret : null
}

/** Replay guard: a code (time step) works once per server instance. */
let lastUsedCounter = -1

export function checkAdminTotp(code: unknown, nowMs = Date.now()): boolean {
  if (!isAdminTotpRequired()) return true
  const secret = getAdminTotpSecret()
  if (!secret || typeof code !== "string") return false
  const counter = verifyTotp(secret, code, nowMs)
  if (counter === null || counter <= lastUsedCounter) return false
  lastUsedCounter = counter
  return true
}

/** Test hook. */
export function resetAdminTotpReplayGuard(): void {
  lastUsedCounter = -1
}
