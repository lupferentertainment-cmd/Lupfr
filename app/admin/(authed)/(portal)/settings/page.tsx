import type { Metadata } from "next"
import { ActionForm } from "@/components/portal/admin/action-form"
import { PageHead } from "@/components/portal/portal-shell"
import { setShowPricesAction, setZelleSettingsAction } from "../actions"
import { loadAdminSettings, loadAdminZelle } from "@/lib/portal/admin/data"

export const metadata: Metadata = { title: "Portal settings" }

export default async function AdminSettingsPage() {
  const [settings, zelle] = await Promise.all([loadAdminSettings(), loadAdminZelle()])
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
      <section className="card" data-admin-zelle>
        <h3>Zelle (secondary to Pay now)</h3>
        <p className="note">
          Unpaid installments show Stripe&apos;s Pay now first, then &ldquo;Or pay by Zelle&rdquo; with these details and the memo
          &ldquo;event name — installment&rdquo;. Leave the recipient blank to turn Zelle off. Record Zelle payments with Mark paid.
        </p>
        <ActionForm action={setZelleSettingsAction} submitLabel="Save Zelle settings" testId="zelle-settings" resetOnOk={false}>
          <div className="grid2" style={{ gap: 12 }}>
            <label>Zelle recipient (email or US phone)<input name="zelle" defaultValue={zelle.zelle ?? ""} autoComplete="off" placeholder="events@lupfr.com" /></label>
            <label>Name clients will see in their bank app<input name="zelle_name" maxLength={120} defaultValue={zelle.zelle_name ?? ""} autoComplete="off" /></label>
          </div>
          <label>Note shown to clients<textarea name="note" maxLength={400} rows={3} defaultValue={zelle.note ?? ""} /></label>
          <label>Hide Zelle above $ (blank = off)
            <input name="zelle_max" inputMode="decimal" autoComplete="off" placeholder="Off — show Zelle on every unpaid installment"
              defaultValue={zelle.zelle_max_cents != null ? String(zelle.zelle_max_cents / 100) : ""} />
          </label>
          <p className="note" style={{ margin: 0 }}>When set, installments above this amount show only Pay now.</p>
        </ActionForm>
      </section>
    </>
  )
}
