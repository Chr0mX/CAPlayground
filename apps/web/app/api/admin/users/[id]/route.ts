import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson, readJson } from "@/lib/auth/guard"
import { deleteUser, getUser, setUserGroups, updateUser } from "@/lib/auth/users"

export const runtime = "nodejs"

export const PATCH = handle({ auth: "admin" }, async ({ req, auth, params, ip, userAgent }) => {
  const body = (await readJson(req)) as any
  const target = await getUser(params.id)
  if (!target) throw new AuthError(404, "User not found.")
  if (body.disabled === true && target.id === auth!.user.id) throw new AuthError(409, "You cannot disable your own account.")

  const actor = { username: auth!.user.username, userId: auth!.bypass ? null : auth!.user.id, ip, userAgent }
  const changes: string[] = []

  if (body.role !== undefined || body.disabled !== undefined) {
    const { before, after } = await updateUser(params.id, {
      role: body.role,
      disabled: typeof body.disabled === "boolean" ? body.disabled : undefined,
    })
    if (before.role !== after.role) changes.push(`role ${before.role}->${after.role}`)
    if (before.disabled !== after.disabled) changes.push(after.disabled ? "disabled (sessions revoked)" : "enabled")
  }
  if (Array.isArray(body.groupIds)) {
    await setUserGroups(params.id, body.groupIds.filter((x: unknown): x is string => typeof x === "string"))
    await logAuthEvent({ event: "group_changed", ...actor, detail: `memberships of "${target.username}" set (${body.groupIds.length} groups)` })
  }
  if (changes.length) await logAuthEvent({ event: "user_updated", ...actor, detail: `"${target.username}": ${changes.join(", ")}` })
  return noStoreJson({ ok: true })
})

export const DELETE = handle({ auth: "admin" }, async ({ auth, params, ip, userAgent }) => {
  if (params.id === auth!.user.id) throw new AuthError(409, "You cannot delete your own account.")
  const user = await deleteUser(params.id)
  await logAuthEvent({
    event: "user_deleted",
    username: auth!.user.username,
    userId: auth!.bypass ? null : auth!.user.id,
    ip,
    userAgent,
    detail: `deleted "${user.username}"; sessions revoked`,
  })
  return noStoreJson({ ok: true })
})
