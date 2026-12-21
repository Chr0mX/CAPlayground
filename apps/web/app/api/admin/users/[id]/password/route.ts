import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson, readJson, str } from "@/lib/auth/guard"
import { getUser, setUserPassword } from "@/lib/auth/users"

export const runtime = "nodejs"

/** Admin password reset. All of the user's sessions are revoked immediately. */
export const POST = handle({ auth: "admin" }, async ({ req, auth, params, ip, userAgent }) => {
  const body = (await readJson(req)) as any
  const target = await getUser(params.id)
  if (!target) throw new AuthError(404, "User not found.")
  await setUserPassword(params.id, str(body.password, 300))
  await logAuthEvent({
    event: "user_updated",
    username: auth!.user.username,
    userId: auth!.bypass ? null : auth!.user.id,
    ip,
    userAgent,
    detail: `password reset for "${target.username}"; sessions revoked`,
  })
  return noStoreJson({ ok: true })
})
