import { randomBytes } from "node:crypto"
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

const g = globalThis as unknown as { __capStartupAdminDone?: boolean }

function banner(lines: string[]) {
  const w = Math.max(...lines.map((l) => l.length))
  const bar = "=".repeat(w + 4)
  console.log(["", bar, ...lines.map((l) => `| ${l.padEnd(w)} |`), bar, ""].join("\n"))
}

/**
 * Makes sure an admin exists. Runs at server start (instrumentation.ts) and lazily on first contact.
 *  1. INITIAL_ADMIN_USER / INITIAL_ADMIN_PASSWORD, if set, create that admin.
 *  2. Otherwise, unless AUTH_STARTUP_ADMIN=false, an admin named "admin" is created with a random
 *     password that is printed once to this terminal (it is only stored as a hash).
 * Does nothing when an admin already exists. With AUTH_STARTUP_ADMIN=false the "Get Started" screen creates the owner.
 */
export async function ensureStartupAdmin(): Promise<void> {
  if (g.__capStartupAdminDone) return
  const cfg = getAuthConfig()
  try {
    if (!(await needsSetup())) {
      g.__capStartupAdminDone = true
      return
    }
    if (cfg.initialAdminUser && cfg.initialAdminPassword) {
      await createInitialAdmin(cfg.initialAdminUser, cfg.initialAdminPassword)
      console.log(`[auth] created initial admin "${cfg.initialAdminUser}" from INITIAL_ADMIN_USER`)
    } else if (cfg.startupAdmin) {
      const password = randomBytes(18).toString("base64url")
      const username = "admin"
      await createInitialAdmin(username, password)
      banner([
        "CAPlayground: first start, admin account created",
        "",
        `  username: ${username}`,
        `  password: ${password}`,
        "",
        "This password is shown only once. Sign in, then change it under",
        "Account & Security. (Set AUTH_STARTUP_ADMIN=false to use the",
        "Get Started screen instead.)",
      ])
    }
    g.__capStartupAdminDone = true
  } catch (e) {
    if (e instanceof AuthError && e.status === 409) g.__capStartupAdminDone = true // another instance won the race
    else console.error("[auth] startup admin creation failed:", (e as Error).message)
  }
}

/** Kept for the lazy call sites. */
export const ensureInitialAdminFromEnv = ensureStartupAdmin
