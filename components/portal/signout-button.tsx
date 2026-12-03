import { portalButtonClass } from "@/components/portal/portal-brand"

export function PortalSignOutButton() {
  return (
    <form method="post" action="/portal/auth/signout">
      <button type="submit" className={portalButtonClass} data-portal-signout="true">
        Sign out
      </button>
    </form>
  )
}
