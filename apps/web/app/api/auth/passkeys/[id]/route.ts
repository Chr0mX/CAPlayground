import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson } from "@/lib/auth/guard"
import { deletePasskey, listPasskeys } from "@/lib/auth/passkeys"
import { getUser } from "@/lib/auth/users"

export const runtime = "nodejs"

export const DELETE = handle({ auth: "user" }, async ({ auth, params, ip, userAgent }) => {
  if (auth!.bypass) throw new AuthError(400, "The localhost bypass session has no account.")
  const user = await getUser(auth!.user.id)
  if (!user) throw new AuthError(404, "User not found.")
  if (!user.password_hash && (await listPasskeys(user.id)).length <= 1) {
    throw new AuthError(409, "This is your only way to sign in. Set a password before removing your last passkey.")
  }
  const label = await deletePasskey(user.id, params.id)
  if (label === null) throw new AuthError(404, "Passkey not found.")
  await logAuthEvent({ event: "passkey_deleted", username: user.username, userId: user.id, ip, userAgent, detail: `label="${label}"` })
  return noStoreJson({ ok: true })
})
