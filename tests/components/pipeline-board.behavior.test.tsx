/** @vitest-environment happy-dom */

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { refresh, setEventStageAction, setDealArchivedAction } = vi.hoisted(() => ({
  refresh: vi.fn(), setEventStageAction: vi.fn(), setDealArchivedAction: vi.fn(),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }), usePathname: () => "/admin" }))
vi.mock("@/app/admin/(authed)/(portal)/actions", () => ({ setEventStageAction, setDealArchivedAction }))

import { PipelineBoard, type BoardCol, type BoardTile } from "@/components/portal/admin/pipeline-board"

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", "") }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open") }
})
beforeEach(() => {
  refresh.mockReset()
  setEventStageAction.mockReset().mockResolvedValue({ ok: true })
  setDealArchivedAction.mockReset().mockResolvedValue({ ok: true, message: "Archived" })
})

const tile = (o: Partial<BoardTile>): BoardTile => ({
  id: "d1", stage: "lead", href: "/admin/clients/c/events?event=d1", brand: null, when: "Jan 23", hot: false, stale: false,
  client: "Acme", name: "Spring Gala", value: 5000, status: { label: "No budget", tone: "" }, ...o,
})
const cols = (tiles: BoardTile[]): BoardCol[] => (["lead", "quoting", "sent", "signed"] as const).map((stage) => ({
  stage, label: stage[0].toUpperCase() + stage.slice(1), tiles: tiles.filter((t) => t.stage === stage),
}))
const col = (stage: string) => document.querySelector(`[data-admin-col="${stage}"]`) as HTMLElement
const fd = (call: unknown[]) => Object.fromEntries((call[0] as FormData).entries())
/** Which column holds the tile (null = not on the board). */
const where = (id: string) => document.querySelector(`[data-admin-deal="${id}"]`)?.closest("[data-admin-col]")?.getAttribute("data-admin-col") ?? null

describe("pipeline board (drag, stage menu, undo, archive)", () => {
  it("stage menu moves a tile, saves, and Undo puts it back", async () => {
    render(<PipelineBoard columns={cols([tile({})])} />)
    fireEvent.click(screen.getByRole("button", { name: /move or archive: acme/i }))
    expect(screen.queryByRole("button", { name: "Move to Lead" })).toBeNull() // current stage not offered
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Move to Quoting" })) })
    await waitFor(() => expect(setEventStageAction).toHaveBeenCalledTimes(1))
    expect(fd(setEventStageAction.mock.calls[0])).toEqual({ event_id: "d1", stage: "quoting" })
    expect(where("d1")).toBe("quoting")
    expect(within(col("quoting")).getAllByText("$5,000").length).toBe(2) // column total follows the move (total + tile)
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Acme moved to Quoting"))
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Undo" })) })
    await waitFor(() => expect(setEventStageAction).toHaveBeenCalledTimes(2))
    expect(fd(setEventStageAction.mock.calls[1])).toEqual({ event_id: "d1", stage: "lead" })
    expect(where("d1")).toBe("lead")
    expect(refresh).toHaveBeenCalled()
  })

  it("drag and drop between columns saves the new stage", async () => {
    render(<PipelineBoard columns={cols([tile({})])} />)
    const data = new Map<string, string>()
    const dataTransfer = {
      setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? "",
      get types() { return [...data.keys()] }, effectAllowed: "", dropEffect: "",
    }
    fireEvent.dragStart(document.querySelector(`[data-admin-deal="d1"] a`)!, { dataTransfer })
    fireEvent.dragOver(col("signed"), { dataTransfer })
    expect(col("signed").className).toContain("over")
    await act(async () => { fireEvent.drop(col("signed"), { dataTransfer }) })
    await waitFor(() => expect(setEventStageAction).toHaveBeenCalledTimes(1))
    expect(fd(setEventStageAction.mock.calls[0])).toEqual({ event_id: "d1", stage: "signed" })
    expect(where("d1")).toBe("signed")
  })

  it("a refused save rolls the tile back and shows the error", async () => {
    setEventStageAction.mockResolvedValueOnce({ ok: false, error: "Your admin session has expired. Sign in again." })
    render(<PipelineBoard columns={cols([tile({})])} />)
    fireEvent.click(screen.getByRole("button", { name: /move or archive/i }))
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Move to Sent" })) })
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("session has expired"))
    expect(where("d1")).toBe("lead")
    expect(refresh).not.toHaveBeenCalled()
  })

  it("Archive (lost) removes the tile and can be undone", async () => {
    render(<PipelineBoard columns={cols([tile({}), tile({ id: "d2", client: "Bay Club", stage: "sent" })])} />)
    fireEvent.click(screen.getByRole("button", { name: /move or archive: acme/i }))
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Archive (lost)" })) })
    await waitFor(() => expect(setDealArchivedAction).toHaveBeenCalledTimes(1))
    expect(fd(setDealArchivedAction.mock.calls[0])).toEqual({ event_id: "d1", archived: "1" })
    expect(where("d1")).toBeNull()
    expect(where("d2")).toBe("sent")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Undo" })) })
    await waitFor(() => expect(setDealArchivedAction).toHaveBeenCalledTimes(2))
    expect(fd(setDealArchivedAction.mock.calls[1])).toEqual({ event_id: "d1", archived: "0" })
  })

  it("stale deals show their date flagged; empty columns say so", () => {
    render(<PipelineBoard columns={cols([tile({ stale: true, when: "Nov 1", status: { label: "Past date", tone: "bad" } })])} />)
    const when = screen.getByText("Nov 1")
    expect(when.className).toContain("late")
    expect(when).toHaveAttribute("data-admin-stale", "true")
    expect(within(col("signed")).getByText("No deals")).toBeInTheDocument()
  })
})
