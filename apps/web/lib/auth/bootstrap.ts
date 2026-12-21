import { getAuthConfig } from "./config"
import { AuthError, db, isUniqueViolation } from "./db"
import { countAdmins, createUser, type DbUser } from "./users"
import { validateNewPassword, validateUsername } from "./password"

const LOCK_KEY = "bootstrap_lock"
const LOCK_STALE_MS = 60_000

export async function needsSetup(): Promise<boolean> {
  return (await countAdmins()) === 0
}

/**
 * Create the first admin, race-safe: a single-row lock in auth_meta means two simultaneous
 * first-run requests cannot both win. The lock is always released, success or not.
 */
export async function createInitialAdmin(username: string, password: string): Promise<DbUser> {
  const uErr = validateUsername(username)
  if (uErr) throw new AuthError(400, uErr)
  const pErr = validateNewPassword(password)
  if (pErr) throw new AuthError(400, pErr)
  if (!(await needsSetup())) throw new AuthError(409, "Setup is already complete.")

  await db().from("auth_meta").delete().eq("key", LOCK_KEY).lt("created_at", new Date(Date.now() - LOCK_STALE_MS).toISOString())
  const lock = await db().from("auth_meta").insert({ key: LOCK_KEY })
  if (isUniqueViolation(lock.error)) throw new AuthError(409, "Setup is already in progress.")
  if (lock.error) throw new AuthError(500, "Database error.")
  try {
    if (!(await needsSetup())) throw new AuthError(409, "Setup is already complete.")
    return await createUser({ username, password, role: "admin" })
  } finally {
    await db().from("auth_meta").delete().eq("key", LOCK_KEY)
  }
}

let envBootstrapDone = false

/** INITIAL_ADMIN_USER / INITIAL_ADMIN_PASSWORD: creates the first admin on first contact if none exists. */
export async function ensureInitialAdminFromEnv(): Promise<void> {
  if (envBootstrapDone) return
  const cfg = getAuthConfig()
  if (!cfg.initialAdminUser || !cfg.initialAdminPassword) {
    envBootstrapDone = true
    return
  }
  try {
    if (await needsSetup()) {
      await createInitialAdmin(cfg.initialAdminUser, cfg.initialAdminPassword)
      console.log(`[auth] created initial admin "${cfg.initialAdminUser}" from INITIAL_ADMIN_USER`)
    }
    envBootstrapDone = true
  } catch (e) {
    if (e instanceof AuthError && e.status === 409) envBootstrapDone = true
    else console.error("[auth] INITIAL_ADMIN bootstrap failed:", (e as Error).message)
  }
}
