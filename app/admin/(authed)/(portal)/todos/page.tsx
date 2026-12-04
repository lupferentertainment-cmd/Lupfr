import type { Metadata } from "next"
import { AdminTodoRow, ChipLink } from "@/components/portal/admin/parts"
import { EmptyBox, Group } from "@/components/portal/portal-shell"
import { loadAdminClients, loadAdminTodos } from "@/lib/portal/admin/data"
import { clientName, parseTodoFilter, todoMatches } from "@/lib/portal/admin/view-model"

export const metadata: Metadata = { title: "To-dos" }

const due = (a: { due: string | null }, b: { due: string | null }) => (a.due ?? "9999").localeCompare(b.due ?? "9999")

export default async function AdminTodosPage({ searchParams }: { searchParams: Promise<{ f?: string; by?: string }> }) {
  const sp = await searchParams
  const f = parseTodoFilter(sp.f)
  const by = sp.by === "owner" ? "owner" : "client"
  const [clients, all] = await Promise.all([loadAdminClients(), loadAdminTodos()])
  const todos = all.filter((t) => todoMatches(t, f)).sort(due)
  const link = (nf: string, nby: string) => `/admin/todos?f=${nf}&by=${nby}`

  const body = by === "client"
    ? clients.map((c) => ({ c, list: todos.filter((t) => t.client_id === c.id) })).filter((g) => g.list.length).map(({ c, list }) => (
        <Group key={c.id} title={c.name} sub={`${list.filter((t) => !t.done).length} open`}>
          {list.map((t) => <AdminTodoRow key={t.id} todo={t} />)}
        </Group>
      ))
    : ([["lupfr", "On LUPFR"], ["client", "Waiting on clients"]] as const).map(([k, n]) => {
        const list = todos.filter((t) => t.owner === k)
        return (
          <Group key={k} title={n} sub={`${list.length} to-do${list.length === 1 ? "" : "s"}`}>
            {list.length ? list.map((t) => <AdminTodoRow key={t.id} todo={t} clientName={clientName(clients, t.client_id)} />) : <p className="note">Nothing here.</p>}
          </Group>
        )
      })

  return (
    <>
      <div className="filters">
        <div>
          <span className="lbl">Show</span>
          {(["open", "all", "complete"] as const).map((k) => <ChipLink key={k} href={link(k, by)} on={f === k}>{k[0].toUpperCase() + k.slice(1)}</ChipLink>)}
        </div>
        <div>
          <span className="lbl">Group</span>
          <ChipLink href={link(f, "client")} on={by === "client"}>By client</ChipLink>
          <ChipLink href={link(f, "owner")} on={by === "owner"}>By owner</ChipLink>
        </div>
      </div>
      {todos.length ? body : <section className="card"><EmptyBox title="Nothing here.">No to-dos match this filter.</EmptyBox></section>}
      <p className="note">Add to-dos from a client&apos;s page (Clients → client → To-dos).</p>
    </>
  )
}
