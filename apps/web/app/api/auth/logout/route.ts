import { logAuthEvent } from "@/lib/auth/authlog"
import { SESSION_COOKIE } from "@/lib/auth/config"
import { clearSessionCookie, handle, noStoreJson, parseCookies } from "@/lib/auth/guard"
import { revokeSessionByToken } from "@/lib/auth/sessions"

export const runtime = "nodejs"

export const POST = handle({ auth: "user" }, async ({ req, auth, ip, userAgent }) => {
  const token = parseCookies(req.headers.get("cookie"))[SESSION_COOKIE]
  if (token) await revokeSessionByToken(token)
  await logAuthEvent({ event: "logout", username: auth!.user.username, userId: auth!.bypass ? null : auth!.user.id, ip, userAgent })
  const res = noStoreJson({ ok: true })
  clearSessionCookie(res, req)
  return res
})
