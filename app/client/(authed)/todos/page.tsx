import type { Metadata } from "next"
import { Group, PageHead } from "@/components/portal/portal-shell"
import { TodoCheck } from "@/components/portal/todo-check"
import { getPortalContext, loadTodos } from "@/lib/portal/data"
import { formatDate, splitTodos } from "@/lib/portal/view-model"
import type { ClientTodoRow } from "@/lib/portal/types"

export const metadata: Metadata = { title: "To-dos" }

const counts = (list: ClientTodoRow[]) => {
  const open = list.filter((t) => !t.done).length
  return `${open} open · ${list.length - open} done`
}

export default async function PortalTodosPage() {
  const { client } = await getPortalContext()
  const { mine, ours } = splitTodos(await loadTodos(client.id))
  return (
    <>
      <PageHead eyebrow={client.name} title="To-dos." />
      <Group title="Your to-dos" sub={counts(mine)}>
        <div data-portal-todos="mine">
          {mine.length ? mine.map((t) => (
            <div className="row" key={t.id}>
              <TodoCheck id={t.id} done={t.done} title={t.title} />
              <div className="f"><span className={t.done ? "done-t" : undefined}>{t.title}</span></div>
              <span className="due">{t.done ? "Done" : t.due ? `Due ${formatDate(t.due)}` : ""}</span>
            </div>
          )) : <p className="note">Nothing here right now.</p>}
        </div>
      </Group>
      <Group title="LUPFR is handling" sub={counts(ours)}>
        <div data-portal-todos="ours">
          {ours.length ? ours.map((t) => (
            <div className="row" key={t.id}>
              <span className={`chk${t.done ? " on" : ""}`} aria-hidden="true" style={{ display: "grid", cursor: "default" }}>{t.done ? "✓" : ""}</span>
              <div className="f"><span className={t.done ? "done-t" : undefined}>{t.title}</span></div>
              <span className="due">{t.done ? "Done" : "In progress"}</span>
            </div>
          )) : <p className="note">Nothing here right now.</p>}
        </div>
      </Group>
    </>
  )
}
