import { logAuthEvent } from "@/lib/auth/authlog"
import { handle, noStoreJson, readJson } from "@/lib/auth/guard"
import { deleteGroup, updateGroup } from "@/lib/auth/groups"

export const runtime = "nodejs"

export const PATCH = handle({ auth: "admin" }, async ({ req, auth, params, ip, userAgent }) => {
  const body = (await readJson(req)) as any
  await updateGroup(params.id, body)
  const parts = ["name", "description", "tags", "memberIds"].filter((k) => body[k] !== undefined)
  await logAuthEvent({
    event: "group_changed",
    username: auth!.user.username,
    userId: auth!.bypass ? null : auth!.user.id,
    ip,
    userAgent,
    detail: `updated group ${params.id}: ${parts.join(", ")}`,
  })
  return noStoreJson({ ok: true })
})

export const DELETE = handle({ auth: "admin" }, async ({ auth, params, ip, userAgent }) => {
  const name = await deleteGroup(params.id)
  await logAuthEvent({
    event: "group_changed",
    username: auth!.user.username,
    userId: auth!.bypass ? null : auth!.user.id,
    ip,
    userAgent,
    detail: `deleted group "${name}"`,
  })
  return noStoreJson({ ok: true })
})
