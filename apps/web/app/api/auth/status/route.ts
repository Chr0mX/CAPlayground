import { getAuthConfig } from "@/lib/auth/config"
import { ensureInitialAdminFromEnv, needsSetup } from "@/lib/auth/bootstrap"
import { AuthError, isAuthStorageConfigured } from "@/lib/auth/db"
import { handle, noStoreJson } from "@/lib/auth/guard"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Public. Reveals only whether first-run setup is needed, never account data. */
export const GET = handle({ auth: "none" }, async () => {
  const cfg = getAuthConfig()
  if (!isAuthStorageConfigured()) {
    return noStoreJson({ storageConfigured: false, needsSetup: false, setupTokenRequired: false, passwordMinLength: cfg.passwordMinLength })
  }
  try {
    await ensureInitialAdminFromEnv()
    return noStoreJson({
      storageConfigured: true,
      needsSetup: await needsSetup(),
      setupTokenRequired: !!cfg.setupToken,
      passwordMinLength: cfg.passwordMinLength,
    })
  } catch (e) {
    // e.g. Node too old for local accounts, or an unreachable Supabase project: tell the page why.
    return noStoreJson({
      storageConfigured: false,
      reason: e instanceof AuthError ? e.message : "The account database could not be opened. See the server terminal.",
      needsSetup: false,
      setupTokenRequired: false,
      passwordMinLength: cfg.passwordMinLength,
    })
  }
})
