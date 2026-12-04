import { redirect } from "next/navigation"
import type { ReactNode } from "react"
import { isAdminConfigured, requireAdminSession } from "@/lib/admin-auth"

/** Admin session gate for every /admin page. Server actions re-check the session themselves. */
export default async function AdminAuthedLayout({ children }: { children: ReactNode }) {
  if (!isAdminConfigured()) {
    return (
      <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6">
        <h1 className="font-condensed text-3xl font-extrabold uppercase">Admin unavailable</h1>
        <p className="mt-3 text-sm text-zinc-400">
          Missing <code className="text-zinc-200">ADMIN_PASSWORD</code> or{" "}
          <code className="text-zinc-200">ADMIN_SESSION_SECRET</code>.
        </p>
      </main>
    )
  }

  const session = await requireAdminSession()
  if (!session) redirect("/admin/login")

  return <>{children}</>
}
