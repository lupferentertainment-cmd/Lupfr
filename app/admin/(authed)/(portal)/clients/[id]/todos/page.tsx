import type { Metadata } from "next"
import { SheetForm } from "@/components/portal/admin/action-form"
import { AdminTodoRow } from "@/components/portal/admin/parts"
import { Group } from "@/components/portal/portal-shell"
import { addTodoAction } from "../../../actions"
import { loadAdminEvents, loadAdminTodos } from "@/lib/portal/admin/data"

export const metadata: Metadata = { title: "Client to-dos" }

const order = (a: { done: boolean; due: string | null }, b: { done: boolean; due: string | null }) =>
  Number(a.done) - Number(b.done) || (a.due ?? "9999").localeCompare(b.due ?? "9999")

export default async function AdminClientTodosPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [todos, events] = await Promise.all([loadAdminTodos(id), loadAdminEvents(id)])
  const mine = todos.filter((t) => t.owner === "client").sort(order)
  const ours = todos.filter((t) => t.owner === "lupfr").sort(order)
  const count = (l: typeof todos) => `${l.filter((t) => !t.done).length} open · ${l.filter((t) => t.done).length} done`
  return (
    <>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <SheetForm label="+ Add to-do" title="Add to-do" action={addTodoAction} testId="add-todo" buttonClass="btn pri">
          <input type="hidden" name="client_id" value={id} />
          <label>To-do (internal title)<input name="title" required maxLength={300} /></label>
          <label>Owner<select name="owner" defaultValue="lupfr"><option value="lupfr">LUPFR</option><option value="client">Client</option></select></label>
          <label>What the client sees (LUPFR to-dos only; blank = internal)<input name="client_label" maxLength={300} /></label>
          <label>Due date<input name="due" type="date" /></label>
          {events.length ? <label>Event<select name="event_id" defaultValue=""><option value="">No specific event</option>{events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label> : null}
        </SheetForm>
      </div>
      <Group title="Waiting on the client" sub={count(mine)}>
        {mine.length ? mine.map((t) => <AdminTodoRow key={t.id} todo={t} />) : <p className="note">Nothing here right now.</p>}
      </Group>
      <Group title="LUPFR is handling" sub={count(ours)}>
        {ours.length ? ours.map((t) => <AdminTodoRow key={t.id} todo={t} />) : <p className="note">Nothing here right now.</p>}
      </Group>
      <p className="note">Client to-dos show their real title. LUPFR to-dos show only the client label; without one they stay internal.</p>
    </>
  )
}
