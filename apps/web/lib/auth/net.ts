import { isIP } from "node:net"
import { timingSafeEqual } from "node:crypto"
import { getAuthConfig, getTrustProxy } from "./config"

/**
 * Network identity of a request: direct peer, client IP, public origin, loopback bypass.
 *
 * Why the custom server: Next.js fills x-forwarded-for/-proto/-host with `??=` from the socket
 * (see next/dist/server/base-server.js), so inside the app those headers cannot tell a direct
 * connection from a proxied one. server.mjs therefore records the *original* socket peer and
 * whether the client sent any forwarding header, in `x-cap-peer`, authenticated by a per-process
 * secret. Without that secret (e.g. on Vercel) the header is ignored and no bypass is possible.
 */

export const PEER_HEADER = "x-cap-peer"

/** Headers that mean "a proxy handled this request". Any one of them disables the localhost bypass. */
export const FORWARDING_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-forwarded-port",
  "x-forwarded-server",
  "x-real-ip",
  "forwarded",
  "via",
  "cf-connecting-ip",
  "cf-ray",
  "true-client-ip",
  "x-client-ip",
  "x-cluster-client-ip",
  "fastly-client-ip",
  "x-original-forwarded-for",
  "x-vercel-forwarded-for",
] as const

export interface PeerInfo {
  /** Direct socket peer, normalised. null when the custom server did not vouch for it. */
  ip: string | null
  /** True if the client's own request carried any forwarding header. */
  sawForwardingHeaders: boolean
  /** True/false when the custom server knows whether the socket is TLS; null otherwise. */
  tls: boolean | null
}

export function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null
  let s = raw.trim()
  if (!s) return null
  if (s.startsWith("[")) {
    const end = s.indexOf("]")
    if (end > 0) s = s.slice(1, end)
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(s)) {
    s = s.slice(0, s.lastIndexOf(":"))
  }
  const zone = s.indexOf("%")
  if (zone > 0) s = s.slice(0, zone)
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s)
  if (mapped) s = mapped[1]
  return isIP(s) ? s.toLowerCase() : null
}

export function isLoopbackIp(ip: string | null): boolean {
  if (!ip) return false
  if (ip === "::1") return true
  return isIP(ip) === 4 && ip.startsWith("127.")
}

export function readPeer(headers: Headers): PeerInfo {
  const none: PeerInfo = { ip: null, sawForwardingHeaders: true, tls: null }
  const secret = process.env.AUTH_INTERNAL_SECRET
  const raw = headers.get(PEER_HEADER)
  if (!secret || !raw) return none
  const parts = raw.split("|")
  if (parts.length !== 4) return none
  const [given, ip, fwd, tls] = parts
  const a = Buffer.from(given)
  const b = Buffer.from(secret)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return none
  return { ip: normalizeIp(ip), sawForwardingHeaders: fwd !== "0", tls: tls === "1" ? true : tls === "0" ? false : null }
}

function peerIsTrustedProxy(peer: PeerInfo): boolean {
  const t = getTrustProxy()
  if (t.mode === "none") return false
  if (t.mode === "all") return true
  if (!peer.ip) return false
  return t.list.check(peer.ip, isIP(peer.ip) === 6 ? "ipv6" : "ipv4")
}

function isTrustedHop(ip: string): boolean {
  const t = getTrustProxy()
  if (t.mode === "all") return true
  if (t.mode === "none") return false
  return t.list.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4")
}

/**
 * Real client IP, full and unanonymised. Forwarded headers are honoured only when the direct peer
 * is a trusted proxy (TRUST_PROXY). With a trusted-proxy list, X-Forwarded-For is walked right to
 * left, skipping trusted hops, so a client-injected leftmost entry cannot spoof its address.
 */
export function getClientIp(headers: Headers): string {
  const peer = readPeer(headers)
  if (!peerIsTrustedProxy(peer)) return peer.ip ?? "unknown"

  const t = getTrustProxy()
  const xff = (headers.get("x-forwarded-for") || "")
    .split(",")
    .map((s) => normalizeIp(s))
    .filter((s): s is string => !!s)

  if (t.mode === "list" && xff.length) {
    for (let i = xff.length - 1; i >= 0; i--) {
      if (!isTrustedHop(xff[i])) return xff[i]
    }
    return xff[0]
  }
  const real = normalizeIp(headers.get("x-real-ip"))
  if (real) return real
  if (xff.length) return xff[0]
  return peer.ip ?? "unknown"
}

export interface RequestOrigin {
  proto: "http" | "https"
  host: string
  origin: string
}

function firstToken(v: string | null): string {
  return (v || "").split(",")[0].trim()
}

/** Public origin as the client sees it. Forwarded proto/host are used only from a trusted proxy. */
export function getRequestOrigin(headers: Headers): RequestOrigin {
  const peer = readPeer(headers)
  let proto: "http" | "https" = peer.tls ? "https" : "http"
  let host = (headers.get("host") || "").trim()
  if (peerIsTrustedProxy(peer)) {
    const fp = firstToken(headers.get("x-forwarded-proto")).toLowerCase()
    if (fp === "https" || fp === "http") proto = fp
    const fh = firstToken(headers.get("x-forwarded-host"))
    if (fh && /^[a-z0-9.\-:\[\]]+$/i.test(fh)) host = fh
  }
  return { proto, host, origin: `${proto}://${host}` }
}

/** Origins that are legitimate for this deployment (CSRF check and WebAuthn expectedOrigin). */
export function getAllowedOrigins(headers: Headers): string[] {
  const cfg = getAuthConfig()
  const set = new Set<string>(cfg.origins)
  set.add(getRequestOrigin(headers).origin)
  return [...set]
}

/**
 * Absolute base for redirects (Next's middleware adapter rejects relative Location values).
 * Built from the validated public origin, never from a hard-coded host: forwarded host/proto only when
 * the peer is a trusted proxy, and AUTH_ORIGIN wins when the derived origin is not one of its entries.
 */
export function getPublicBase(headers: Headers): string {
  const derived = getRequestOrigin(headers).origin
  const cfg = getAuthConfig()
  const base = cfg.origins.length && !cfg.origins.includes(derived) ? cfg.origins[0] : derived
  try {
    return new URL(base).origin
  } catch {
    return "http://localhost"
  }
}

export function isSecureRequest(headers: Headers): boolean {
  const o = getRequestOrigin(headers)
  if (o.proto === "https") return true
  // AUTH_ORIGIN says the public address is https, so a request that arrives on that very host (e.g. through a
  // TLS-terminating proxy that was not declared in TRUST_PROXY) still gets a Secure cookie. A request on any
  // other host, such as http://192.168.x.x on the LAN, does not: a Secure cookie would be dropped there and the
  // login would silently fail.
  const cfg = getAuthConfig()
  if (cfg.origins.length === 0 || !cfg.origins.every((x) => x.startsWith("https://"))) return false
  return cfg.origins.some((x) => {
    try {
      return new URL(x).host.toLowerCase() === o.host.toLowerCase()
    } catch {
      return false
    }
  })
}

/** Human-readable reason a same-origin check failed, for the server terminal (never sent to the browser). */
export function explainOriginMismatch(method: string, pathname: string, headers: Headers): string {
  const seen = headers.get("origin") || headers.get("referer") || (headers.get("sec-fetch-site") ? `sec-fetch-site=${headers.get("sec-fetch-site")}` : "(no Origin header)")
  const allowed = getAllowedOrigins(headers)
  const peer = readPeer(headers)
  let hint = ""
  if (peer.sawForwardingHeaders && !peerIsTrustedProxy(peer)) {
    hint = " The request came through a proxy that is not trusted: set TRUST_PROXY to the proxy's address (e.g. TRUST_PROXY=127.0.0.1) and make it forward Host / X-Forwarded-Proto / X-Forwarded-Host."
  } else if (/^https?:\/\//.test(seen)) {
    hint = ` If ${new URL(seen).origin} is this server's real address, set AUTH_ORIGIN=${new URL(seen).origin} in caplayground.env.`
  }
  return `[auth] Rejected ${method} ${pathname}: browser origin ${seen} is not one of [${allowed.join(", ")}].${hint}`
}

/** WebAuthn relying-party settings, derived from env or, failing that, the request host. */
export function getRelyingParty(headers: Headers): { rpId: string; rpName: string; origins: string[] } {
  const cfg = getAuthConfig()
  const origins = cfg.origins.length ? cfg.origins : [getRequestOrigin(headers).origin]
  let rpId = cfg.rpId
  if (!rpId) {
    try {
      rpId = new URL(origins[0]).hostname
    } catch {
      rpId = ""
    }
  }
  return { rpId, rpName: cfg.rpName, origins }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

/**
 * CSRF layer 1 (every unsafe request): the browser-supplied Origin / Sec-Fetch-Site / Referer must be
 * same-origin. Requests carrying none of them (non-browser clients) are refused for unsafe methods.
 */
export function isSameOriginRequest(method: string, headers: Headers): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true
  const allowed = getAllowedOrigins(headers)
  const origin = headers.get("origin")
  if (origin && origin !== "null") return allowed.includes(origin.replace(/\/+$/, ""))
  const site = headers.get("sec-fetch-site")
  if (site) return site === "same-origin" || site === "none"
  const referer = headers.get("referer")
  if (referer) {
    try {
      return allowed.includes(new URL(referer).origin)
    } catch {
      return false
    }
  }
  return false
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"])

function hostnameOf(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase()
  if (h.startsWith("[")) {
    const end = h.indexOf("]")
    return end > 0 ? h.slice(0, end + 1) : h
  }
  return h.replace(/:\d+$/, "")
}

/**
 * Localhost bypass decision. All of these must hold:
 *  - AUTH_BYPASS_LOCALHOST is on (off by default, on with the Windows launcher: see config.ts)
 *  - the direct socket peer (vouched for by server.mjs) is a loopback address
 *  - the client's request carried no proxy/forwarding header at all
 *  - the Host header is a loopback name (stops DNS rebinding; AUTH_BYPASS_ANY_HOST=true lifts this)
 * A reverse proxy on the same machine fails the third condition only if it adds a forwarding header. One that adds none
 * cannot be told apart from a browser on the server, which is why the bypass is off by default.
 */
export function isLocalhostBypass(headers: Headers): boolean {
  const cfg = getAuthConfig()
  if (!cfg.bypassLocalhost) return false
  const peer = readPeer(headers)
  if (!peer.ip || !isLoopbackIp(peer.ip)) return false
  if (peer.sawForwardingHeaders) return false
  if (!cfg.bypassAnyHost && !LOOPBACK_HOSTS.has(hostnameOf(headers.get("host") || ""))) return false
  return true
}
