"use client"

export default function AdminPortalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <section className="card" role="alert">
      <h2>Couldn&apos;t load this page.</h2>
      <p className="note">The client portal database didn&apos;t answer. Nothing was changed.</p>
      <button type="button" className="btn" onClick={reset}>Try again</button>
    </section>
  )
}
