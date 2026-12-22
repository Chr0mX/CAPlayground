import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson } from "@/lib/auth/guard"
import { revokeSessionById } from "@/lib/auth/sessions"

export const runtime = "nodejs"

export const DELETE = handle({ auth: "user" }, async ({ auth, params, ip, userAgent }) => {
  if (auth!.bypass) throw new AuthError(400, "The localhost session has no account.")
  if (params.id === auth!.sessionId) throw new AuthError(400, "That is this session. Use Sign out instead.")
  if (!(await revokeSessionById(auth!.user.id, params.id))) throw new AuthError(404, "Session not found.")
  await logAuthEvent({ event: "logout", username: auth!.user.username, userId: auth!.user.id, ip, userAgent, detail: "revoked another session" })
  return noStoreJson({ ok: true })
})
