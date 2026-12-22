import { getAuthConfig } from "@/lib/auth/config"
import { getAllowedTags } from "@/lib/auth/groups"
import { handle, noStoreJson } from "@/lib/auth/guard"
import { loadLibrary } from "@/lib/auth/library"
import { canDownloadItem } from "@/lib/auth/permissions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Which wallpapers the current user may download. The UI uses this only to disable buttons; the file route enforces it. */
export const GET = handle({ auth: "user" }, async ({ auth }) => {
  const mode = getAuthConfig().tagMatch
  if (auth!.user.role === "admin") return noStoreJson({ all: true, allowedIds: [], tagMatch: mode })
  const allowed = auth!.bypass ? new Set<string>() : await getAllowedTags(auth!.user.id)
  if (allowed.size === 0) return noStoreJson({ all: false, allowedIds: [], tagMatch: mode })
  const lib = await loadLibrary()
  const allowedIds = [...lib.values()].filter((i) => canDownloadItem("user", i.tags, allowed, mode)).map((i) => i.id)
  return noStoreJson({ all: false, allowedIds, tagMatch: mode })
})
