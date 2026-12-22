import { handle, noStoreJson } from "@/lib/auth/guard"
import { beginLogin } from "@/lib/auth/passkeys"

export const runtime = "nodejs"

export const POST = handle({ auth: "none" }, async ({ req }) => noStoreJson(await beginLogin(req.headers)))
