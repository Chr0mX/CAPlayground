import { fail, handle } from "@/lib/auth/guard"
import { readLocalThumbnail } from "@/lib/server/local-wallpapers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Seen by whoever can see the card, like a community preview; downloading the wallpaper is what is restricted. */
export const GET = handle({ auth: "user" }, async ({ req }) => {
  const thumbnail = await readLocalThumbnail(req.nextUrl.searchParams.get("id") || "")
  if (!thumbnail) return fail(404, "No thumbnail.")
  const etag = `"${thumbnail.version}"`
  const headers = {
    ETag: etag,
    "Last-Modified": new Date(thumbnail.mtimeMs).toUTCString(),
    // The address carries the version, so what is at a current address never changes.
    "Cache-Control": req.nextUrl.searchParams.get("v") === thumbnail.version ? "private, max-age=31536000, immutable" : "private, no-cache",
    "X-Content-Type-Options": "nosniff",
  }
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers })
  return new Response(new Uint8Array(thumbnail.bytes), { headers: { ...headers, "Content-Type": thumbnail.type, "Content-Length": String(thumbnail.bytes.length) } })
})
