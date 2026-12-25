import { handle, noStoreJson, readJson } from "@/lib/auth/guard"
import { listProjects, ownerKey, projectRevisions, writeProject } from "@/lib/server/project-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** The projects; with ?revisions=1, only a revision per project id (see projectRevisions). */
export const GET = handle({ auth: "user" }, async ({ req, auth }) => {
  const owner = await ownerKey(auth!)
  if (new URL(req.url).searchParams.has("revisions")) return noStoreJson({ revisions: await projectRevisions(owner) })
  return noStoreJson({ projects: await listProjects(owner) })
})

export const POST = handle({ auth: "user" }, async ({ req, auth }) => {
  const meta = await writeProject(await ownerKey(auth!), await readJson(req))
  return noStoreJson({ project: meta }, { status: 201 })
})
