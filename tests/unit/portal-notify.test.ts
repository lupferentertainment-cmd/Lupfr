import fs from "node:fs"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

import { PORTAL_NOTIFY_FROM, PORTAL_NOTIFY_TO, clientMessageEmail, forwardClientMessage } from "@/lib/portal/notify"

const { send } = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock("@/lib/resend", () => ({ getResendClient: () => ({ emails: { send } }) }))

const notice = {
  clientName: "Acme <Events>\r\nBcc: x@evil.test",
  senderEmail: "jane@acme.test",
  text: `Can we add a <script>alert(1)</script> & "photo booth"?\nThanks`,
  threadUrl: "https://lupfr.com/admin/inbox/11111111-1111-4111-8111-111111111111",
}

describe("client message forward (owner, 2026-12-07)", () => {
  const key = process.env.RESEND_API_KEY
  afterEach(() => {
    send.mockReset()
    if (key === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = key
  })

  it("send-only portal@ sender to events@, no reply-to", () => {
    expect(PORTAL_NOTIFY_FROM).toBe("LUPFR Portal <portal@lupfr.com>")
    expect(PORTAL_NOTIFY_TO).toBe("events@lupfr.com")
  })

  it("subject is one line; HTML escapes every client value; text keeps the message and thread link", () => {
    const m = clientMessageEmail(notice)
    expect(m.subject).toBe("New message from Acme <Events> Bcc: x@evil.test")
    expect(m.subject).not.toMatch(/[\r\n]/)
    expect(m.html).not.toContain("<script>")
    expect(m.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;photo booth&quot;")
    expect(m.html).toContain("Acme &lt;Events&gt;")
    expect(m.html).toContain(`href="${notice.threadUrl}"`)
    expect(m.text).toContain(notice.text)
    expect(m.text).toContain(notice.threadUrl)
    expect(m.text).toContain("(jane@acme.test)")
    expect(clientMessageEmail({ ...notice, clientName: "  ", senderEmail: null }).subject).toBe("New message from a client")
  })

  it("no RESEND_API_KEY: skipped, nothing sent", async () => {
    delete process.env.RESEND_API_KEY
    vi.spyOn(console, "info").mockImplementation(() => {})
    expect(await forwardClientMessage(notice)).toBe("skipped")
    expect(send).not.toHaveBeenCalled()
  })

  it("sends once with the fixed from/to and no reply_to", async () => {
    process.env.RESEND_API_KEY = "re_test"
    send.mockResolvedValue({ data: { id: "x" }, error: null })
    expect(await forwardClientMessage(notice)).toBe("sent")
    expect(send).toHaveBeenCalledTimes(1)
    const arg = send.mock.calls[0][0]
    expect(arg).toMatchObject({ from: PORTAL_NOTIFY_FROM, to: PORTAL_NOTIFY_TO })
    expect(arg).not.toHaveProperty("replyTo")
    expect(arg).not.toHaveProperty("reply_to")
  })

  it("a failed send never throws", async () => {
    process.env.RESEND_API_KEY = "re_test"
    vi.spyOn(console, "error").mockImplementation(() => {})
    send.mockResolvedValueOnce({ data: null, error: { message: "domain not verified" } })
    expect(await forwardClientMessage(notice)).toBe("failed")
    send.mockRejectedValueOnce(new Error("network"))
    expect(await forwardClientMessage(notice)).toBe("failed")
  })

  it("the client post action forwards only after the message is saved, and after the response (after())", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../app/client/(authed)/actions.ts"), "utf8")
    const body = src.slice(src.indexOf("export async function postMessageAction"), src.indexOf("export async function selectClientAction"))
    expect(body.indexOf("if (!ok) return")).toBeGreaterThan(0)
    expect(body.indexOf("after(() => forwardClientMessage")).toBeGreaterThan(body.indexOf("if (!ok) return"))
    expect(body).toContain("/admin/inbox/${ctx.client.id}")
  })
})
