import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { fail, handle, noStoreJson, readJson, str } from "@/lib/auth/guard"
import { verifyPassword } from "@/lib/auth/password"
import { getUser, setUserPassword } from "@/lib/auth/users"

export const runtime = "nodejs"

/** Change own password. Every other session of this user is revoked; the current one stays. */
export const POST = handle({ auth: "user" }, async ({ req, auth, ip, userAgent }) => {
  if (auth!.bypass) throw new AuthError(400, "The localhost bypass session has no account. Sign in as a user to change a password.")
  const body = await readJson(req)
  const user = await getUser(auth!.user.id)
  if (!user) return fail(404, "User not found.")
  if (user.password_hash && !(await verifyPassword(str(body.currentPassword, 300), user.password_hash))) {
    await logAuthEvent({ event: "login_failure", username: user.username, attemptedUsername: user.username_key, userId: user.id, ip, userAgent, detail: "wrong current password on password change" })
    return fail(400, "Current password is incorrect.")
  }
  await setUserPassword(user.id, str(body.newPassword, 300), auth!.sessionId ?? undefined)
  await logAuthEvent({ event: "user_updated", username: user.username, userId: user.id, ip, userAgent, detail: "password changed (self); other sessions revoked" })
  return noStoreJson({ ok: true })
})
