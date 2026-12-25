import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson } from "@/lib/auth/guard"
import { listUserImports, saveUserImport } from "@/lib/server/import-store"
import { maxFileBytes, ownerKey } from "@/lib/server/project-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "user" }, async ({ auth }) => {
  await ownerKey(auth!)
  return noStoreJson({ files: await listUserImports() })
})

/** PUT raw bytes with ?name=<file name>.tendies|.ca|.zip */
export const PUT = handle({ auth: "user" }, async ({ req, auth }) => {
  await ownerKey(auth!)
  const len = Number(req.headers.get("content-length") || 0)
  if (len > maxFileBytes()) throw new AuthError(413, "File is too large.")
  const saved = await saveUserImport(new URL(req.url).searchParams.get("name") || "", req.body, len)
  return noStoreJson({ ok: true, name: saved })
})
