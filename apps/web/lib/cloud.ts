import { runtimeEnv } from "./runtime-env"

/** Optional cloud accounts (Supabase sign-in, Google Drive sync, wallpaper submissions). Server-side, evaluated at run time. */
export function cloudAccountsEnabled(): boolean {
  return !!runtimeEnv("NEXT_PUBLIC_SUPABASE_URL") && !!runtimeEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
}
