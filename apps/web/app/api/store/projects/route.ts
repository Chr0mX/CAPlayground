import { handle, noStoreJson, readJson } from "@/lib/auth/guard"
import { listProjects, userKeyFor, writeProject } from "@/lib/server/project-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "user" }, async ({ auth }) => noStoreJson({ projects: await listProjects(userKeyFor(auth!.user.id, auth!.bypass)) }))

export const POST = handle({ auth: "user" }, async ({ req, auth }) => {
  const meta = await writeProject(userKeyFor(auth!.user.id, auth!.bypass), await readJson(req))
  return noStoreJson({ project: meta }, { status: 201 })
})
