export const PORTAL_NAV = [
  { key: "overview", href: "/client", label: "Overview", short: "Home" },
  { key: "events", href: "/client/events", label: "Events", short: "Events" },
  { key: "todos", href: "/client/todos", label: "To-dos", short: "To-dos" },
  { key: "documents", href: "/client/documents", label: "Documents", short: "Docs" },
  { key: "payments", href: "/client/payments", label: "Payments", short: "Pay" },
  { key: "messages", href: "/client/messages", label: "Messages", short: "Inbox" },
] as const

export function activeNavKey(pathname: string): string {
  const match = [...PORTAL_NAV].reverse().find((n) => pathname === n.href || pathname.startsWith(`${n.href}/`))
  return match?.key ?? "overview"
}
