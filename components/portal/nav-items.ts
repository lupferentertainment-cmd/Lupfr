export const PORTAL_NAV = [
  { key: "overview", href: "/portal", label: "Overview", short: "Home" },
  { key: "events", href: "/portal/events", label: "Events", short: "Events" },
  { key: "todos", href: "/portal/todos", label: "To-dos", short: "To-dos" },
  { key: "documents", href: "/portal/documents", label: "Documents", short: "Docs" },
  { key: "payments", href: "/portal/payments", label: "Payments", short: "Pay" },
  { key: "messages", href: "/portal/messages", label: "Messages", short: "Inbox" },
] as const

export function activeNavKey(pathname: string): string {
  const match = [...PORTAL_NAV].reverse().find((n) => pathname === n.href || pathname.startsWith(`${n.href}/`))
  return match?.key ?? "overview"
}
