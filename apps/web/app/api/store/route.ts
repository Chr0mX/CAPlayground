import { handle, noStoreJson } from "@/lib/auth/guard"
import { maxFileBytes, storeRoot, userKeyFor } from "@/lib/server/project-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Tells the browser whether projects are stored on the server for this user. */
export const GET = handle({ auth: "user" }, async ({ auth }) => {
  const enabled = !!storeRoot()
  return noStoreJson({ enabled, userKey: enabled ? userKeyFor(auth!.user.id, auth!.bypass) : null, maxFileMB: Math.round(maxFileBytes() / 1048576) })
})
