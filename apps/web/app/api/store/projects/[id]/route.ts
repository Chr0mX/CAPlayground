import { AuthError } from "@/lib/auth/db"
import { handle, noStoreJson, readJson } from "@/lib/auth/guard"
import { deleteProject, readMeta, userKeyFor, validProjectId, writeProject } from "@/lib/server/project-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "user" }, async ({ auth, params }) => {
  const m = await readMeta(userKeyFor(auth!.user.id, auth!.bypass), validProjectId(params.id))
  if (!m) throw new AuthError(404, "Project not found.")
  return noStoreJson({ project: m })
})

export const PUT = handle({ auth: "user" }, async ({ req, auth, params }) => {
  const key = userKeyFor(auth!.user.id, auth!.bypass)
  if (!(await readMeta(key, validProjectId(params.id)))) throw new AuthError(404, "Project not found.")
  return noStoreJson({ project: await writeProject(key, await readJson(req), params.id) })
})

export const DELETE = handle({ auth: "user" }, async ({ auth, params }) => {
  await deleteProject(userKeyFor(auth!.user.id, auth!.bypass), params.id)
  return noStoreJson({ ok: true })
})
