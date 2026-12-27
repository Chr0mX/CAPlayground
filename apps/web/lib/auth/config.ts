import { BlockList, isIP } from "node:net"

/**
 * Every auth/proxy/WebAuthn setting, read lazily from the environment.
 * See apps/web/.env.example for the documented list.
 */

function readBool(name: string, fallback: boolean): boolean {
  const v = process.env[name]
  if (v === undefined || v.trim() === "") return fallback
  return /^(1|true|yes|on)$/i.test(v.trim())
}

function readInt(name: string, fallback: number, min = 0): number {
  const v = process.env[name]
  if (v === undefined || v.trim() === "") return fallback
  const n = Number.parseInt(v, 10)
  return Number.isFinite(n) && n >= min ? n : fallback
}

function readList(name: string): string[] {
  return (process.env[name] || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
}

export type TrustProxy =
  | { mode: "none" }
  | { mode: "all" }
  | { mode: "list"; list: BlockList }

let trustCache: { raw: string; value: TrustProxy } | null = null

/**
 * TRUST_PROXY:
 *   unset / false      -> never trust forwarding headers (default)
 *   true               -> trust them from any peer (only for platforms that overwrite them, e.g. Vercel)
 *   "127.0.0.1,10.0.0.0/8,::1" -> trust them only when the direct peer is in this list
 */
export function getTrustProxy(): TrustProxy {
  const raw = (process.env.TRUST_PROXY || "").trim()
  if (trustCache && trustCache.raw === raw) return trustCache.value
  let value: TrustProxy
  if (raw === "" || /^(0|false|no|off)$/i.test(raw)) {
    value = { mode: "none" }
  } else if (/^(1|true|yes|on)$/i.test(raw)) {
    value = { mode: "all" }
  } else {
    const list = new BlockList()
    for (const entry of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
      const [addr, prefix] = entry.split("/")
      const fam = isIP(addr)
      if (!fam) {
        console.error(`[auth] TRUST_PROXY: ignoring invalid entry "${entry}"`)
        continue
      }
      const family = fam === 6 ? "ipv6" : "ipv4"
      if (prefix === undefined) list.addAddress(addr, family)
      else {
        const p = Number.parseInt(prefix, 10)
        if (!Number.isInteger(p) || p < 0 || p > (fam === 6 ? 128 : 32)) {
          console.error(`[auth] TRUST_PROXY: ignoring invalid prefix in "${entry}"`)
          continue
        }
        list.addSubnet(addr, p, family)
      }
    }
    value = { mode: "list", list }
  }
  trustCache = { raw, value }
  return value
}

export type TagMatchMode = "any" | "all"

export function getAuthConfig() {
  const tagMatch: TagMatchMode = /^all$/i.test(process.env.DOWNLOAD_TAG_MATCH || "") ? "all" : "any"
  const rpId = (process.env.AUTH_RP_ID || "").trim()
  const origins = readList("AUTH_ORIGIN").map((o) => o.replace(/\/+$/, ""))
  // The Windows launcher (CAP_DESKTOP) starts a server for the person at that PC, unless the server is set up to be
  // reached from elsewhere.
  const desktop = readBool("CAP_DESKTOP", false) && !rpId && !origins.length && getTrustProxy().mode === "none"
  return {
    /**
     * Signs in whoever is at the server itself, without a password. Off unless asked for: a reverse proxy on the same
     * machine that adds no forwarding header looks exactly like a browser on it, and would sign in the whole world.
     */
    bypassLocalhost: readBool("AUTH_BYPASS_LOCALHOST", desktop),
    /** Extra safety: bypass only when the Host header is also a loopback name (blocks DNS rebinding). */
    bypassAnyHost: readBool("AUTH_BYPASS_ANY_HOST", false),
    bypassLogWindowMs: readInt("AUTH_BYPASS_LOG_WINDOW_MINUTES", 60, 1) * 60_000,

    rpId,
    rpName: (process.env.AUTH_RP_NAME || "").trim() || "CAPlayground",
    origins,

    sessionTtlMs: readInt("AUTH_SESSION_TTL_HOURS", 24 * 7, 1) * 3_600_000,
    /** Hard cap on a session's total life even if it is used every day (sessions slide forward while in use). */
    sessionMaxMs: readInt("AUTH_SESSION_MAX_DAYS", 30, 1) * 86_400_000,
    sessionCacheMs: readInt("AUTH_SESSION_CACHE_SECONDS", 0, 0) * 1000,

    logRetentionDays: readInt("AUTH_LOG_RETENTION_DAYS", 0, 0),

    /** Create an "admin" account with a random password (printed to the terminal) when no admin exists. */
    startupAdmin: readBool("AUTH_STARTUP_ADMIN", true),
    setupToken: (process.env.AUTH_SETUP_TOKEN || "").trim(),
    initialAdminUser: (process.env.INITIAL_ADMIN_USER || "").trim(),
    initialAdminPassword: process.env.INITIAL_ADMIN_PASSWORD || "",

    /** Download permission matching rule. One place, one switch: DOWNLOAD_TAG_MATCH=any|all. */
    tagMatch,

    passwordMinLength: readInt("AUTH_PASSWORD_MIN_LENGTH", 10, 8),

    rateLimit: {
      windowMs: readInt("AUTH_RATE_LIMIT_WINDOW_MINUTES", 15, 1) * 60_000,
      perIp: readInt("AUTH_RATE_LIMIT_PER_IP", 20, 1),
      perIpAndUser: readInt("AUTH_RATE_LIMIT_PER_IP_USER", 5, 1),
      perUser: readInt("AUTH_RATE_LIMIT_PER_USER", 40, 1),
    },
  }
}

export const SESSION_COOKIE = "caplayground_session"
