import { logAuthEvent } from "@/lib/auth/authlog"
import { ensureInitialAdminFromEnv } from "@/lib/auth/bootstrap"
import { fail, handle, noStoreJson, readJson, setSessionCookie, str } from "@/lib/auth/guard"
import { verifyAgainstDummy, verifyPassword, usernameKey } from "@/lib/auth/password"
import { checkLoginRateLimit, RATE_LIMITED_DETAIL } from "@/lib/auth/ratelimit"
import { createSession } from "@/lib/auth/sessions"
import { findUserByName, recordLogin } from "@/lib/auth/users"

export const runtime = "nodejs"

export const POST = handle({ auth: "none" }, async ({ req, ip, userAgent }) => {
  const body = await readJson(req)
  const typed = str(body.username, 64)
  const password = str(body.password, 300)
  const key = usernameKey(typed)
  if (!key || !password) return fail(400, "Username and password are required.")

  await ensureInitialAdminFromEnv()

  const rl = await checkLoginRateLimit(ip, key)
  if (rl.limited) {
    await logAuthEvent({ event: "login_failure", attemptedUsername: key, ip, userAgent, detail: RATE_LIMITED_DETAIL })
    const res = fail(429, `Too many failed attempts. Try again in about ${Math.max(1, Math.ceil(rl.retryAfterSec / 60))} minutes.`)
    res.headers.set("Retry-After", String(rl.retryAfterSec))
    return res
  }

  const user = await findUserByName(key)
  let ok = false
  let reason = "bad password"
  if (!user) {
    await verifyAgainstDummy(password)
    reason = "unknown user"
  } else {
    ok = await verifyPassword(password, user.password_hash)
    if (ok && user.disabled) {
      ok = false
      reason = "account disabled"
    } else if (!ok && !user.password_hash) reason = "no password set (passkey-only account)"
  }

  if (!ok || !user) {
    await logAuthEvent({ event: "login_failure", username: user?.username ?? null, attemptedUsername: key, userId: user?.id ?? null, ip, userAgent, detail: reason })
    return fail(401, "Invalid username or password.")
  }

  const session = await createSession(user.id, ip, userAgent)
  await recordLogin(user.id, ip)
  await logAuthEvent({ event: "login_success", username: user.username, userId: user.id, ip, userAgent, detail: "password" })
  const res = noStoreJson({ ok: true, user: { id: user.id, username: user.username, role: user.role }, csrfToken: session.csrf })
  setSessionCookie(res, req, session.token, session.maxAgeSec)
  return res
})
