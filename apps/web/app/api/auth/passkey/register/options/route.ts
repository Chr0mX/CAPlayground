import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson } from "@/lib/auth/guard"
import { beginRegistration } from "@/lib/auth/passkeys"

export const runtime = "nodejs"

export const POST = handle({ auth: "user" }, async ({ req, auth }) => {
  if (auth!.bypass) throw new AuthError(400, "Sign in as a user to register a passkey; the localhost bypass session has no account.")
  return noStoreJson(await beginRegistration(auth!.user, req.headers))
})
