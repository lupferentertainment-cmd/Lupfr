/** Client-safe path check (no server imports): is this a /portal app page? */
export function isPortalPathname(pathname: string | null | undefined): boolean {
  if (typeof pathname !== "string") return false
  return pathname === "/portal" || pathname.startsWith("/portal/")
}
