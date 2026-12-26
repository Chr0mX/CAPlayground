"use client"

import { useCallback, useEffect, useState } from "react"

/** Browser-side helpers for the local auth API. Server code lives in lib/auth/*. */

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export interface Me {
  user: { id: string; username: string; role: "admin" | "user" }
  bypass: boolean
  csrfToken: string | null
  tagMatch: "any" | "all"
}

let csrfToken: string | null | undefined

async function ensureCsrf() {
  if (csrfToken !== undefined) return
  const res = await fetch("/api/auth/me", { cache: "no-store" })
  // A failed look-up is asked again next time: remembering "no token" would get every later change refused.
  if (res.ok) csrfToken = ((await res.json()) as Me).csrfToken
}

/** Headers for hand-rolled unsafe fetches (binary bodies) that cannot go through api(). */
export async function csrfHeaders(): Promise<Record<string, string>> {
  await ensureCsrf()
  return csrfToken ? { "X-CSRF-Token": csrfToken } : {}
}

export function resetCsrf(token?: string | null) {
  csrfToken = token
}

/** JSON fetch that sends the per-session CSRF token on unsafe methods and throws ApiError on non-2xx. */
export async function api<T = any>(url: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = opts.method || "GET"
  const headers: Record<string, string> = {}
  if (opts.body !== undefined) headers["Content-Type"] = "application/json"
  if (method !== "GET") {
    await ensureCsrf()
    if (csrfToken) headers["X-CSRF-Token"] = csrfToken
  }
  const res = await fetch(url, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
  })
  let data: any = null
  try {
    data = await res.json()
  } catch {}
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`)
  return data as T
}

export function useMe() {
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Me>) : null))
      .then((m) => {
        if (!alive) return
        csrfToken = m?.csrfToken ?? null
        setMe(m)
      })
      .catch(() => {})
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [])
  return { me, loading }
}

export async function signOut() {
  try {
    await api("/api/auth/logout", { method: "POST" })
  } catch {}
  resetCsrf(undefined)
  window.location.assign("/")
}

export function useAsync<T>(fn: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string>("")
  const [loading, setLoading] = useState(true)
  const run = useCallback(async () => {
    setLoading(true)
    try {
      setData(await fn())
      setError("")
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    void run()
  }, [run])
  return { data, error, loading, reload: run, setData }
}
