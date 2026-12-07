import { getResendClient } from "@/lib/resend"

/**
 * Forward each new client portal message to the team inbox (owner, 2026-12-07).
 * Sent through Resend, the same service and verified lupfr.com domain that already sends the portal invite and
 * sign-in emails (Supabase Auth SMTP). From a send-only address with no reply-to: replies belong in the portal
 * thread, which the email links to.
 */
export const PORTAL_NOTIFY_FROM = "LUPFR Portal <portal@lupfr.com>"
export const PORTAL_NOTIFY_TO = "events@lupfr.com"

export type ClientMessageNotice = { clientName: string; senderEmail: string | null; text: string; threadUrl: string }

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")

/** Subject + plain text + HTML. Every client-supplied value is escaped; header values are kept to one line. */
export function clientMessageEmail(n: ClientMessageNotice) {
  const name = n.clientName.replace(/[\r\n]+/g, " ").trim() || "a client"
  const subject = `New message from ${name}`.slice(0, 160)
  const from = n.senderEmail ? `${name} (${n.senderEmail})` : name
  const text = `${from} wrote in the client portal:\n\n${n.text}\n\nOpen the conversation to reply: ${n.threadUrl}\n`
  const html = [
    `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:560px">`,
    `<p style="margin:0 0 12px"><strong>${escapeHtml(name)}</strong>${n.senderEmail ? ` <span style="color:#666">(${escapeHtml(n.senderEmail)})</span>` : ""} wrote in the client portal:</p>`,
    `<blockquote style="margin:0 0 18px;padding:12px 16px;border-left:3px solid #C9A869;background:#f7f5f0;white-space:pre-wrap">${escapeHtml(n.text)}</blockquote>`,
    `<p style="margin:0"><a href="${escapeHtml(n.threadUrl)}" style="color:#8a6d2f">Open the conversation to reply →</a></p>`,
    `</div>`,
  ].join("")
  return { subject, text, html }
}

/**
 * Send the forward. Never throws: a missing key or a failed send is logged and the client's message (already saved)
 * is unaffected. Returns what happened, for logs and tests.
 */
export async function forwardClientMessage(n: ClientMessageNotice): Promise<"sent" | "skipped" | "failed"> {
  if (!process.env.RESEND_API_KEY?.trim()) {
    console.info("[portal] message forward skipped: RESEND_API_KEY is not set")
    return "skipped"
  }
  try {
    const { subject, text, html } = clientMessageEmail(n)
    const { error } = await getResendClient().emails.send({ from: PORTAL_NOTIFY_FROM, to: PORTAL_NOTIFY_TO, subject, text, html })
    if (error) {
      console.error(`[portal] message forward failed: ${error.message}`)
      return "failed"
    }
    return "sent"
  } catch (err) {
    console.error(`[portal] message forward failed: ${err instanceof Error ? err.message : String(err)}`)
    return "failed"
  }
}
