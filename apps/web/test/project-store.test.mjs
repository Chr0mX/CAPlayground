import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { dataFolder } from "./helpers.mjs"

const root = dataFolder()
// The launchers pass the data folder itself as a place to look for projects of the older layout.
process.env.CAP_LEGACY_PROJECTS_DIRS = root

const project = async (dir, id) => {
  await mkdir(path.join(root, dir), { recursive: true })
  await writeFile(path.join(root, dir, "meta.json"), JSON.stringify({ id, name: `Project ${id}`, createdAt: "2026-01-01T00:00:00.000Z", width: 390, height: 844 }))
}
const at = (...parts) => existsSync(path.join(root, ...parts, "meta.json"))

test("moving older projects in leaves trash, imports, exports and backups alone, and puts resurrected trash back", async () => {
  await project("projects/100", "100")
  await project("trash/200-2026-05-01T10-20-30-400Z", "200")
  await project("imports/not a project folder", "x")
  await project("imports/300", "300")
  await project("exports/400", "400")
  await project("mcp-backups/500", "500")
  await project("local/600", "600") // the older per-account layout: still moved
  // What the previous version made of a deleted project on the next start.
  await project("projects/700-2026-05-01T10-20-30-400Z", "700")

  const { ownerKey, listProjects } = await import("@/lib/server/project-store")
  await ownerKey({ user: { id: "u" }, bypass: false })

  assert.deepEqual((await listProjects("shared")).map((p) => p.id).sort(), ["100", "600"])
  assert.ok(at("trash", "200-2026-05-01T10-20-30-400Z"))
  assert.ok(at("imports", "300"))
  assert.ok(at("exports", "400"))
  assert.ok(at("mcp-backups", "500"))
  assert.ok(at(".trash", "700-2026-05-01T10-20-30-400Z"), "the resurrected project is back in the trash")
})
