import { NextResponse, type NextRequest } from "next/server"
import { authenticate, setSessionCookie } from "@/lib/auth/guard"
import { explainOriginMismatch, getPublicBase, isSameOriginRequest } from "@/lib/auth/net"

/**
 * Server-side gate for every page and API route. Nothing here proxies, buffers or rewrites response
 * bodies: it only decides allow / rewrite / redirect / reject, so Range, 206, Content-Range and
 * seeking on media and file responses are untouched. Authentication is a read-only lookup (the only
 * write is a throttled `last_seen_at` touch at most once per 5 minutes per session).
 */

/** Reachable without a session. Everything else requires one. */
const PUBLIC_EXACT = new Set([
  "/welcome",
  "/tos",
  "/privacy",
  "/api/auth/status",
  "/api/auth/setup",
  "/api/auth/login",
  "/api/auth/passkey/login/options",
  "/api/auth/passkey/login/verify",
])

/** Admin-only (also re-checked inside every handler). */
const isAdminPath = (p: string) => p === "/admin" || p.startsWith("/admin/") || p.startsWith("/api/admin/")

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

function json(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } })
}

/** Redirect to a path on the validated public origin (trusted-proxy aware), never a hard-coded host. */
function redirectTo(req: NextRequest, path: string) {
  const res = NextResponse.redirect(new URL(path, getPublicBase(req.headers)), 307)
  res.headers.set("Cache-Control", "no-store")
  return res
}

const gm = globalThis as unknown as { __capOriginLogged?: Set<string> }

/** One terminal line per distinct mismatch, so a misconfigured proxy is diagnosable without flooding the log. */
function logOriginMismatchOnce(req: NextRequest) {
  const seen = (gm.__capOriginLogged ??= new Set<string>())
  const key = `${req.headers.get("origin") ?? ""}|${req.headers.get("host") ?? ""}`
  if (seen.has(key) || seen.size > 50) return
  seen.add(key)
  console.warn(explainOriginMismatch(req.method, req.nextUrl.pathname, req.headers))
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  const isApi = pathname.startsWith("/api/")

  // CSRF layer 1: unsafe methods must be same-origin (Origin / Sec-Fetch-Site / Referer).
  if (!SAFE_METHODS.has(req.method) && !isSameOriginRequest(req.method, req.headers)) {
    logOriginMismatchOnce(req)
    return json(403, "Request blocked: this page's address does not match the server's settings. The administrator can find the reason in the server terminal (AUTH_ORIGIN / TRUST_PROXY).")
  }

  if (PUBLIC_EXACT.has(pathname) || pathname.startsWith("/api/auth/passkey/login/")) {
    if (pathname === "/welcome") {
      const auth = await authenticate(req)
      if (auth) return redirectTo(req, "/")
    }
    return NextResponse.next()
  }

  const auth = await authenticate(req)

  if (pathname === "/") {
    if (!auth) {
      // Replace the whole page with the entry screen. The app's own HTML is never rendered.
      const res = NextResponse.rewrite(new URL("/welcome", req.url))
      res.headers.set("Cache-Control", "no-store")
      return res
    }
    const res = NextResponse.next()
    res.headers.set("Cache-Control", "private, no-store")
    if (auth.refreshCookie) setSessionCookie(res, req, auth.refreshCookie.token, auth.refreshCookie.maxAgeSec)
    return res
  }

  if (!auth) return isApi ? json(401, "Authentication required.") : redirectTo(req, "/")
  if (isAdminPath(pathname) && auth.user.role !== "admin") return isApi ? json(403, "Admin access required.") : redirectTo(req, "/")

  const res = NextResponse.next()
  if (auth.refreshCookie) setSessionCookie(res, req, auth.refreshCookie.token, auth.refreshCookie.maxAgeSec)
  return res
}

export const config = {
  runtime: "nodejs",
  matcher: [
    // Skip build output and static image/font/css/js assets so the sign-in screen can load its logo and styles.
    // The two file uploads are skipped too: Next.js copies a request body for the middleware and hands it on without
    // waiting for all of it, which cut uploads short (and at 10 MB at the latest). Their handlers make the same checks
    // themselves (handle() in lib/auth/guard.ts).
    "/((?!_next/static|_next/image|api/store/user-imports$|api/store/projects/[^/]+/file$|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|avif|woff2?|ttf|otf|css|js|map|txt|xml|webmanifest)$).*)",
  ],
}
