import { handle, noStoreJson } from "@/lib/auth/guard"
import { listLibrary } from "@/lib/server/import-store"
import { ownerKey } from "@/lib/server/project-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** The read-only .tendies / .ca library folder (<root>/imports). */
export const GET = handle({ auth: "user" }, async ({ auth }) => {
  await ownerKey(auth!)
  return noStoreJson({ files: await listLibrary() })
})
