import { toggleTodoAction } from "@/app/client/(authed)/actions"
import { SubmitButton } from "@/components/portal/submit-button"

/** Client-owned to-do checkbox: a tiny form posting to the toggle RPC. */
export function TodoCheck({ id, done, title }: { id: string; done: boolean; title: string }) {
  return (
    <form action={toggleTodoAction} style={{ display: "contents" }}>
      <input type="hidden" name="todo_id" value={id} />
      <SubmitButton className={`chk${done ? " on" : ""}`} aria-pressed={done} aria-label={`${done ? "Reopen" : "Mark done"}: ${title}`} data-portal-todo-toggle={id}>
        {done ? "✓" : ""}
      </SubmitButton>
    </form>
  )
}

export function MarkDoneButton({ id }: { id: string }) {
  return (
    <form action={toggleTodoAction}>
      <input type="hidden" name="todo_id" value={id} />
      <SubmitButton className="btn au" pendingLabel="Saving…" data-portal-next-done={id}>Mark done</SubmitButton>
    </form>
  )
}
