import { db, isAuthStorageConfigured } from "./db"
import { purgeExpiredSessions } from "./sessions"

const g = globalThis as unknown as { __capMaintenance?: boolean }

async function runOnce() {
  try {
    await purgeExpiredSessions()
    await db().from("auth_challenges").delete().lt("expires_at", new Date().toISOString())
  } catch (e) {
    console.error("[auth] maintenance failed:", (e as Error).message)
  }
}

/** Removes expired sessions and WebAuthn challenges at start and then hourly, so the tables stay small. */
export function startMaintenance() {
  if (g.__capMaintenance || !isAuthStorageConfigured()) return
  g.__capMaintenance = true
  void runOnce()
  const t = setInterval(runOnce, 3_600_000)
  ;(t as any).unref?.()
}
