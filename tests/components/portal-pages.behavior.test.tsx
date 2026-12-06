/** @vitest-environment happy-dom */

import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"

vi.mock("@/app/client/(authed)/actions", () => ({
  requestServiceAction: vi.fn(),
  removeServiceRequestAction: vi.fn(),
  toggleTodoAction: vi.fn(),
  postMessageAction: vi.fn(),
  selectClientAction: vi.fn(),
}))

import { ServicesPicker } from "@/components/portal/services-picker"
import { Tracker, PlanHead } from "@/components/portal/tracker"
import { BrandMark } from "@/components/portal/brand-mark"
import type { ClientServiceRow } from "@/lib/portal/types"

const svc = (id: string, category: ClientServiceRow["category"], priced = true): ClientServiceRow => ({
  id,
  category,
  name: `Svc ${id}`,
  subtitle: "sub",
  sort: 1,
  tiers: (["starter", "elevated", "premium"] as const).map((tier) => ({
    tier,
    description: `${id} ${tier} desc`,
    ...(priced ? { price_label: `$${tier}` } : {}),
  })),
})

describe("portal Tracker", () => {
  it("renders 8 read-only steps with status labels and meter", () => {
    const steps = ["done", "doing", "todo", "todo", "todo", "todo", "todo", "todo"] as const
    render(
      <>
        <PlanHead steps={[...steps]} eyebrow="Planning" title="Where we're at." />
        <Tracker steps={[...steps]} />
      </>,
    )
    const items = screen.getAllByRole("listitem")
    expect(items).toHaveLength(8)
    expect(items[0]).toHaveAccessibleName("Inquiry: Done")
    expect(items[1]).toHaveAccessibleName("Proposal signed: In progress")
    expect(items[7]).toHaveAccessibleName("Recap & photos: Not started")
    expect(screen.queryAllByRole("button")).toHaveLength(0)
    expect(screen.getByText("1 done · 1 in progress")).toBeInTheDocument()
  })
})

describe("portal ServicesPicker", () => {
  const services = [svc("production", "core"), svc("media", "core"), svc("planning", "plan")]

  it("filters by category and switches tier (description, hidden tier input; never a price)", () => {
    const { container } = render(<ServicesPicker eventId="e1" services={services} requests={{}} />)
    expect(container.querySelectorAll("[data-portal-service]")).toHaveLength(2)
    const card = container.querySelector('[data-portal-service="media"]') as HTMLElement
    expect(within(card).getByText("media starter desc")).toBeInTheDocument()
    fireEvent.click(within(card).getByRole("button", { name: "Premium" }))
    expect(within(card).getByText("media premium desc")).toBeInTheDocument()
    // Even if a price slipped through, the card never renders one (owner, 2026-12-05).
    expect(within(card).queryByText("$premium")).toBeNull()
    expect(card.querySelector(".svp")).toBeNull()
    expect((card.querySelector('input[name="tier"]') as HTMLInputElement).value).toBe("premium")
    fireEvent.click(screen.getByRole("tab", { name: "Planning & creative" }))
    expect(container.querySelectorAll("[data-portal-service]")).toHaveLength(1)
  })

  it("requested service offers remove; another tier offers switch; confirmed cannot be removed", () => {
    const req = (status: "requested" | "confirmed") => ({
      id: "r1", event_id: "e1", service_id: "media", tier: "elevated" as const, status, created_at: "",
    })
    const { container, rerender } = render(<ServicesPicker eventId="e1" services={services} requests={{ media: req("requested") }} />)
    const card = () => container.querySelector('[data-portal-service="media"]') as HTMLElement
    expect(within(card()).getByRole("button", { name: /Requested — remove/ })).toBeInTheDocument()
    fireEvent.click(within(card()).getByRole("button", { name: "Starter" }))
    expect(within(card()).getByRole("button", { name: "Switch to Starter" })).toBeInTheDocument()
    rerender(<ServicesPicker eventId="e1" services={services} requests={{ media: req("confirmed") }} />)
    fireEvent.click(within(card()).getByRole("button", { name: "Elevated" }))
    expect(within(card()).queryByRole("button", { name: /remove/ })).toBeNull()
    expect(within(card()).getByText("✓ Confirmed")).toBeInTheDocument()
  })

  it("shows no price when the view stripped price labels", () => {
    const { container } = render(<ServicesPicker eventId="e1" services={[svc("media", "core", false)]} requests={{}} />)
    expect(container.querySelector(".svp")).toBeNull()
    expect(container.textContent).not.toContain("$")
  })
})

describe("portal BrandMark", () => {
  it("renders the wordmark with the slash accent, or Brand TBD", () => {
    const { container, rerender } = render(<BrandMark brand="OUT//SIDE" />)
    expect(container.textContent).toBe("OUT//SIDE")
    expect(container.querySelector(".bm i")?.textContent).toBe("//")
    rerender(<BrandMark brand="SKI//SIDE" />)
    expect(container.querySelectorAll(".bm i")).toHaveLength(2)
    rerender(<BrandMark brand={null} />)
    expect(container.textContent).toBe("Brand TBD")
  })
})
