import { authorizeDownload } from "@/lib/auth/downloads"
import { fail, handle } from "@/lib/auth/guard"
import { localLibraryItems } from "@/lib/auth/library"
import { attachment } from "@/lib/server/attachment"
import { LIBRARY_EXT, openLibraryFile, safeFileName } from "@/lib/server/import-store"
import { localId } from "@/lib/server/local-wallpapers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "user" }, async ({ req, auth }) => {
  const name = safeFileName(new URL(req.url).searchParams.get("name") || "", LIBRARY_EXT)
  const [item] = await localLibraryItems([{ id: localId(name), name }])
  const denied = await authorizeDownload(auth!, item)
  if (denied) return denied
  const f = await openLibraryFile(name)
  if (!f) return fail(404, "File not found.")
  return new Response(f.stream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(f.size),
      "Content-Disposition": attachment(name),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  })
})
