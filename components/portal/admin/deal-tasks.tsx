import { ActionButton, ActionForm, MenuDialog, SheetForm } from "@/components/portal/admin/action-form"
import { addTodoAction, deleteTodoAction, toggleTodoAdminAction, updateTodoAction } from "@/app/admin/(authed)/(portal)/actions"
import { groupTasks, taskDue, taskTag } from "@/lib/portal/admin/deal"
import { TODO_KINDS, TODO_KIND_LABEL, type TodoRow } from "@/lib/portal/types"

/**
 * Deal page tasks grouped by phase (T–30 / T–14 / T–7 / Day of · Post / No date) with open counts
 * (docs/portal/PORTAL_DESIGN_V2.md → Deal page). Row: checkbox · title · due · owner · type tag · ⋯ (edit, delete).
 * Owners are only Admin or Client. Money-out tasks never show an amount: there is no amount field at all.
 */

function TaskFields({ t }: { t?: TodoRow }) {
  return (
    <>
      <label>Task<input name="title" required maxLength={300} defaultValue={t?.title ?? ""} placeholder="Order step & repeat" /></label>
      <div className="grid2" style={{ gap: 12 }}>
        <label>Owner
          <select name="owner" defaultValue={t?.owner ?? "lupfr"}>
            <option value="lupfr">Admin</option>
            <option value="client">Client</option>
          </select>
        </label>
        <label>Due<input name="due" type="date" defaultValue={t?.due ?? ""} /></label>
        <label>Type
          <select name="kind" defaultValue={t?.kind ?? ""} data-admin-task-kind>
            <option value="">No tag</option>
            {TODO_KINDS.map((k) => <option key={k} value={k}>{TODO_KIND_LABEL[k]}</option>)}
          </select>
        </label>
      </div>
      <label>Client sees (Admin tasks only, optional)
        <input name="client_label" maxLength={300} defaultValue={t?.client_label ?? ""} placeholder="Blank = internal, client never sees it" />
      </label>
      <p className="note" style={{ margin: 0 }}>No amounts on tasks: money out shows only a date.</p>
    </>
  )
}

function TaskRow({ t }: { t: TodoRow }) {
  const tag = taskTag(t)
  return (
    <div className={`task${t.done ? " done" : ""}`} data-admin-todo={t.id} data-admin-task-kind={t.kind ?? undefined}>
      <ActionButton action={toggleTodoAdminAction} fields={{ id: t.id }} className={`chk${t.done ? " on" : ""}`}
        ariaLabel={t.done ? `Reopen: ${t.title}` : `Mark done: ${t.title}`} testId="todo-toggle">
        {t.done ? "✓" : ""}
      </ActionButton>
      <span className="tt">
        <span className="t">{t.title}</span>
        {t.owner === "lupfr" && t.client_label ? <small>Client sees: “{t.client_label}”</small> : null}
      </span>
      <span className="tdue">{taskDue(t.due)}</span>
      <span className="town">{t.owner === "client" ? "Client" : "Admin"}</span>
      <span className="tg">{tag ? <span className={`tag${tag.tone ? ` ${tag.tone}` : ""}`}>{tag.label}</span> : null}</span>
      <MenuDialog title={t.title} ariaLabel={`More for ${t.title}`} testId={`task-menu-${t.id}`}>
        <h3 className="mh">Edit</h3>
        <ActionForm action={updateTodoAction} submitLabel="Save task" testId={`edit-task-${t.id}`} resetOnOk={false} closeDialogOnOk>
          <input type="hidden" name="id" value={t.id} />
          <TaskFields t={t} />
        </ActionForm>
        <h3 className="mh">Delete</h3>
        <ActionForm action={deleteTodoAction} submitLabel="Delete task" submitClass="btn" testId={`delete-task-${t.id}`} resetOnOk={false} closeDialogOnOk>
          <input type="hidden" name="id" value={t.id} />
          <label className="confirm-row"><input type="checkbox" name="confirm" required /> Delete this task permanently.</label>
        </ActionForm>
      </MenuDialog>
    </div>
  )
}

export function DealTasks({ clientId, eventId, eventDate, tasks }: { clientId: string; eventId: string; eventDate: string | null; tasks: TodoRow[] }) {
  const groups = groupTasks(tasks, eventDate)
  const open = tasks.filter((t) => !t.done).length
  return (
    <section className="dtasks" data-admin-tasks>
      <div className="dsh">
        <h3>Tasks <span className="lbl">{open} open</span></h3>
        <SheetForm label="+ Task" title="New task" action={addTodoAction} testId="add-task" buttonClass="btn sm">
          <input type="hidden" name="client_id" value={clientId} />
          <input type="hidden" name="event_id" value={eventId} />
          <TaskFields />
        </SheetForm>
      </div>
      {groups.length ? groups.map((g) => (
        <div key={g.phase} data-admin-task-phase={g.phase}>
          <div className="ph2"><span className="disp">{g.label}</span><span className="lbl">{g.open} open</span></div>
          {g.tasks.map((t) => <TaskRow key={t.id} t={t} />)}
        </div>
      )) : <p className="note">No tasks yet. Add them with + Task; templates come with the Tasks page.</p>}
    </section>
  )
}
