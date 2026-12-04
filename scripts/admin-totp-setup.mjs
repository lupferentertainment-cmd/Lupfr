#!/usr/bin/env bun
/**
 * Admin 2FA (TOTP) setup — run it YOURSELF in your own terminal (not via an AI assistant / `!`),
 * because it shows the setup key on screen.
 *
 *   bun scripts/admin-totp-setup.mjs              # new secret → add to your authenticator app → confirm a code
 *                                                 #   → saved to .env.local as ADMIN_TOTP_SECRET
 *   bun scripts/admin-totp-setup.mjs --vercel     # copy ADMIN_TOTP_SECRET from .env.local to Vercel
 *                                                 #   (Production + Preview) without printing it
 *
 * Once ADMIN_TOTP_SECRET is set in an environment, /admin login there requires the 6-digit code.
 */
import { createHmac, randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs"
import { createInterface } from "node:readline/promises"
import { spawnSync } from "node:child_process"

const ENV_FILE = ".env.local"
const KEY = "ADMIN_TOTP_SECRET"
const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

function b32encode(buf) {
  let bits = 0, value = 0, out = ""
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8
    while (bits >= 5) { out += A[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += A[(value << (5 - bits)) & 31]
  return out
}
function b32decode(s) {
  let bits = 0, value = 0
  const out = []
  for (const ch of s.replace(/[\s=-]/g, "").toUpperCase()) {
    value = (value << 5) | A.indexOf(ch); bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return Buffer.from(out)
}
function code(secret, counter) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter))
  const h = createHmac("sha1", b32decode(secret)).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0")
}
const now = () => Math.floor(Date.now() / 30000)
const valid = (secret, input) => [now() - 1, now(), now() + 1].some((c) => code(secret, c) === input.replace(/\s/g, ""))
const clear = () => process.stdout.write("\x1b[2J\x1b[3J\x1b[H")

function readEnvValue() {
  if (!existsSync(ENV_FILE)) return null
  const line = readFileSync(ENV_FILE, "utf8").split("\n").find((l) => l.startsWith(`${KEY}=`))
  const v = line?.slice(KEY.length + 1).trim().replace(/^["']|["']$/g, "")
  return v || null
}

function writeEnvValue(secret) {
  const lines = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8").split("\n") : []
  const i = lines.findIndex((l) => l.startsWith(`${KEY}=`))
  const entry = `${KEY}=${secret}`
  if (i >= 0) lines[i] = entry
  else {
    if (lines.length && lines[lines.length - 1] === "") lines.pop()
    lines.push("# Admin 2FA (TOTP). Set up with: bun scripts/admin-totp-setup.mjs", entry, "")
  }
  writeFileSync(ENV_FILE, lines.join("\n"))
  chmodSync(ENV_FILE, 0o600)
}

async function pushToVercel() {
  const secret = readEnvValue()
  if (!secret) {
    console.error(`No ${KEY} in ${ENV_FILE}. Run without --vercel first.`)
    process.exit(1)
  }
  for (const target of ["production", "preview"]) {
    // Vercel CLI ≥ 68: the environment must be passed with --environment (a bare positional is not applied to Preview).
    const r = spawnSync("bunx", ["vercel", "env", "add", KEY, "--environment", target, "--sensitive", "--force", "--yes"], { input: secret, stdio: ["pipe", "ignore", "inherit"] })
    if (r.status !== 0) {
      console.error(`Vercel ${target}: failed (is the folder linked? see docs/DEPLOYMENT.md → "Link local folder ↔ Vercel project").`)
      process.exit(1)
    }
    console.log(`Vercel ${target}: ${KEY} set (value not shown).`)
  }
  console.log("Redeploy (bun run ship:dev, later promote:prod) for the new value to take effect.")
}

async function setup() {
  if (!process.stdin.isTTY) {
    console.error("Run this in your own interactive terminal (it shows a setup key).")
    process.exit(1)
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  if (readEnvValue()) {
    const ans = await rl.question(`${KEY} already exists in ${ENV_FILE}. Replace it (your current authenticator entry stops working)? [y/N] `)
    if (!/^y/i.test(ans.trim())) { rl.close(); return }
  }
  const secret = b32encode(randomBytes(20))
  const grouped = secret.match(/.{1,4}/g).join(" ")
  const uri = `otpauth://totp/LUPFR%20Admin:will%40lupfr.com?secret=${secret}&issuer=LUPFR%20Admin&algorithm=SHA1&digits=6&period=30`
  console.log("\nIn your authenticator app (1Password, Google Authenticator, Authy…):")
  console.log("  Add account → Enter a setup key → Time-based")
  console.log("  Account: LUPFR Admin\n")
  console.log(`  Setup key:  ${grouped}\n`)
  console.log("(Apps that take a link instead can use:)")
  console.log(`  ${uri}\n`)
  for (let attempt = 0; attempt < 3; attempt++) {
    const input = (await rl.question("Enter the 6-digit code your app now shows: ")).trim()
    if (valid(secret, input)) {
      rl.close()
      writeEnvValue(secret)
      clear()
      console.log(`✓ Code confirmed. ${KEY} saved to ${ENV_FILE} (screen cleared; the key is not shown again).`)
      console.log("Next: bun scripts/admin-totp-setup.mjs --vercel   (copies it to Vercel Production + Preview)")
      return
    }
    console.log("That code didn't match. Check the key was entered exactly, then try the next code.")
  }
  rl.close()
  clear()
  console.log("Not confirmed — nothing was saved. Delete the LUPFR Admin entry in your app and run this again.")
  process.exit(1)
}

if (process.argv.includes("--vercel")) await pushToVercel()
else await setup()
