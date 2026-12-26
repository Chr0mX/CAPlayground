import { getAuthConfig } from "@/lib/auth/config"
import { logAuthEvent } from "@/lib/auth/authlog"
import { createInitialAdmin } from "@/lib/auth/bootstrap"
import { AuthError } from "@/lib/auth/db"
import { fail, handle, noStoreJson, readJson, setSessionCookie, str, tooManyAttempts } from "@/lib/auth/guard"
import { checkLoginRateLimit, RATE_LIMITED_DETAIL } from "@/lib/auth/ratelimit"
import { createSession, safeEqual } from "@/lib/auth/sessions"
import { recordLogin } from "@/lib/auth/users"
import { NextResponse } from "next/server"

export const runtime = "nodejs"

/** First-run only: allowed while no admin exists. Creates the admin and signs them in. */
export const POST = handle({ auth: "none" }, async ({ req, ip, userAgent }) => {
  const cfg = getAuthConfig()
  const body = await readJson(req)
  if (cfg.setupToken) {
    const rl = await checkLoginRateLimit(ip, null)
    if (rl.limited) {
      await logAuthEvent({ event: "login_failure", ip, userAgent, detail: RATE_LIMITED_DETAIL })
      return tooManyAttempts(rl.retryAfterSec)
    }
    if (!safeEqual(str(body.setupToken, 200), cfg.setupToken)) {
      await logAuthEvent({ event: "login_failure", attemptedUsername: str(body.username, 64).toLowerCase(), ip, userAgent, detail: "setup token rejected" })
      return fail(403, "Setup token is missing or incorrect.")
    }
  }
  let user
  try {
    user = await createInitialAdmin(str(body.username, 64), str(body.password, 300))
  } catch (e) {
    if (e instanceof AuthError && e.status === 409) return fail(409, "Setup is already complete. Ask an admin to create your account.")
    throw e
  }
  const session = await createSession(user.id, ip, userAgent)
  await recordLogin(user.id, ip)
  await logAuthEvent({ event: "user_created", username: user.username, userId: user.id, ip, userAgent, detail: "initial admin (first-run setup)" })
  await logAuthEvent({ event: "login_success", username: user.username, userId: user.id, ip, userAgent, detail: "first-run setup" })
  const res: NextResponse = noStoreJson({ ok: true, user: { id: user.id, username: user.username, role: user.role }, csrfToken: session.csrf })
  setSessionCookie(res, req, session.token, session.maxAgeSec)
  return res
})
