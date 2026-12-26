import { createReadStream } from "node:fs"
import { Readable } from "node:stream"
import { authorizeDownload } from "@/lib/auth/downloads"
import { fail, handle } from "@/lib/auth/guard"
import { localLibraryItems } from "@/lib/auth/library"
import { attachment } from "@/lib/server/attachment"
import { findLocalWallpaper } from "@/lib/server/local-wallpapers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Authorised download of a Local wallpaper, under the same group rules as the community ones. Range supported. */
export const GET = handle({ auth: "user" }, async ({ req, auth }) => {
  const found = await findLocalWallpaper(req.nextUrl.searchParams.get("id") || "")
  if (!found) return fail(404, "Item not found.")
  const [item] = await localLibraryItems([found])
  const denied = await authorizeDownload(auth!, item)
  if (denied) return denied

  const etag = `"${found.size.toString(16)}-${Math.floor(found.mtimeMs).toString(16)}"`
  const headers: Record<string, string> = {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": attachment(found.fileName),
    "Accept-Ranges": "bytes",
    ETag: etag,
    "Last-Modified": new Date(found.mtimeMs).toUTCString(),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  }

  let start = 0
  let end = found.size - 1
  let status = 200
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "")
  const ifRange = req.headers.get("if-range")
  if (range && (range[1] || range[2]) && (!ifRange || ifRange === etag)) {
    if (range[1]) {
      start = Number(range[1])
      if (range[2]) end = Math.min(Number(range[2]), found.size - 1)
    } else start = Math.max(found.size - Number(range[2]), 0)
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${found.size}` } })
    status = 206
    headers["Content-Range"] = `bytes ${start}-${end}/${found.size}`
  }
  headers["Content-Length"] = String(end - start + 1)
  return new Response(Readable.toWeb(createReadStream(found.real, { start, end })) as unknown as ReadableStream<Uint8Array>, { status, headers })
})
