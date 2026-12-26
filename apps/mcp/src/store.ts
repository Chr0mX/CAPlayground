/**
 * Project files on disk, through the web server's own store (apps/web/lib/server/project-store.ts), so path checks,
 * atomic writes and the size limit are the same. Adds what an assistant editing unattended needs: one writer per
 * project at a time, a backup of every main.caml before it is replaced, and deleting that only moves to a trash folder.
 */
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import {
  dataRoot,
  deleteProject,
  listFiles,
  listProjects as storeList,
  openFile,
  putFile,
  readMeta,
  storeRoot,
  TRASH_DIR,
  validProjectId,
  writeProject,
  type ProjectMeta,
} from "@/lib/server/project-store"

/** The store's per-account key is unused (all accounts share the projects folder). */
const KEY = "shared"
const BACKUPS_PER_PROJECT = 30

export type { ProjectMeta }

export function roots(): { projects: string; data: string } {
  const projects = storeRoot()
  const data = dataRoot()
  if (!projects || !data) {
    throw new Error(
      'Server-side project storage is off (CAPLAYGROUND_DIR is "browser"), so projects live inside each browser and the MCP server cannot reach them. Set CAPLAYGROUND_DIR in caplayground.env to a folder.',
    )
  }
  return { projects, data }
}

export async function listProjects(): Promise<ProjectMeta[]> {
  roots()
  return storeList(KEY)
}

export async function getMeta(id: string): Promise<ProjectMeta> {
  roots()
  const meta = await readMeta(KEY, validProjectId(id))
  if (!meta) throw new Error(`No project with id "${id}". Use list_projects to see the ids.`)
  return meta
}

export async function saveMeta(meta: ProjectMeta): Promise<ProjectMeta> {
  roots()
  return writeProject(KEY, meta)
}

/** The editor's paths carry the "<project name>.ca/" prefix, which the store strips; always send it. */
const clientPath = (meta: ProjectMeta, rel: string) => `${meta.name}.ca/${rel}`

export async function readBytes(meta: ProjectMeta, rel: string): Promise<Uint8Array | null> {
  const file = await openFile(KEY, meta.id, clientPath(meta, rel))
  if (!file) return null
  return new Uint8Array(await new Response(file.stream).arrayBuffer())
}

export async function readText(meta: ProjectMeta, rel: string): Promise<string | null> {
  const bytes = await readBytes(meta, rel)
  return bytes === null ? null : new TextDecoder().decode(bytes)
}

export async function writeFileInProject(meta: ProjectMeta, rel: string, data: Uint8Array | string): Promise<void> {
  const blob = new Blob([typeof data === "string" ? data : new Uint8Array(data)])
  await putFile(KEY, meta.id, clientPath(meta, rel), blob.stream() as ReadableStream<Uint8Array>, blob.size)
}

/** Every file of a project, as paths relative to the project folder. */
export async function projectFiles(meta: ProjectMeta): Promise<{ path: string; size: number }[]> {
  const prefix = `${meta.name}.ca/`
  return (await listFiles(KEY, meta.id)).map((f) => ({ path: f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path, size: f.size }))
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-")

/** Keeps the previous main.caml under <data>/mcp-backups/<id>/, outside the project so exports never include it. */
export async function backupCaml(meta: ProjectMeta, caFolder: string): Promise<void> {
  const old = await readText(meta, `${caFolder}/main.caml`)
  if (old === null) return
  const dir = path.join(roots().data, "mcp-backups", meta.id)
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, `${stamp()}-${caFolder}.main.caml`), old, "utf8")
  const kept = (await readdir(dir)).sort()
  for (const name of kept.slice(0, Math.max(0, kept.length - BACKUPS_PER_PROJECT))) await rm(path.join(dir, name), { force: true })
}

/** Only for a project this server was in the middle of creating. */
export async function removeProject(id: string): Promise<void> {
  await deleteProject(KEY, id)
}

export async function trashProject(id: string): Promise<string> {
  const meta = await getMeta(id)
  const { projects, data } = roots()
  const dest = path.join(data, TRASH_DIR, `${meta.id}-${stamp()}`)
  await mkdir(path.dirname(dest), { recursive: true })
  await rename(path.join(projects, meta.id), dest)
  return dest
}

const locks = new Map<string, Promise<unknown>>()

/** Tool calls can arrive in parallel; two edits of one project must not read the same file and overwrite each other. */
export function withProject<T>(id: string, work: () => Promise<T>): Promise<T> {
  const run = (locks.get(id) ?? Promise.resolve()).then(work, work)
  locks.set(id, run.catch(() => {}))
  return run
}
