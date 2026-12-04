import type { Metadata } from "next"
import { ActionForm } from "@/components/portal/admin/action-form"
import { PageHead } from "@/components/portal/portal-shell"
import { setShowPricesAction } from "../actions"
import { loadAdminSettings } from "@/lib/portal/admin/data"

export const metadata: Metadata = { title: "Portal settings" }

export default async function AdminSettingsPage() {
  const settings = await loadAdminSettings()
  return (
    <>
      <PageHead eyebrow="Client portal" title="Settings." />
      <section className="card" data-admin-settings>
        <h3>Service prices</h3>
        <p className="note">When off, clients see services without prices (&ldquo;Your producer will quote each one&rdquo;). Hidden prices never reach the client&apos;s browser.</p>
        <ActionForm action={setShowPricesAction} submitLabel="Save" testId="show-prices" resetOnOk={false}>
          <label style={{ flexDirection: "row", alignItems: "center", gap: 10, fontSize: 16, color: "var(--ink)" }}>
            <input type="checkbox" name="show_prices" defaultChecked={settings.show_prices} style={{ minHeight: 22, width: 22 }} />
            Show indicative prices to clients
          </label>
        </ActionForm>
      </section>
      <section className="card">
        <h3>Payment instructions</h3>
        <p className="note">Zelle / Venmo / ACH instructions and per-installment pay links arrive in the next step.</p>
      </section>
    </>
  )
}
