import { getAuthConfig } from "./config"
import { db } from "./db"

export const AUTH_EVENTS = [
  "login_success",
  "login_failure",
  "passkey_success",
  "passkey_failure",
  "passkey_registered",
  "passkey_deleted",
  "logout",
  "localhost_bypass",
  "user_created",
  "user_updated",
  "user_deleted",
  "group_changed",
  "download_denied",
] as const
export type AuthEvent = (typeof AUTH_EVENTS)[number]

export interface LogInput {
  event: AuthEvent
  username?: string | null
  attemptedUsername?: string | null
  userId?: string | null
  ip: string
  userAgent?: string | null
  /** Short reason/context. Never put passwords, hashes, tokens or WebAuthn material here. */
  detail?: string | null
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g
const clip = (v: string | null | undefined, n: number) => (v ? v.replace(CONTROL, " ").slice(0, n) : null)

let lastPrune = 0

/** Best-effort: a logging failure must never break the request being logged. */
export async function logAuthEvent(i: LogInput): Promise<void> {
  try {
    const { error } = await db()
      .from("auth_log")
      .insert({
        event: i.event,
        username: clip(i.username, 64),
        attempted_username: clip(i.attemptedUsername, 64),
        user_id: i.userId ?? null,
        ip: clip(i.ip, 64),
        user_agent: clip(i.userAgent, 300),
        detail: clip(i.detail, 300),
      })
    if (error) console.error("[auth] log insert failed:", error.message)
    void maybePrune()
  } catch (e) {
    console.error("[auth] log insert failed:", (e as Error).message)
  }
}

async function maybePrune() {
  const days = getAuthConfig().logRetentionDays
  if (days <= 0 || Date.now() - lastPrune < 3_600_000) return
  lastPrune = Date.now()
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString()
  const { error } = await db().from("auth_log").delete().lt("at", cutoff)
  if (error) console.error("[auth] log prune failed:", error.message)
}

// On globalThis: middleware and route handlers are bundled separately, each with its own module copy.
const g = globalThis as unknown as { __capBypassSeen?: Map<string, number> }
const bypassSeen = (g.__capBypassSeen ??= new Map<string, number>())

/** One `localhost_bypass` row per IP per window, not one per asset or video chunk. */
export async function logBypassOnce(ip: string, userAgent: string | null): Promise<void> {
  const windowMs = getAuthConfig().bypassLogWindowMs
  const now = Date.now()
  const last = bypassSeen.get(ip)
  if (last !== undefined && now - last < windowMs) return
  bypassSeen.set(ip, now)
  if (bypassSeen.size > 256) {
    for (const [k, t] of bypassSeen) if (now - t >= windowMs) bypassSeen.delete(k)
  }
  await logAuthEvent({ event: "localhost_bypass", username: "localhost", ip, userAgent, detail: "loopback peer, no forwarding headers" })
}

export interface LogFilters {
  event?: string
  username?: string
  ip?: string
  from?: string
  to?: string
  page?: number
  pageSize?: number
}

export interface LogRow {
  id: number
  at: string
  event: string
  username: string | null
  attempted_username: string | null
  user_id: string | null
  ip: string | null
  user_agent: string | null
  detail: string | null
}

function likeEscape(v: string): string {
  return v.replace(/[\\%_]/g, (c) => `\\${c}`).replace(/[,()]/g, " ")
}

export async function queryAuthLog(f: LogFilters): Promise<{ rows: LogRow[]; total: number; page: number; pageSize: number }> {
  const pageSize = Math.min(Math.max(f.pageSize || 50, 1), 200)
  const page = Math.max(f.page || 1, 1)
  let q = db().from("auth_log").select("*", { count: "exact" })
  if (f.event && (AUTH_EVENTS as readonly string[]).includes(f.event)) q = q.eq("event", f.event)
  if (f.username?.trim()) {
    const u = likeEscape(f.username.trim())
    q = q.or(`username.ilike.%${u}%,attempted_username.ilike.%${u}%`)
  }
  if (f.ip?.trim()) q = q.ilike("ip", `%${likeEscape(f.ip.trim())}%`)
  const from = f.from ? new Date(f.from) : null
  const to = f.to ? new Date(f.to) : null
  if (from && !Number.isNaN(from.getTime())) q = q.gte("at", from.toISOString())
  if (to && !Number.isNaN(to.getTime())) q = q.lte("at", to.toISOString())
  const res = await q
    .order("at", { ascending: false })
    .order("id", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1)
  if (res.error) {
    console.error("[auth] log query failed:", res.error.message)
    throw new Error("Database error.")
  }
  return { rows: (res.data || []) as LogRow[], total: res.count ?? 0, page, pageSize }
}
