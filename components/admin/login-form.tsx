"use client"

import { FormEvent, useState } from "react"
import { useRouter } from "next/navigation"

export function AdminLoginForm({ totpRequired = false }: { totpRequired?: boolean }) {
  const router = useRouter()
  const [username, setUsername] = useState("will@lupfr.com")
  const [password, setPassword] = useState("")
  const [code, setCode] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError(null)
    try {
      const res = await fetch("/admin/api/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(totpRequired ? { username, password, code } : { username, password }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? "Sign-in failed.")
        return
      }
      router.replace("/admin")
      router.refresh()
    } catch {
      setError("Sign-in failed.")
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-8 space-y-4" data-testid="admin-login-form">
      <label className="block text-sm">
        <span className="text-zinc-400">Username</span>
        <input
          name="username"
          type="email"
          autoComplete="username"
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="mt-1 w-full rounded-sm border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 outline-none focus:border-amber-500/60"
        />
      </label>
      <label className="block text-sm">
        <span className="text-zinc-400">Password</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full rounded-sm border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 outline-none focus:border-amber-500/60"
        />
      </label>
      {totpRequired ? (
        <label className="block text-sm">
          <span className="text-zinc-400">Authenticator code</span>
          <input
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="mt-1 w-full rounded-sm border border-zinc-700 bg-zinc-950 px-3 py-2 text-base tracking-[0.3em] text-zinc-100 outline-none focus:border-amber-500/60"
          />
        </label>
      ) : null}
      {error ? (
        <p className="text-sm text-red-400" role="alert">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-sm bg-[#F3EFE6] px-4 py-2.5 font-condensed text-sm font-bold uppercase tracking-wider text-zinc-950 shadow-none transition-colors hover:bg-[#FDF6E8] disabled:opacity-60"
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  )
}
