import { getAuthConfig } from "./config"
import { db, isAuthStorageConfigured } from "./db"

/**
 * Brute-force protection backed by the auth log, so it holds across serverless instances and restarts.
 * Counts recent login_failure / passkey_failure rows (rows the limiter itself wrote, detail =
 * "rate_limited", are excluded so an attacker cannot extend a lockout just by continuing).
 * Three counters, any one tripping blocks the attempt:
 *   per IP                       - spraying many usernames from one address
 *   per IP + attempted username  - guessing one account from one address
 *   per attempted username       - distributed guessing (higher ceiling so it cannot easily lock a victim out)
 */
export const RATE_LIMITED_DETAIL = "rate_limited"

export async function checkLoginRateLimit(
  ip: string,
  usernameKey: string | null,
): Promise<{ limited: boolean; retryAfterSec: number }> {
  if (!isAuthStorageConfigured()) db() // throws the 503 "storage not configured" AuthError
  const cfg = getAuthConfig().rateLimit
  const since = new Date(Date.now() - cfg.windowMs).toISOString()
  const count = async (apply: (q: any) => any): Promise<number> => {
    let q = db()
      .from("auth_log")
      .select("id", { count: "exact", head: true })
      .in("event", ["login_failure", "passkey_failure"])
      .gte("at", since)
      .neq("detail", RATE_LIMITED_DETAIL)
    q = apply(q)
    const { count: n, error } = await q
    if (error) throw new Error(error.message)
    return n ?? 0
  }
  try {
    const known = ip !== "unknown"
    const [byIp, byIpUser, byUser] = await Promise.all([
      known ? count((q) => q.eq("ip", ip)) : Promise.resolve(0),
      known && usernameKey ? count((q) => q.eq("ip", ip).eq("attempted_username", usernameKey)) : Promise.resolve(0),
      usernameKey ? count((q) => q.eq("attempted_username", usernameKey)) : Promise.resolve(0),
    ])
    const limited = byIp >= cfg.perIp || byIpUser >= cfg.perIpAndUser || byUser >= cfg.perUser
    return { limited, retryAfterSec: Math.ceil(cfg.windowMs / 1000) }
  } catch (e) {
    // Fail closed: if the limiter cannot count, do not let unlimited guesses through.
    console.error("[auth] rate limit check failed:", (e as Error).message)
    return { limited: true, retryAfterSec: 60 }
  }
}
