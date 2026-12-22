import { logAuthEvent } from "@/lib/auth/authlog"
import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson } from "@/lib/auth/guard"
import { deleteAllPasskeys } from "@/lib/auth/passkeys"
import { getUser } from "@/lib/auth/users"

export const runtime = "nodejs"

export const DELETE = handle({ auth: "admin" }, async ({ auth, params, ip, userAgent }) => {
  const target = await getUser(params.id)
  if (!target) throw new AuthError(404, "User not found.")
  const n = await deleteAllPasskeys(params.id)
  await logAuthEvent({
    event: "passkey_deleted",
    username: auth!.user.username,
    userId: auth!.bypass ? null : auth!.user.id,
    ip,
    userAgent,
    detail: `admin revoked ${n} passkey(s) of "${target.username}"`,
  })
  return noStoreJson({ ok: true, removed: n })
})
