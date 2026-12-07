/** @vitest-environment happy-dom */

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
const refresh = vi.fn()
let pathname = "/admin"
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }), usePathname: () => pathname }))
vi.mock("@/app/admin/(authed)/(portal)/actions", () => ({}))

import { ActionButton, ActionForm, AdminFlash, AutoSelect, SheetForm } from "@/components/portal/admin/action-form"
import { AdminIconLink, AdminNav, adminNavKey } from "@/components/portal/admin/admin-nav"

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", "") }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open") }
})
beforeEach(() => { push.mockReset(); refresh.mockReset() })

describe("admin nav", () => {
  it("highlights the right section on both hosts", () => {
    expect(adminNavKey("/admin")).toBe("overview")
    expect(adminNavKey("/")).toBe("overview")
    expect(adminNavKey("/admin/events")).toBe("events")
    expect(adminNavKey("/todos")).toBe("todos")
    expect(adminNavKey("/admin/clients/abc/payments")).toBe("clients")
    expect(adminNavKey("/admin/inbox")).toBe("messages")
    expect(adminNavKey("/admin/settings")).toBe("settings")
    expect(adminNavKey("/calendar")).toBe("calendar")
    expect(adminNavKey("/admin/website")).toBe("")
  })
  it("renders the 6 top tabs in spec order with count badges (zero hidden), no <nav> element", () => {
    pathname = "/admin/payments"
    const counts = { deals: 19, tasks: 4, payments: 1, inbox: 0 }
    const { container, rerender } = render(<AdminNav counts={counts} />)
    const tabs = screen.getAllByRole("link")
    expect(tabs.map((a) => a.textContent)).toEqual(["Dashboard", "Deals19", "Tasks4", "Calendar", "Clients", "Payments1"])
    expect(screen.getByRole("link", { current: "page" })).toHaveTextContent("Payments")
    expect(container.querySelector("nav")).toBeNull()
    expect(screen.getByRole("navigation", { name: "Portal admin" })).toBeInTheDocument()
    expect(container.querySelector('[data-admin-nav-count="payments"]')).toHaveClass("bad")
    pathname = "/admin/clients/abc"
    rerender(<AdminNav counts={{ ...counts, deals: 0 }} />)
    expect(screen.getByRole("link", { current: "page" })).toHaveTextContent("Clients")
    expect(container.querySelector('[data-admin-nav-count="events"]')).toBeNull()
    rerender(<AdminNav counts={null} />)
    expect(container.querySelectorAll("[data-admin-nav-count]")).toHaveLength(0)
  })
  it("icon links light up on their page and carry a badge in the label", () => {
    pathname = "/admin/inbox"
    render(<><AdminIconLink navKey="messages" href="/admin/inbox" label="Inbox" badge={2}>i</AdminIconLink>
      <AdminIconLink navKey="settings" href="/admin/settings" label="Settings">s</AdminIconLink></>)
    expect(screen.getByRole("link", { name: "Inbox (2)" })).toHaveClass("on")
    expect(screen.getByRole("link", { name: "Settings" })).not.toHaveClass("on")
  })
})

describe("admin action widgets", () => {
  it("ActionForm shows success, resets, refreshes; shows errors", async () => {
    const action = vi.fn().mockResolvedValueOnce({ ok: true, message: "Invite sent." }).mockResolvedValueOnce({ ok: false, error: "Enter a valid email address." })
    const { container } = render(<ActionForm action={action} submitLabel="Send" testId="t"><input name="email" defaultValue="" /></ActionForm>)
    const input = container.querySelector("input")!
    fireEvent.change(input, { target: { value: "a@b.co" } })
    await act(async () => { fireEvent.submit(container.querySelector("form")!) })
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Invite sent."))
    expect(refresh).toHaveBeenCalled()
    expect((action.mock.calls[0][0] as FormData).get("email")).toBe("a@b.co")
    await act(async () => { fireEvent.submit(container.querySelector("form")!) })
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("valid email"))
  })

  it("SheetForm opens a dialog, closes on success and follows redirects", async () => {
    const action = vi.fn().mockResolvedValue({ ok: true, redirectTo: "/admin/clients/1" })
    render(<SheetForm label="+ New client" title="New client" action={action} testId="nc"><input name="name" defaultValue="Acme" /></SheetForm>)
    fireEvent.click(screen.getByRole("button", { name: "+ New client" }))
    const dialog = document.querySelector("dialog")!
    expect(dialog.hasAttribute("open")).toBe(true)
    await act(async () => { fireEvent.submit(dialog.querySelector("form")!) })
    await waitFor(() => expect(push).toHaveBeenCalledWith("/admin/clients/1"))
    expect(dialog.hasAttribute("open")).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "+ New client" }))
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(dialog.hasAttribute("open")).toBe(false)
  })

  it("ActionButton posts hidden fields; confirm can cancel; errors go to the title", async () => {
    const action = vi.fn().mockResolvedValue({ ok: false, error: "That item no longer exists." })
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    vi.stubGlobal("confirm", confirm)
    render(<ActionButton action={action} fields={{ id: "t1" }} confirmText="Delete?" ariaLabel="Delete">✕</ActionButton>)
    const btn = screen.getByRole("button", { name: "Delete" })
    await act(async () => { fireEvent.click(btn) })
    expect(action).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(btn) })
    await waitFor(() => expect(action).toHaveBeenCalledOnce())
    expect((action.mock.calls[0][0] as FormData).get("id")).toBe("t1")
    await waitFor(() => expect(btn).toHaveAttribute("title", "That item no longer exists."))
    vi.unstubAllGlobals()
  })

  it("redirect message carries to the destination page as a flash, then clears", async () => {
    window.sessionStorage.clear()
    pathname = "/admin/clients"
    const action = vi.fn().mockResolvedValue({ ok: true, message: "Invite sent to a@b.co.", redirectTo: "/admin/clients/9?x=1" })
    const { rerender } = render(<><AdminFlash /><SheetForm label="+ New account" title="New account" action={action} testId="na"><input name="name" defaultValue="Acme" /></SheetForm></>)
    await act(async () => { fireEvent.submit(document.querySelector("dialog form")!) })
    await waitFor(() => expect(push).toHaveBeenCalledWith("/admin/clients/9?x=1"))
    expect(document.querySelector("[data-admin-flash]")).toBeNull() // not on the source page
    pathname = "/clients/9" // admin.lupfr.com host: same page without the /admin prefix
    rerender(<AdminFlash />)
    expect(screen.getByRole("status")).toHaveTextContent("Invite sent to a@b.co.")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dismiss" })) })
    expect(document.querySelector("[data-admin-flash]")).toBeNull()
    window.sessionStorage.setItem("lupfr-admin-flash", JSON.stringify({ from: "/x", path: "/clients/9", message: "old" }))
    pathname = "/payments"
    rerender(<AdminFlash />)
    await waitFor(() => expect(window.sessionStorage.getItem("lupfr-admin-flash")).toBeNull())
    window.sessionStorage.setItem("lupfr-admin-flash", "{not json")
    rerender(<AdminFlash />)
    expect(document.querySelector("[data-admin-flash]")).toBeNull()
  })

  it("SheetForm keeps what was typed when the server refuses it, and clears a stale error on reopen", async () => {
    const action = vi.fn().mockResolvedValue({ ok: false, error: "Enter the contact's email to invite them to the portal." })
    render(<SheetForm label="+ New deal" title="New deal" action={action} testId="nd"><input name="name" defaultValue="" /></SheetForm>)
    fireEvent.click(screen.getByRole("button", { name: "+ New deal" }))
    const input = document.querySelector('dialog input[name="name"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: "Spring Formal" } })
    await act(async () => { fireEvent.submit(document.querySelector("dialog form")!) })
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("contact's email"))
    expect(input.value).toBe("Spring Formal")
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    fireEvent.click(screen.getByRole("button", { name: "+ New deal" }))
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("ActionButton showResult renders the outcome inline (Resend)", async () => {
    const action = vi.fn().mockResolvedValue({ ok: true, message: "Sign-in link sent to a@b.co." })
    render(<ActionButton action={action} fields={{ user_id: "u1" }} ariaLabel="Resend" showResult>Resend</ActionButton>)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Resend" })) })
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Sign-in link sent to a@b.co."))
  })

  it("AutoSelect saves on change", async () => {
    const action = vi.fn().mockResolvedValue({ ok: true })
    render(<AutoSelect action={action} fields={{ id: "d1" }} name="status" value="draft" options={[["draft", "Draft"], ["signed", "Signed"]]} ariaLabel="Status" />)
    const select = screen.getByRole("combobox", { name: "Status" }) as HTMLSelectElement
    const form = select.form!
    form.requestSubmit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    await act(async () => { fireEvent.change(select, { target: { value: "signed" } }) })
    await waitFor(() => expect(action).toHaveBeenCalledOnce())
    expect((action.mock.calls[0][0] as FormData).get("status")).toBe("signed")
  })
})
