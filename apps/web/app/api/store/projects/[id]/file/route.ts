import { AuthError } from "@/lib/auth/db"
import { fail, handle, noStoreJson } from "@/lib/auth/guard"
import { maxFileBytes, openFile, putFile, removeFile, ownerKey } from "@/lib/server/project-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const pathOf = (req: Request) => new URL(req.url).searchParams.get("path") || ""

export const GET = handle({ auth: "user" }, async ({ req, auth, params }) => {
  const f = await openFile(await ownerKey(auth!), params.id, pathOf(req))
  if (!f) return fail(404, "File not found.")
  return new Response(f.stream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(f.size),
      "X-Cap-Type": f.isText ? "text" : "blob",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  })
})

export const PUT = handle({ auth: "user" }, async ({ req, auth, params }) => {
  const len = Number(req.headers.get("content-length") || 0)
  if (len > maxFileBytes()) throw new AuthError(413, "File is too large.")
  await putFile(await ownerKey(auth!), params.id, pathOf(req), req.body, len)
  return noStoreJson({ ok: true })
})

export const DELETE = handle({ auth: "user" }, async ({ req, auth, params }) => {
  await removeFile(await ownerKey(auth!), params.id, pathOf(req))
  return noStoreJson({ ok: true })
})
