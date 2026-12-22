import { handle, noStoreJson } from "@/lib/auth/guard"
import { listFiles, userKeyFor } from "@/lib/server/project-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** File metadata only (path, text/blob, size); contents are fetched one by one from /file. */
export const GET = handle({ auth: "user" }, async ({ req, auth, params }) => {
  const files = await listFiles(userKeyFor(auth!.user.id, auth!.bypass), params.id, req.nextUrl.searchParams.get("prefix") || undefined)
  return noStoreJson({ files })
})
