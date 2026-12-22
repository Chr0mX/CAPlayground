/**
 * Reads an environment variable at run time. Next.js inlines `process.env.NEXT_PUBLIC_*` into server code at
 * build time, which would freeze settings from the config file at their build-time values; going through a
 * variable key defeats that, so editing caplayground.env only needs a restart.
 */
export function runtimeEnv(name: string): string | undefined {
  return process.env[name]
}
