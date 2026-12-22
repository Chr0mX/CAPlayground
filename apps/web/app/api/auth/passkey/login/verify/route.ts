import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { fail, handle, noStoreJson, readJson, setSessionCookie, str } from "@/lib/auth/guard"
import { finishLogin } from "@/lib/auth/passkeys"
import { checkLoginRateLimit, RATE_LIMITED_DETAIL } from "@/lib/auth/ratelimit"
import { createSession } from "@/lib/auth/sessions"
import { getUser, recordLogin } from "@/lib/auth/users"

export const runtime = "nodejs"

export const POST = handle({ auth: "none" }, async ({ req, ip, userAgent }) => {
  const body = (await readJson(req)) as any
  if (!body.response || typeof body.response !== "object") throw new AuthError(400, "Missing credential.")

  const rl = await checkLoginRateLimit(ip, null)
  if (rl.limited) {
    await logAuthEvent({ event: "passkey_failure", ip, userAgent, detail: RATE_LIMITED_DETAIL })
    const res = fail(429, `Too many failed attempts. Try again in about ${Math.max(1, Math.ceil(rl.retryAfterSec / 60))} minutes.`)
    res.headers.set("Retry-After", String(rl.retryAfterSec))
    return res
  }

  const r = await finishLogin(req.headers, { challengeId: str(body.challengeId, 64), response: body.response })
  if (!r.ok) {
    const u = r.userId ? await getUser(r.userId) : null
    await logAuthEvent({ event: "passkey_failure", username: u?.username ?? null, attemptedUsername: u?.username_key ?? null, userId: u?.id ?? null, ip, userAgent, detail: r.reason })
    return fail(401, "Passkey sign-in failed.")
  }
  const user = await getUser(r.userId)
  if (!user || user.disabled) return fail(401, "Passkey sign-in failed.")
  const session = await createSession(user.id, ip, userAgent)
  await recordLogin(user.id, ip)
  await logAuthEvent({ event: "passkey_success", username: user.username, userId: user.id, ip, userAgent, detail: `label="${r.label}"` })
  const res = noStoreJson({ ok: true, user: { id: user.id, username: user.username, role: user.role }, csrfToken: session.csrf })
  setSessionCookie(res, req, session.token, session.maxAgeSec)
  return res
})
