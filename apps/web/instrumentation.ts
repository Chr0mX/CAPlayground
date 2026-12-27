// Runs once when the server starts (Next.js instrumentation hook).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { storageMode, isAuthStorageConfigured } = await import("@/lib/auth/db")
  const { localDbPath } = await import("@/lib/auth/local-db")
  const { storeRoot } = await import("@/lib/server/project-store")

  const mode = storageMode()
  const accounts = mode === "supabase" ? "Supabase" : mode === "local" ? `local database (${localDbPath()})` : "NOT AVAILABLE (see AUTH_STORAGE / Supabase settings)"
  const projects = storeRoot()
  const { getAuthConfig } = await import("@/lib/auth/config")
  const atThisComputer = getAuthConfig().bypassLocalhost ? "not needed (set TRUST_PROXY before putting a proxy on it in front)" : "required"
  console.log(`[caplayground] node ${process.versions.node} | accounts: ${accounts} | projects: ${projects ?? "browser storage"} | sign-in at this computer: ${atThisComputer}`)

  if (mode === "local") {
    const [maj, min] = process.versions.node.split(".").map(Number)
    if (maj < 22 || (maj === 22 && min < 13)) {
      console.error(`[caplayground] Local accounts need Node.js 22.13 or newer (this is ${process.versions.node}). Update Node.js, or configure Supabase.`)
      return
    }
  }
  if (!isAuthStorageConfigured()) return
  const { ensureStartupAdmin } = await import("@/lib/auth/bootstrap")
  await ensureStartupAdmin()
  const { startMaintenance } = await import("@/lib/auth/maintenance")
  startMaintenance()
}
