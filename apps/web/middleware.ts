import { NextResponse, type NextRequest } from "next/server"
import { authenticate } from "@/lib/auth/guard"
import { getPublicBase, isSameOriginRequest } from "@/lib/auth/net"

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

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  const isApi = pathname.startsWith("/api/")

  // CSRF layer 1: unsafe methods must be same-origin (Origin / Sec-Fetch-Site / Referer).
  if (!SAFE_METHODS.has(req.method) && !isSameOriginRequest(req.method, req.headers)) {
    return json(403, "Cross-origin request rejected.")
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
    return res
  }

  if (!auth) return isApi ? json(401, "Authentication required.") : redirectTo(req, "/")
  if (isAdminPath(pathname) && auth.user.role !== "admin") return isApi ? json(403, "Admin access required.") : redirectTo(req, "/")

  return NextResponse.next()
}

export const config = {
  runtime: "nodejs",
  matcher: [
    // Skip build output and static image/font/css/js assets so the sign-in screen can load its logo and styles.
    "/((?!_next/static|_next/image|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|avif|woff2?|ttf|otf|css|js|map|txt|xml|webmanifest)$).*)",
  ],
}
