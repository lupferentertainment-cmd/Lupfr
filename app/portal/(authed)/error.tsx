"use client"

/** Portal page failed to load (e.g. Supabase unreachable). No details are shown to clients. */
export default function PortalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="card" role="alert" style={{ textAlign: "center" }}>
      <h3>Something went wrong loading this page.</h3>
      <p style={{ color: "var(--mute)" }}>Please try again. If it keeps happening, email events@lupfr.com.</p>
      <button type="button" className="btn" onClick={reset}>Try again</button>
    </div>
  )
}
