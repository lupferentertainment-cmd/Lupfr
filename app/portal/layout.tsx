import type { Metadata, Viewport } from "next"
import type { ReactNode } from "react"

/** Portal auth depends on runtime PORTAL_* env and per-user cookies — never prerender. */
export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: { default: "Client portal", template: "%s · LUPFR client portal" },
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
}

export const viewport: Viewport = { themeColor: "#0B0A08", colorScheme: "dark" }

export default function PortalRootLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-[#0B0A08] text-[#F3EFE6]" data-portal-shell="true">
      {children}
    </div>
  )
}
