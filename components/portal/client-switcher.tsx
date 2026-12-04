import { selectClientAction } from "@/app/client/(authed)/actions"
import type { ClientNameRow } from "@/lib/portal/types"

/** Only rendered for members of more than one client. Plain form: works without JS. */
export function ClientSwitcher({ clients, current }: { clients: ClientNameRow[]; current: string }) {
  return (
    <form action={selectClientAction} className="ws" style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 8 }}>
      <label className="lbl" htmlFor="portal-client" style={{ display: "inline" }}>Client</label>
      <select id="portal-client" name="client_id" defaultValue={current} style={{ minWidth: 0, maxWidth: 220 }}>
        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <button type="submit" className="btn sm">Switch</button>
    </form>
  )
}
