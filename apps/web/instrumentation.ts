// Runs once when the server starts (Next.js instrumentation hook).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { isAuthStorageConfigured } = await import("@/lib/auth/db")
  if (!isAuthStorageConfigured()) return
  const { ensureStartupAdmin } = await import("@/lib/auth/bootstrap")
  await ensureStartupAdmin()
}
