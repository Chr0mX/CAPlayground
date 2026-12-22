import { handle, noStoreJson } from "@/lib/auth/guard"
import { listFiles, ownerKey } from "@/lib/server/project-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** File metadata only (path, text/blob, size); contents are fetched one by one from /file. */
export const GET = handle({ auth: "user" }, async ({ req, auth, params }) => {
  const files = await listFiles(await ownerKey(auth!), params.id, req.nextUrl.searchParams.get("prefix") || undefined)
  return noStoreJson({ files })
})
