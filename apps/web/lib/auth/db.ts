import type { SupabaseClient } from "@supabase/supabase-js"
import { getSupabaseAdminClient } from "@/lib/supabase"
import { runtimeEnv } from "@/lib/runtime-env"
import { assertLocalDb, localAdminClient } from "./local-db"

/** Thrown for expected, user-presentable failures. Route handlers turn it into a JSON error. */
export class AuthError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export type StorageMode = "supabase" | "local"

/**
 * Where accounts are stored:
 *   supabase  NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set (and AUTH_STORAGE is not "local")
 *   local     otherwise: a SQLite file in the data folder (lib/auth/local-db.ts)
 * AUTH_STORAGE=supabase|local|auto forces a choice. Server code reads the variables at run time.
 */
export function storageMode(): StorageMode | null {
  const forced = (process.env.AUTH_STORAGE || "auto").trim().toLowerCase()
  const haveSupabase = !!runtimeEnv("NEXT_PUBLIC_SUPABASE_URL") && !!runtimeEnv("SUPABASE_SERVICE_ROLE_KEY")
  if (forced === "supabase") return haveSupabase ? "supabase" : null
  if (forced !== "local" && haveSupabase) return "supabase"
  if (process.env.VERCEL) return null // serverless: no writable disk for a local database
  return "local"
}

export function isAuthStorageConfigured(): boolean {
  return storageMode() !== null
}

/** Service-role client for Supabase, or the SQLite-backed equivalent in local mode. */
export function db(): SupabaseClient {
  const mode = storageMode()
  if (mode === "local") {
    try {
      assertLocalDb()
    } catch (e) {
      throw new AuthError(503, (e as Error).message)
    }
    return localAdminClient()
  }
  if (mode === "supabase") return getSupabaseAdminClient()
  throw new AuthError(
    503,
    "Auth storage is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (and apply supabase/migrations/20261221000000_local_auth.sql), or run on a server with a writable disk to use local accounts.",
  )
}

export function unwrap<T>(res: { data: T | null; error: { message: string; code?: string } | null }, what: string): T {
  if (res.error) {
    console.error(`[auth] ${what}:`, res.error.message)
    throw new AuthError(500, "Database error.")
  }
  return res.data as T
}

export function isUniqueViolation(error: { code?: string } | null | undefined): boolean {
  return error?.code === "23505"
}
