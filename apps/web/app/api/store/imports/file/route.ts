import { fail, handle } from "@/lib/auth/guard"
import { openLibraryFile } from "@/lib/server/import-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "user" }, async ({ req }) => {
  const name = new URL(req.url).searchParams.get("name") || ""
  const f = await openLibraryFile(name)
  if (!f) return fail(404, "File not found.")
  return new Response(f.stream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(f.size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  })
})
