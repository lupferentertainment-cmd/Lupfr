/** Client-safe path check (no server imports): is this a /client app page? */
export function isPortalPathname(pathname: string | null | undefined): boolean {
  if (typeof pathname !== "string") return false
  return pathname === "/client" || pathname.startsWith("/client/")
}

/** Public sign-in page for clients (footer + mobile menus link here). */
export const PORTAL_LOGIN_PATH = "/client/login" as const
