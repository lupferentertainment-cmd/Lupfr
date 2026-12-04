/** @vitest-environment happy-dom */

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
const refresh = vi.fn()
let pathname = "/admin"
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }), usePathname: () => pathname }))
vi.mock("@/app/admin/(authed)/(portal)/actions", () => ({}))

import { ActionButton, ActionForm, AutoSelect, SheetForm } from "@/components/portal/admin/action-form"
import { AdminCrumb, AdminNav, adminNavKey } from "@/components/portal/admin/admin-nav"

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
    expect(adminNavKey("/admin/settings")).toBe("")
  })
  it("renders 6 tabs, crumbs per page", () => {
    pathname = "/admin/payments"
    const { rerender } = render(<><AdminNav /><AdminCrumb /></>)
    expect(screen.getAllByRole("link").filter((a) => a.closest("nav"))).toHaveLength(6)
    expect(screen.getByRole("link", { current: "page" })).toHaveTextContent("Payments")
    expect(screen.getByText("Payments", { selector: "b" })).toBeInTheDocument()
    pathname = "/admin/clients/abc"
    rerender(<><AdminNav /><AdminCrumb /></>)
    expect(screen.getByText("Client", { selector: "b" })).toBeInTheDocument()
    pathname = "/admin"
    rerender(<AdminCrumb />)
    expect(screen.getByText("Dashboard", { selector: "b" })).toBeInTheDocument()
    pathname = "/admin/settings"
    rerender(<AdminCrumb />)
    expect(screen.getByText("Settings", { selector: "b" })).toBeInTheDocument()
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
