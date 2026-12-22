import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { getAuthConfig } from "./config"
import { db, unwrap } from "./db"

export type Role = "admin" | "user"

export interface SessionUser {
  id: string
  username: string
  role: Role
}

export interface ResolvedSession {
  sessionId: string
  csrfToken: string
  user: SessionUser
  /** True when this request extended the session; the caller refreshes the cookie so browser and server agree. */
  refreshed?: boolean
}

export interface SessionInfo {
  id: string
  created_at: string
  last_seen_at: string
  expires_at: string
  ip: string | null
  user_agent: string | null
}

const TOUCH_INTERVAL_MS = 5 * 60_000

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export async function createSession(userId: string, ip: string, userAgent: string | null) {
  const token = randomBytes(32).toString("base64url")
  const csrf = randomBytes(24).toString("base64url")
  const ttl = getAuthConfig().sessionTtlMs
  const expiresAt = new Date(Date.now() + ttl)
  const res = await db()
    .from("auth_sessions")
    .insert({
      user_id: userId,
      token_hash: hashToken(token),
      csrf_token: csrf,
      expires_at: expiresAt.toISOString(),
      ip: ip.slice(0, 64),
      user_agent: userAgent?.slice(0, 300) ?? null,
    })
    .select("id")
    .single()
  const row = unwrap(res, "create session") as { id: string }
  return { token, csrf, sessionId: row.id, maxAgeSec: Math.floor(ttl / 1000) }
}

// On globalThis so middleware and route handlers (separate bundles) share one cache and one clearSessionCache().
const g = globalThis as unknown as { __capSessionCache?: Map<string, { at: number; value: ResolvedSession | null }> }
const cache = (g.__capSessionCache ??= new Map())

/** Drop every cached entry; called after any revoke so this instance never serves a stale session. */
export function clearSessionCache() {
  cache.clear()
}

export async function resolveSession(token: string): Promise<ResolvedSession | null> {
  if (!token || token.length > 200) return null
  const key = hashToken(token)
  const ttl = getAuthConfig().sessionCacheMs
  if (ttl > 0) {
    const hit = cache.get(key)
    if (hit && Date.now() - hit.at < ttl) return hit.value
  }

  const res = await db()
    .from("auth_sessions")
    .select("id, csrf_token, created_at, expires_at, last_seen_at, user:auth_users!inner(id, username, role, disabled)")
    .eq("token_hash", key)
    .maybeSingle()
  const row = unwrap(res, "resolve session") as any
  let value: ResolvedSession | null = null
  if (row) {
    const user = Array.isArray(row.user) ? row.user[0] : row.user
    const cfg = getAuthConfig()
    const now = Date.now()
    const hardLimit = new Date(row.created_at).getTime() + cfg.sessionMaxMs
    const expired = new Date(row.expires_at).getTime() <= now || hardLimit <= now
    if (user && !user.disabled && !expired) {
      value = { sessionId: row.id, csrfToken: row.csrf_token, user: { id: user.id, username: user.username, role: user.role } }
      if (now - new Date(row.last_seen_at).getTime() > TOUCH_INTERVAL_MS) {
        // Throttled: at most one write per session per 5 minutes, never per request or per byte range.
        // Active sessions slide forward (up to the hard cap), so an editor left open all day is not cut off.
        const expiresAt = new Date(Math.min(now + cfg.sessionTtlMs, hardLimit)).toISOString()
        await db().from("auth_sessions").update({ last_seen_at: new Date(now).toISOString(), expires_at: expiresAt }).eq("id", row.id)
        value.refreshed = true
      }
    }
  }
  if (ttl > 0) {
    if (cache.size > 500) cache.clear()
    cache.set(key, { at: Date.now(), value: value ? { ...value, refreshed: undefined } : null })
  }
  return value
}

export async function revokeSessionByToken(token: string) {
  await db().from("auth_sessions").delete().eq("token_hash", hashToken(token))
  clearSessionCache()
}

/** Immediately invalidates sessions: all of a user's, or all except `exceptSessionId`. */
export async function revokeUserSessions(userId: string, exceptSessionId?: string) {
  let q = db().from("auth_sessions").delete().eq("user_id", userId)
  if (exceptSessionId) q = q.neq("id", exceptSessionId)
  const { error } = await q
  if (error) throw new Error(error.message)
  clearSessionCache()
}

export async function purgeExpiredSessions() {
  await db().from("auth_sessions").delete().lt("expires_at", new Date().toISOString())
}

/** The user's live sessions, most recently used first (never exposes tokens or hashes). */
export async function listUserSessions(userId: string): Promise<SessionInfo[]> {
  const res = await db()
    .from("auth_sessions")
    .select("id, created_at, last_seen_at, expires_at, ip, user_agent")
    .eq("user_id", userId)
    .gt("expires_at", new Date().toISOString())
    .order("last_seen_at", { ascending: false })
  return unwrap(res, "list sessions") as SessionInfo[]
}

/** Revokes one of the user's own sessions. Returns false if it did not exist or belongs to someone else. */
export async function revokeSessionById(userId: string, sessionId: string): Promise<boolean> {
  const res = await db().from("auth_sessions").delete().eq("id", sessionId).eq("user_id", userId).select("id")
  const rows = unwrap(res, "revoke session") as unknown[]
  clearSessionCache()
  return rows.length > 0
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
