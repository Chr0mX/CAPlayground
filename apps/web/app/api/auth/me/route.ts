import { getAuthConfig } from "@/lib/auth/config"
import { handle, noStoreJson } from "@/lib/auth/guard"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "user" }, async ({ auth }) => {
  return noStoreJson({
    user: auth!.user,
    bypass: auth!.bypass,
    csrfToken: auth!.csrfToken,
    tagMatch: getAuthConfig().tagMatch,
  })
})
