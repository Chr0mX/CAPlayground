import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson } from "@/lib/auth/guard"
import { listPasskeys } from "@/lib/auth/passkeys"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "user" }, async ({ auth }) => {
  if (auth!.bypass) throw new AuthError(400, "The localhost bypass session has no account.")
  return noStoreJson({ passkeys: await listPasskeys(auth!.user.id) })
})
