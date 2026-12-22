import { logAuthEvent } from "@/lib/auth/authlog"
import { handle, noStoreJson, readJson } from "@/lib/auth/guard"
import { createGroup, listGroups } from "@/lib/auth/groups"
import { listUsers } from "@/lib/auth/users"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "admin" }, async () => {
  const [groups, users] = await Promise.all([listGroups(), listUsers()])
  return noStoreJson({ groups, users: users.map((u) => ({ id: u.id, username: u.username, role: u.role })) })
})

export const POST = handle({ auth: "admin" }, async ({ req, auth, ip, userAgent }) => {
  const body = (await readJson(req)) as any
  const id = await createGroup(body)
  await logAuthEvent({
    event: "group_changed",
    username: auth!.user.username,
    userId: auth!.bypass ? null : auth!.user.id,
    ip,
    userAgent,
    detail: `created group "${String(body.name).trim()}"`,
  })
  return noStoreJson({ ok: true, id }, { status: 201 })
})
