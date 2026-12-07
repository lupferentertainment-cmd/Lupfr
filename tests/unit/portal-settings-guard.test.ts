import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

/**
 * payment_settings (Zelle) and portal_settings (show_prices) are single rows shared with Production clients.
 * The portal browser checks may read them but never write them, not even "save and restore" (owner, 2026-12-07):
 * a failed restore once left a test Zelle recipient visible in Production.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const scripts = fs.readdirSync(path.join(root, "scripts")).filter((n) => /^verify-portal-.*\.mjs$/.test(n))

describe("browser checks never write settings Production clients see", () => {
  it("finds the portal verify scripts", () => {
    expect(scripts).toEqual(expect.arrayContaining(["verify-portal-pages.mjs", "verify-portal-admin.mjs", "verify-portal-rls.mjs"]))
  })
  it("no verify script updates/inserts/deletes payment_settings or portal_settings", () => {
    for (const f of scripts) {
      const src = fs.readFileSync(path.join(root, "scripts", f), "utf8")
      expect(src, f).not.toMatch(/from\(\s*["'](payment_settings|portal_settings)["']\s*\)\s*\.(update|upsert|insert|delete)\b/)
      expect(src, f).not.toMatch(/\b(update|insert\s+into|delete\s+from)\s+(public\.)?(payment_settings|portal_settings)\b/i)
    }
  })
  it("the guard would catch a write", () => {
    expect('admin.from("payment_settings").update({ zelle: "x" })').toMatch(/from\(\s*["'](payment_settings|portal_settings)["']\s*\)\s*\.(update|upsert|insert|delete)\b/)
  })
})
