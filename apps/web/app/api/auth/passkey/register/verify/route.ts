import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson, readJson, str } from "@/lib/auth/guard"
import { finishRegistration } from "@/lib/auth/passkeys"

export const runtime = "nodejs"

export const POST = handle({ auth: "user" }, async ({ req, auth, ip, userAgent }) => {
  if (auth!.bypass) throw new AuthError(400, "The localhost bypass session has no account.")
  const body = (await readJson(req)) as any
  if (!body.response || typeof body.response !== "object") throw new AuthError(400, "Missing credential.")
  const label = str(body.label, 64)
  await finishRegistration(auth!.user, req.headers, { challengeId: str(body.challengeId, 64), response: body.response, label })
  await logAuthEvent({ event: "passkey_registered", username: auth!.user.username, userId: auth!.user.id, ip, userAgent, detail: `label="${label || "Passkey"}"` })
  return noStoreJson({ ok: true })
})
