import type { NextResponse } from "next/server"
import { logAuthEvent } from "./authlog"
import { fail, type AuthContext } from "./guard"
import { getAllowedTags } from "./groups"
import type { LibraryItem } from "./library"
import { canDownloadItem } from "./permissions"

/**
 * Backend download authorisation shared by every download endpoint.
 * Returns null when allowed, or a 403 response after writing a `download_denied` auth-log row.
 */
export async function authorizeDownload(auth: AuthContext, item: LibraryItem): Promise<NextResponse | null> {
  const allowed = auth.user.role === "admin" || auth.bypass ? new Set<string>() : await getAllowedTags(auth.user.id)
  if (canDownloadItem(auth.user.role, item.tags, allowed)) return null
  await logAuthEvent({
    event: "download_denied",
    username: auth.user.username,
    userId: auth.bypass ? null : auth.user.id,
    ip: auth.ip,
    userAgent: auth.userAgent,
    detail: `item=${item.id} tags=[${item.tags.join(", ").slice(0, 150)}]`,
  })
  return fail(403, "You do not have permission to download this item.")
}
