import type { SupabaseClient } from "@supabase/supabase-js"
import { getSupabaseAdminClient } from "@/lib/supabase"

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

export function isAuthStorageConfigured(): boolean {
  return !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY
}

/** Service-role client. The auth tables have RLS enabled with no policies, so only this key can touch them. */
export function db(): SupabaseClient {
  if (!isAuthStorageConfigured()) {
    throw new AuthError(
      503,
      "Auth storage is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY and apply supabase/migrations/20261221000000_local_auth.sql.",
    )
  }
  return getSupabaseAdminClient()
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
