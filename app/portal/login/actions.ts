"use server"

import { headers } from "next/headers"
import { clientIpFromHeaders, requestPortalMagicLink, type PortalLoginState } from "@/lib/portal/login"
import { createPortalServerClient } from "@/lib/portal/supabase/server"

export async function requestMagicLinkAction(_prev: PortalLoginState, formData: FormData): Promise<PortalLoginState> {
  const h = await headers()
  return requestPortalMagicLink({
    email: formData.get("email"),
    ip: clientIpFromHeaders((name) => h.get(name)),
    host: h.get("x-forwarded-host") ?? h.get("host"),
    proto: h.get("x-forwarded-proto"),
    client: await createPortalServerClient(),
  })
}
