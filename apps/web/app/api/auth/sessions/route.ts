import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson } from "@/lib/auth/guard"
import { listUserSessions, revokeUserSessions } from "@/lib/auth/sessions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "user" }, async ({ auth }) => {
  if (auth!.bypass) throw new AuthError(400, "The localhost session has no account, so it has no sessions to list.")
  const sessions = await listUserSessions(auth!.user.id)
  return noStoreJson({ sessions: sessions.map((s) => ({ ...s, current: s.id === auth!.sessionId })) })
})

/** Sign out everywhere else: every session of this user except the current one. */
export const DELETE = handle({ auth: "user" }, async ({ auth, ip, userAgent }) => {
  if (auth!.bypass) throw new AuthError(400, "The localhost session has no account.")
  await revokeUserSessions(auth!.user.id, auth!.sessionId ?? undefined)
  await logAuthEvent({ event: "logout", username: auth!.user.username, userId: auth!.user.id, ip, userAgent, detail: "signed out all other sessions" })
  return noStoreJson({ ok: true })
})
