import { NextResponse } from "next/server"
import { authorizeDownload } from "@/lib/auth/downloads"
import { fail, handle } from "@/lib/auth/guard"
import { loadLibrary } from "@/lib/auth/library"
import { attachment } from "@/lib/server/attachment"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const PASS_THROUGH = ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]

/**
 * Authorised file download. The upstream body is piped straight through (never buffered), and `Range`
 * is forwarded, so 206 Partial Content, Content-Range and Accept-Ranges behave exactly as upstream.
 */
export const GET = handle({ auth: "user" }, async ({ req, auth }) => {
  const id = req.nextUrl.searchParams.get("id") || ""
  const lib = await loadLibrary()
  const item = lib.get(id)
  if (!item) return fail(404, "Item not found.")

  const denied = await authorizeDownload(auth!, item)
  if (denied) return denied

  const headers: Record<string, string> = { "Accept-Encoding": "identity" }
  const range = req.headers.get("range")
  if (range) headers["Range"] = range
  const ifRange = req.headers.get("if-range")
  if (ifRange) headers["If-Range"] = ifRange

  const upstream = await fetch(item.fileUrl, { headers, cache: "no-store", redirect: "error" })
  if (!upstream.ok && upstream.status !== 206 && upstream.status !== 304) return fail(502, "Upstream file is unavailable.")

  const out = new Headers()
  for (const h of PASS_THROUGH) {
    const v = upstream.headers.get(h)
    if (v) out.set(h, v)
  }
  if (!out.has("accept-ranges")) out.set("Accept-Ranges", "bytes")
  let base = new URL(item.fileUrl).pathname.split("/").pop() || "wallpaper.tendies"
  try {
    base = decodeURIComponent(base)
  } catch {} // a "%" in the list's file name that is not an escape
  out.set("Content-Disposition", attachment(base))
  out.set("Cache-Control", "private, no-store")
  out.set("X-Content-Type-Options", "nosniff")
  return new NextResponse(upstream.body, { status: upstream.status, headers: out })
})
