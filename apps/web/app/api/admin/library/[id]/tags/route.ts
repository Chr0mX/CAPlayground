import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson, readJson } from "@/lib/auth/guard"
import { setItemTags } from "@/lib/auth/groups"
import { normalizeTags } from "@/lib/auth/permissions"

export const runtime = "nodejs"

/** Replace the admin-assigned tags of one library item (derived source:/creator: tags are not editable). */
export const PUT = handle({ auth: "admin" }, async ({ req, auth, params, ip, userAgent }) => {
  const body = (await readJson(req)) as any
  if (!Array.isArray(body.tags)) throw new AuthError(400, "tags must be an array.")
  const tags = normalizeTags(body.tags).filter((t) => !t.startsWith("source:") && !t.startsWith("creator:"))
  await setItemTags(params.id.slice(0, 64), tags)
  await logAuthEvent({
    event: "group_changed",
    username: auth!.user.username,
    userId: auth!.bypass ? null : auth!.user.id,
    ip,
    userAgent,
    detail: `item ${params.id} tags set: ${tags.join(", ") || "(none)"}`,
  })
  return noStoreJson({ ok: true, tags })
})
