import { handle, noStoreJson, readJson } from "@/lib/auth/guard"
import { listProjects, ownerKey, writeProject } from "@/lib/server/project-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "user" }, async ({ auth }) => noStoreJson({ projects: await listProjects(await ownerKey(auth!)) }))

export const POST = handle({ auth: "user" }, async ({ req, auth }) => {
  const meta = await writeProject(await ownerKey(auth!), await readJson(req))
  return noStoreJson({ project: meta }, { status: 201 })
})
