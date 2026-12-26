import { NextResponse, type NextRequest } from "next/server"
import { SESSION_COOKIE, getAuthConfig } from "./config"
import { AuthError } from "./db"
import { logBypassOnce } from "./authlog"
import { explainOriginMismatch, getClientIp, isLocalhostBypass, isSameOriginRequest, isSecureRequest, readPeer } from "./net"
import { resolveSession, safeEqual, type Role } from "./sessions"

export interface AuthContext {
  user: { id: string; username: string; role: Role }
  /** null for the localhost bypass, which has no session row. */
  sessionId: string | null
  csrfToken: string | null
  bypass: boolean
  ip: string
  userAgent: string | null
  /** Set when the session was just extended: the response should re-issue the cookie. */
  refreshCookie?: { token: string; maxAgeSec: number }
}

export const LOCAL_ADMIN = { id: "local-bypass", username: "localhost", role: "admin" as Role }

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(";")) {
    const i = part.indexOf("=")
    if (i < 0) continue
    const k = part.slice(0, i).trim()
    if (!k || k in out) continue
    const raw = part.slice(i + 1).trim()
    try {
      out[k] = decodeURIComponent(raw)
    } catch {
      out[k] = raw // not ours: any other app on this host name can set a cookie that is not percent-encoded
    }
  }
  return out
}

/**
 * The built-in HTTPS port (server-tls.mjs) has the same host name as the plain http one, and a browser does not let
 * http replace a Secure cookie: with one name for both, signing in over http would silently fail on a device that
 * had used https. A request through a TLS-terminating proxy is not affected and keeps the plain name.
 */
export function sessionCookieName(headers: Headers): string {
  return readPeer(headers).tls ? `__Secure-${SESSION_COOKIE}` : SESSION_COOKIE
}

/**
 * Resolve who is making this request: a real session cookie first, otherwise the localhost bypass.
 * `/?preview_auth=1` skips the bypass (but not a real session) so the signed-out page can be viewed locally.
 */
export async function authenticate(req: Request): Promise<AuthContext | null> {
  const headers = req.headers
  const ip = getClientIp(headers)
  const userAgent = headers.get("user-agent")
  const token = parseCookies(headers.get("cookie"))[sessionCookieName(headers)]

  if (token) {
    try {
      const s = await resolveSession(token)
      if (s) {
        return {
          user: s.user,
          sessionId: s.sessionId,
          csrfToken: s.csrfToken,
          bypass: false,
          ip,
          userAgent,
          refreshCookie: s.refreshed ? { token, maxAgeSec: Math.floor(getAuthConfig().sessionTtlMs / 1000) } : undefined,
        }
      }
    } catch (e) {
      console.error("[auth] session lookup failed:", (e as Error).message)
    }
  }

  if (isLocalhostBypass(headers)) {
    let preview = false
    try {
      const u = new URL(req.url)
      preview = u.pathname === "/" && u.searchParams.get("preview_auth") === "1"
    } catch {}
    if (!preview) {
      await logBypassOnce(ip, userAgent)
      return { user: LOCAL_ADMIN, sessionId: null, csrfToken: null, bypass: true, ip, userAgent }
    }
  }
  return null
}

export function setSessionCookie(res: NextResponse, req: Request, token: string, maxAgeSec: number) {
  res.cookies.set(sessionCookieName(req.headers), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(req.headers),
    path: "/",
    maxAge: maxAgeSec,
  })
}

export function clearSessionCookie(res: NextResponse, req: Request) {
  res.cookies.set(sessionCookieName(req.headers), "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(req.headers),
    path: "/",
    maxAge: 0,
  })
}

export function noStoreJson(data: unknown, init?: ResponseInit): NextResponse {
  const res = NextResponse.json(data, init)
  res.headers.set("Cache-Control", "no-store")
  return res
}

export function fail(status: number, message: string, extra?: Record<string, unknown>): NextResponse {
  return noStoreJson({ error: message, ...extra }, { status })
}

export interface HandlerCtx {
  req: NextRequest
  auth: AuthContext | null
  ip: string
  userAgent: string | null
  params: Record<string, string>
}

type Opts = { auth: "none" | "user" | "admin"; csrf?: boolean }
const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"])

/**
 * Route wrapper: authenticates, enforces role, enforces the per-session CSRF token on unsafe methods
 * (on top of the same-origin check the middleware already did), and maps AuthError to JSON.
 */
export function handle(opts: Opts, fn: (c: HandlerCtx) => Promise<Response>) {
  return async (req: NextRequest, routeCtx: { params: Promise<any> }): Promise<Response> => {
    try {
      const params: Record<string, string> = (await routeCtx?.params) ?? {}
      const ip = getClientIp(req.headers)
      const userAgent = req.headers.get("user-agent")
      // Same check as middleware.ts. The upload routes are left out of the middleware, so it has to be made here too.
      if (UNSAFE.has(req.method) && !isSameOriginRequest(req.method, req.headers)) {
        console.warn(explainOriginMismatch(req.method, new URL(req.url).pathname, req.headers))
        return fail(403, "Request blocked: this page's address does not match the server's settings.")
      }
      let auth: AuthContext | null = null
      if (opts.auth !== "none") {
        auth = await authenticate(req)
        if (!auth) return fail(401, "Authentication required.")
        if (opts.auth === "admin" && auth.user.role !== "admin") return fail(403, "Admin access required.")
        const needCsrf = opts.csrf !== false && UNSAFE.has(req.method)
        if (needCsrf && !auth.bypass) {
          const sent = req.headers.get("x-csrf-token") || ""
          if (!auth.csrfToken || !sent || !safeEqual(sent, auth.csrfToken)) return fail(403, "Invalid or missing CSRF token.")
        }
      }
      const res = await fn({ req, auth, ip, userAgent, params })
      // Where the middleware did not run, this is the request that extended the session.
      if (auth?.refreshCookie && res instanceof NextResponse) setSessionCookie(res, req, auth.refreshCookie.token, auth.refreshCookie.maxAgeSec)
      return res
    } catch (e) {
      if (e instanceof AuthError) return fail(e.status, e.message, e.extra)
      console.error("[auth] unhandled route error:", e)
      return fail(500, "Internal server error.")
    }
  }
}

/** The answer to a caller that has used up its guesses (see ratelimit.ts). */
export function tooManyAttempts(retryAfterSec: number): NextResponse {
  const res = fail(429, `Too many failed attempts. Try again in about ${Math.max(1, Math.ceil(retryAfterSec / 60))} minutes.`)
  res.headers.set("Retry-After", String(retryAfterSec))
  return res
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    const body = await req.json()
    if (body && typeof body === "object") return body as T
  } catch {}
  throw new AuthError(400, "Invalid JSON body.")
}

export function str(v: unknown, max = 256): string {
  return typeof v === "string" ? v.slice(0, max) : ""
}
