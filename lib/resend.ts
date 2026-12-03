import { Resend } from "resend";

/** Inbox for contact form leads. Fixed so production misconfiguration cannot route submissions away from Will. */
export const CONTACT_FORM_TO_EMAIL = "will@lupfr.com";

/** Recipient for newsletter internal notifications. Override with `RESEND_TO_EMAIL` in env; defaults to Will. */
export const RESEND_TO_EMAIL =
  (typeof process !== "undefined" && process.env.RESEND_TO_EMAIL?.trim()) ||
  "will@lupfr.com";

/** Sender: verified lupfr.com domain. */
export const RESEND_FROM_EMAIL = "LUPFR Entertainment <hello@lupfr.com>";

/**
 * Sender for the subscriber-facing newsletter welcome email. Must be a real mailbox: subscribers
 * reply to it, and hello@lupfr.com is not a mailbox (owner, 2026-12-03).
 */
export const NEWSLETTER_WELCOME_FROM_EMAIL = "LUPFR Entertainment <events@lupfr.com>";

function getApiKey(): string | undefined {
  return process.env.RESEND_API_KEY?.trim();
}

function getClient(): Resend {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error(
      "RESEND_API_KEY is not set. Add it to .env.local (e.g. RESEND_API_KEY=re_xxxxxxxxx) with your real Resend API key."
    );
  }
  return new Resend(apiKey);
}

/**
 * Single Resend client for the request. Use in API routes only.
 * Throws if RESEND_API_KEY is missing.
 */
export function getResendClient(): Resend {
  return getClient();
}

/**
 * Check whether Resend is configured (for conditional UI or error messages).
 */
export function isResendConfigured(): boolean {
  return Boolean(getApiKey());
}
