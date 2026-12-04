#!/usr/bin/env bun
/**
 * Client portal auth check — real browser against a running app + the live portal project.
 *
 *   bun run dev            # or any server with the PORTAL_* env
 *   bun scripts/verify-portal-auth.mjs [http://localhost:3000]
 *
 * Sign-in links come from the Admin API (generateLink), so NO email is sent. The only login-form
 * submission uses an email with no account; it is invite-only (shouldCreateUser: false), so
 * nothing is sent and no user is created. Throwaway clients/users are deleted at the end.
 */
import { createClient } from "@supabase/supabase-js"
import { chromium } from "playwright"
import { randomBytes } from "node:crypto"

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "")
const REF = "fdkmdaroowygygbsxues"
const url = process.env.PORTAL_SUPABASE_URL?.trim()
const serviceKey = process.env.PORTAL_SUPABASE_SERVICE_ROLE_KEY?.trim()
if (!url || !serviceKey || !url.includes(REF)) {
  console.error(`verify-portal-auth: PORTAL_SUPABASE_URL (${REF}) and PORTAL_SUPABASE_SERVICE_ROLE_KEY required.`)
  process.exit(1)
}
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error("verify-portal-auth: BASE must be a local server (http://localhost:<port>).")
  process.exit(1)
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
const tag = `auth-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`
const created = { users: [], clients: [] }
let passed = 0
const failures = []
const check = (name, ok, detail = "") => (ok ? passed++ : failures.push(`${name}${detail ? ` — ${detail}` : ""}`))
const must = (res, what) => {
  if (res.error) throw new Error(`${what}: ${res.error.message}`)
  return res.data
}

async function makeUser(label) {
  const email = `portal-${tag}-${label}@example.com`
  const { user } = must(await admin.auth.admin.createUser({ email, email_confirm: true }), `create user ${label}`)
  created.users.push(user.id)
  return { id: user.id, email }
}
async function makeClient(label) {
  const [row] = must(await admin.from("clients").insert({ name: `${tag} Client ${label}` }).select(), `client ${label}`)
  created.clients.push(row.id)
  return row
}
async function tokenFor(email) {
  const data = must(await admin.auth.admin.generateLink({ type: "magiclink", email }), "generateLink")
  return data.properties.hashed_token
}
/** Open the magic link the way the email template builds it, then press Continue. */
async function signIn(page, email) {
  const token = await tokenFor(email)
  await page.goto(`${BASE}/client/auth/confirm?token_hash=${encodeURIComponent(token)}&type=email`)
  await page.getByRole("button", { name: /continue to portal/i }).click()
  await page.waitForLoadState("networkidle")
  return token
}

const browser = await chromium.launch()
try {
  const clientA = await makeClient("A")
  const clientB = await makeClient("B")
  const userA = await makeUser("a")
  const userB = await makeUser("b")
  const userNone = await makeUser("none")
  must(await admin.from("client_members").insert([
    { client_id: clientA.id, user_id: userA.id },
    { client_id: clientB.id, user_id: userB.id },
  ]), "members")

  // 1. Signed out: /client → login; headers private + noindex.
  {
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    const res = await page.goto(`${BASE}/client`)
    check("signed-out /client redirects to login", new URL(page.url()).pathname === "/client/login", page.url())
    check("login is noindex", /noindex/.test(res.headers()["x-robots-tag"] ?? ""))
    check("login is private,no-store", (res.headers()["cache-control"] ?? "").includes("no-store"))
    check("no marketing phone popup on portal", (await page.locator("text=/phone list/i").count()) === 0)

    // 2. Unknown email: same "check your email" answer, no user created.
    const ghost = `portal-${tag}-ghost@example.com`
    await page.getByLabel("Email").fill(ghost)
    await page.getByRole("button", { name: /sign-in link/i }).click()
    await page.locator('[data-portal-login="sent"]').waitFor({ timeout: 15000 })
    check("unknown email gets the generic 'check your email'", (await page.locator('[data-portal-login="sent"]').count()) === 1)
    const users = must(await admin.auth.admin.listUsers({ perPage: 1000 }), "listUsers").users
    check("unknown email did not create a user", !users.some((u) => u.email === ghost))
    await ctx.close()
  }

  // 3. Member A signs in and sees only client A.
  let usedToken
  {
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    usedToken = await signIn(page, userA.email)
    check("A lands on /client", new URL(page.url()).pathname === "/client", page.url())
    const html = await page.content()
    check("A sees client A", html.includes(clientA.name))
    check("A never receives client B", !html.includes(clientB.name))
    check("A sees the portal shell", html.includes('data-portal-state="ok"'))
    const cookies = await ctx.cookies()
    const sb = cookies.filter((c) => c.name.startsWith(`sb-${REF}-auth-token`))
    check("session cookie set", sb.length > 0)
    check("session cookie httpOnly + SameSite=Lax", sb.every((c) => c.httpOnly && c.sameSite === "Lax"))
    check("tokens invisible to page JS", !(await page.evaluate(() => document.cookie)).includes("sb-"))
    // Double tap / Back re-submit of the spent token while signed in → /client, not "expired".
    await page.goto(`${BASE}/client/auth/confirm?token_hash=${encodeURIComponent(usedToken)}&type=email`)
    await page.getByRole("button", { name: /continue to portal/i }).click()
    await page.waitForLoadState("networkidle")
    check("re-submitted link while signed in → /client", new URL(page.url()).pathname === "/client", page.url())
    await page.reload()
    check("session survives reload", new URL(page.url()).pathname === "/client")
    check("/client/login bounces a signed-in member to /client", await page.goto(`${BASE}/client/login`).then(() => new URL(page.url()).pathname === "/client"))

    // 4. Sign out.
    await page.locator('[data-portal-signout]').first().click()
    await page.waitForURL(/\/client\/login/)
    check("sign out → login", new URL(page.url()).pathname === "/client/login")
    await page.goto(`${BASE}/client`)
    check("after sign out /client → login", new URL(page.url()).pathname === "/client/login")
    check("session cookie cleared", !(await ctx.cookies()).some((c) => c.name.startsWith(`sb-${REF}`) && c.value))
    await ctx.close()
  }

  // 5. Reused link, garbage link, missing params → friendly error.
  {
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    await page.goto(`${BASE}/client/auth/confirm?token_hash=${encodeURIComponent(usedToken)}&type=email`)
    await page.getByRole("button", { name: /continue to portal/i }).click()
    await page.waitForURL(/error=link/)
    check("reused link → error", (await page.locator('[data-portal-error="link"]').count()) === 1)
    await page.goto(`${BASE}/client/auth/confirm?token_hash=${"x".repeat(40)}&type=email`)
    await page.getByRole("button", { name: /continue to portal/i }).click()
    await page.waitForURL(/error=link/)
    check("garbage token → error", new URL(page.url()).searchParams.get("error") === "link")
    await page.goto(`${BASE}/client/auth/confirm?type=recovery&token_hash=${"y".repeat(40)}`)
    check("disallowed type → error", new URL(page.url()).searchParams.get("error") === "link")
    await ctx.close()
  }

  // 6. GET on the confirm page must not spend the token (link scanners).
  {
    const token = await tokenFor(userB.email)
    const scan = await fetch(`${BASE}/client/auth/confirm?token_hash=${encodeURIComponent(token)}&type=email`)
    check("scanner GET is harmless (200, no cookie)", scan.status === 200 && !(scan.headers.get("set-cookie") ?? "").includes("sb-"))
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    await page.goto(`${BASE}/client/auth/confirm?token_hash=${encodeURIComponent(token)}&type=email`)
    await page.getByRole("button", { name: /continue to portal/i }).click()
    await page.waitForLoadState("networkidle")
    const html = await page.content()
    check("token still works after a scanner GET (B signs in)", html.includes(clientB.name) && !html.includes(clientA.name))
    await ctx.close()
  }

  // 7. Login CSRF: cross-origin POST to verify is refused.
  {
    const token = await tokenFor(userA.email)
    const body = new URLSearchParams({ token_hash: token, type: "email" })
    const r1 = await fetch(`${BASE}/client/auth/verify`, { method: "POST", body, headers: { origin: "https://evil.test" }, redirect: "manual" })
    check("cross-origin verify POST → 403", r1.status === 403, String(r1.status))
    const r2 = await fetch(`${BASE}/client/auth/verify`, { method: "POST", body, redirect: "manual" })
    check("verify POST without Origin → 403", r2.status === 403, String(r2.status))
    const r3 = await fetch(`${BASE}/client/auth/verify`, { redirect: "manual" })
    check("verify GET not allowed", r3.status === 405 || r3.status === 404, String(r3.status))
  }

  // 8. Signed-in user with no client membership → no access.
  {
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    await signIn(page, userNone.email)
    check("non-member sees 'no access'", (await page.locator('[data-portal-state="no-access"]').count()) === 1)
    const html = await page.content()
    check("non-member sees no client names", !html.includes(clientA.name) && !html.includes(clientB.name))
    await ctx.close()
  }

  // 9. Robots + /docs still blocked.
  {
    const robots = await (await fetch(`${BASE}/robots.txt`)).text()
    check("robots disallows /client", robots.includes("Disallow: /client"))
    check("/docs still 404", (await fetch(`${BASE}/docs/portal/PORTAL_SPEC.md`)).status === 404)
  }
} catch (err) {
  failures.push(`crashed: ${err instanceof Error ? err.message : String(err)}`)
} finally {
  await browser.close()
  for (const id of created.users) await admin.auth.admin.deleteUser(id).catch(() => {})
  if (created.clients.length) await admin.from("clients").delete().in("id", created.clients)
}

console.log(`verify-portal-auth: ${passed} passed, ${failures.length} failed`)
for (const f of failures) console.log(`  FAIL ${f}`)
process.exit(failures.length ? 1 : 0)
