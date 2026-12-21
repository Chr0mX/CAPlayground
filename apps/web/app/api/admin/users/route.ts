import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson, readJson, str } from "@/lib/auth/guard"
import { listGroups } from "@/lib/auth/groups"
import { createUser, listUsers } from "@/lib/auth/users"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "admin" }, async () => {
  const [users, groups] = await Promise.all([listUsers(), listGroups()])
  return noStoreJson({ users, groups: groups.map((g) => ({ id: g.id, name: g.name })) })
})

export const POST = handle({ auth: "admin" }, async ({ req, auth, ip, userAgent }) => {
  const body = (await readJson(req)) as any
  const role = body.role === "admin" ? "admin" : body.role === "user" ? "user" : null
  if (!role) throw new AuthError(400, "Role must be admin or user.")
  const groupIds = Array.isArray(body.groupIds) ? body.groupIds.filter((x: unknown): x is string => typeof x === "string") : []
  const user = await createUser({ username: str(body.username, 64), password: str(body.password, 300), role, groupIds })
  await logAuthEvent({
    event: "user_created",
    username: auth!.user.username,
    userId: auth!.bypass ? null : auth!.user.id,
    ip,
    userAgent,
    detail: `created "${user.username}" role=${role} groups=${groupIds.length}`,
  })
  return noStoreJson({ ok: true, id: user.id }, { status: 201 })
})
