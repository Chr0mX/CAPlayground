import { createReadStream, createWriteStream } from "node:fs"
import { cp, mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { createHash, randomBytes } from "node:crypto"
import { Readable } from "node:stream"
import { AuthError } from "@/lib/auth/db"

/**
 * Server-side storage on disk, laid out as one tidy root (default D:\\caplayground on Windows):
 *   <root>/projects/<projectId>/meta.json + files     all accounts share these projects
 *   <root>/imports/                                   read-only library of .tendies files
 *   <root>/user imports/                              .tendies / .ca / .zip files users imported
 * Root = CAPLAYGROUND_DIR; PROJECTS_DIR overrides only the projects folder. Neither set = disabled
 * (so serverless deployments keep browser storage).
 */

export interface ProjectMeta {
  id: string
  name: string
  createdAt: string
  width: number
  height: number
  gyroEnabled?: boolean
}

export const TEXT_EXT = /\.(caml|xml|plist|json|txt|md|svg)$/i
// Same shape the older single-user store accepted, so its folders keep working.
const ID_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/
const USER_RE = /^[A-Za-z0-9_-]{1,64}$/
const MAX_SEGMENT = 200
/** Where deleted projects go (see apps/mcp). The dot keeps it out of every scan for projects. */
export const TRASH_DIR = ".trash"
// Folders of the data folder that hold things with a meta.json which are not projects: never moved into projects/.
// "trash" is where deleted projects went before TRASH_DIR.
const NOT_PROJECTS = new Set(["trash", "imports", "exports", "mcp-backups"])
const TRASHED_NAME = /^(.+)-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/

function clean(v: string | undefined): string {
  return (v || "").trim().replace(/^"(.*)"$/, "$1")
}

/** The projects folder, or null when server storage is disabled. */
export function storeRoot(): string | null {
  const p = clean(process.env.PROJECTS_DIR)
  if (p) return path.resolve(p)
  const r = clean(process.env.CAPLAYGROUND_DIR)
  return r ? path.join(path.resolve(r), "projects") : null
}

/** The top-level data folder that also holds imports/ and user imports/. */
export function dataRoot(): string | null {
  const r = clean(process.env.CAPLAYGROUND_DIR)
  if (r) return path.resolve(r)
  const p = storeRoot()
  return p ? path.dirname(p) : null
}

export function maxFileBytes(): number {
  const mb = Number.parseInt(process.env.PROJECT_MAX_FILE_MB || "", 10)
  return (Number.isFinite(mb) && mb > 0 ? mb : 256) * 1024 * 1024
}

/** Projects are shared by every signed-in account; this also triggers the one-time legacy migration. */
export async function ownerKey(_auth: { user: { id: string }; bypass: boolean }): Promise<string> {
  await ensureMigrated()
  return "shared"
}

function requireRoot(): string {
  const r = storeRoot()
  if (!r) throw new AuthError(404, "Server project storage is not enabled (PROJECTS_DIR is not set).")
  return r
}

export function validProjectId(id: string): string {
  if (!ID_RE.test(id)) throw new AuthError(400, "Invalid project id.")
  return id
}

/** Relative file path inside a project: no absolute paths, no "..", no backslashes, no NUL, bounded segments. */
export function safeRelPath(rel: string): string {
  if (typeof rel !== "string" || !rel || rel.length > 1024 || rel.includes("\0") || rel.includes("\\") || rel.startsWith("/")) {
    throw new AuthError(400, "Invalid file path.")
  }
  const segs = rel.split("/")
  for (const s of segs) {
    if (!s || s === "." || s === ".." || s.length > MAX_SEGMENT || /[<>:"|?*\u0000-\u001f]/.test(s)) throw new AuthError(400, "Invalid file path.")
  }
  return segs.join("/")
}

// All accounts share one projects folder; the key is kept in the signatures for a future per-account mode.
function userDir(_userKey: string): string {
  return requireRoot()
}

function projectDir(userKey: string, id: string): string {
  return path.join(userDir(userKey), validProjectId(id))
}

function within(base: string, target: string) {
  const rel = path.relative(base, target)
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new AuthError(400, "Invalid file path.")
}

async function atomicWriteText(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`
  await writeFile(tmp, text, "utf8")
  await rename(tmp, file)
}

async function hasMeta(dir: string): Promise<boolean> {
  try {
    return (await stat(path.join(dir, "meta.json"))).isFile()
  } catch {
    return false
  }
}

async function moveDir(from: string, to: string) {
  try {
    await rename(from, to)
  } catch (e: any) {
    if (e?.code !== "EXDEV") throw e
    await cp(from, to, { recursive: true, errorOnExist: true })
    await rm(from, { recursive: true, force: true })
  }
}

/** Project folders directly in `dir` (<dir>/<id>/meta.json) or one level down (<dir>/<account>/<id>/meta.json). */
async function findProjectDirs(dir: string): Promise<{ id: string; from: string }[]> {
  const out: { id: string; from: string }[] = []
  let names: string[] = []
  try {
    names = await readdir(dir)
  } catch {
    return out
  }
  for (const n of names) {
    if (n.startsWith(".") || !ID_RE.test(n) || NOT_PROJECTS.has(n)) continue
    const full = path.join(dir, n)
    if (await hasMeta(full)) {
      out.push({ id: n, from: full })
      continue
    }
    let kids: string[] = []
    try {
      kids = await readdir(full)
    } catch {
      continue
    }
    for (const k of kids) if (!k.startsWith(".") && ID_RE.test(k) && (await hasMeta(path.join(full, k)))) out.push({ id: k, from: path.join(full, k) })
  }
  return out
}

/**
 * An earlier version took <data>/trash for a folder of older projects and moved deleted ones back into projects/,
 * where they showed up as projects that could be neither opened nor deleted. Such a folder is named "<id>-<time>"
 * while its meta.json still says "<id>".
 */
async function returnTrashed(projects: string) {
  const trash = path.join(dataRoot()!, TRASH_DIR)
  let names: string[] = []
  try {
    names = await readdir(projects)
  } catch {
    return
  }
  for (const name of names) {
    const id = TRASHED_NAME.exec(name)?.[1]
    if (!id) continue
    try {
      const meta = JSON.parse(await readFile(path.join(projects, name, "meta.json"), "utf8")) as ProjectMeta
      if (meta.id !== id) continue
      await mkdir(trash, { recursive: true })
      await moveDir(path.join(projects, name), path.join(trash, name))
      console.log(`[store] deleted project ${id} had been brought back; moved to ${path.join(trash, name)}`)
    } catch (e) {
      console.error(`[store] could not check ${name}:`, (e as Error).message)
    }
  }
}

const gm = globalThis as unknown as { __capMigration?: Promise<void> }

/**
 * One-time (per process) move of older project folders into <root>/projects/<id>. Sources: every folder in
 * CAP_LEGACY_PROJECTS_DIRS (the launcher passes projects.txt and ./projects-data), plus account sub-folders
 * (<projects>/<account>/<id>) left by the per-account layout. Folders are moved, never copied and kept;
 * an id that already exists in the target is left where it is.
 */
export function ensureMigrated(): Promise<void> {
  return (gm.__capMigration ??= (async () => {
    const target = storeRoot()
    if (!target) return
    await mkdir(target, { recursive: true })
    await returnTrashed(target)
    const sources = (process.env.CAP_LEGACY_PROJECTS_DIRS || "").split(path.delimiter).map(clean).filter(Boolean).map((d) => path.resolve(d))
    sources.push(target)
    let moved = 0
    for (const src of [...new Set(sources)]) {
      for (const p of await findProjectDirs(src)) {
        const dest = path.join(target, p.id)
        if (path.resolve(p.from) === dest) continue
        try {
          await stat(dest)
          console.log(`[store] project ${p.id} already exists in ${target}; left ${p.from} where it is`)
          continue
        } catch {}
        try {
          await moveDir(p.from, dest)
          moved++
          // Drop the now-empty account folder (rmdir fails, harmlessly, if anything is left in it).
          const parent = path.dirname(p.from)
          if (path.resolve(path.dirname(parent)) === src) await rmdir(parent).catch(() => {})
        } catch (e) {
          console.error(`[store] could not move project ${p.id} from ${p.from}:`, (e as Error).message)
        }
      }
    }
    if (moved) console.log(`[store] moved ${moved} existing project(s) into ${target}`)
  })())
}

export async function listProjects(userKey: string): Promise<ProjectMeta[]> {
  const dir = userDir(userKey)
  let names: string[] = []
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const out: ProjectMeta[] = []
  for (const n of names) {
    if (!ID_RE.test(n)) continue
    const m = await readMeta(userKey, n)
    if (m) out.push(m)
  }
  return out.sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""))
}

/** A value per project that changes when any of its files does, so a browser can keep what it derived from them. */
export async function projectRevisions(userKey: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const meta of await listProjects(userKey)) {
    const hash = createHash("sha1")
    const walk = async (dir: string, prefix: string) => {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.name.endsWith(".tmp")) continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`)
        else {
          const info = await stat(full)
          hash.update(`${prefix}${entry.name}:${info.size}:${info.mtimeMs}\n`)
        }
      }
    }
    try {
      await walk(projectDir(userKey, meta.id), "")
      out[meta.id] = hash.digest("base64url")
    } catch {
      // Changed while being read: no revision, so nothing stored for it is used.
    }
  }
  return out
}

export async function readMeta(userKey: string, id: string): Promise<ProjectMeta | null> {
  try {
    return JSON.parse(await readFile(path.join(projectDir(userKey, id), "meta.json"), "utf8")) as ProjectMeta
  } catch {
    return null
  }
}

function cleanMeta(raw: any, id?: string): ProjectMeta {
  if (!raw || typeof raw !== "object") throw new AuthError(400, "Invalid project.")
  const pid = validProjectId(id ?? String(raw.id))
  const name = typeof raw.name === "string" ? raw.name.slice(0, 200) : ""
  if (!name.trim()) throw new AuthError(400, "Project name is required.")
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 100000 ? v : null)
  const width = num(raw.width), height = num(raw.height)
  if (width === null || height === null) throw new AuthError(400, "Invalid project size.")
  const meta: ProjectMeta = { id: pid, name, createdAt: typeof raw.createdAt === "string" ? raw.createdAt.slice(0, 40) : new Date().toISOString(), width, height }
  if (typeof raw.gyroEnabled === "boolean") meta.gyroEnabled = raw.gyroEnabled
  return meta
}

export async function writeProject(userKey: string, raw: unknown, id?: string): Promise<ProjectMeta> {
  const meta = cleanMeta(raw, id)
  await atomicWriteText(path.join(projectDir(userKey, meta.id), "meta.json"), JSON.stringify(meta))
  return meta
}

export async function deleteProject(userKey: string, id: string) {
  await rm(projectDir(userKey, id), { recursive: true, force: true })
}

/** Strip the legacy "<name>.ca/" prefix the editor puts on paths, as the OPFS backend does. */
async function relFor(userKey: string, id: string, clientPath: string): Promise<string> {
  const meta = await readMeta(userKey, id)
  const folder = `${meta?.name || id}.ca/`
  return safeRelPath(clientPath.startsWith(folder) ? clientPath.slice(folder.length) : clientPath)
}

/** An upload that arrived shorter than the browser said it was: keeping it would store a damaged file. */
export function assertComplete(size: number, declared: number) {
  if (declared > 0 && size !== declared) throw new AuthError(400, `The upload arrived incomplete (${size} of ${declared} bytes), so it was not saved.`)
}

export async function putFile(userKey: string, id: string, clientPath: string, body: ReadableStream<Uint8Array> | null, declared = 0) {
  const base = projectDir(userKey, id)
  if (!(await readMeta(userKey, id))) throw new AuthError(404, "Project not found.")
  const rel = await relFor(userKey, id, clientPath)
  if (rel === "meta.json") throw new AuthError(400, "meta.json is reserved.")
  const full = path.join(base, ...rel.split("/"))
  within(base, full)
  await mkdir(path.dirname(full), { recursive: true })
  const tmp = `${full}.${randomBytes(4).toString("hex")}.tmp`
  const limit = maxFileBytes()
  let size = 0
  const out = createWriteStream(tmp)
  try {
    if (body) {
      const reader = body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > limit) throw new AuthError(413, `File exceeds the ${Math.round(limit / 1048576)} MB limit.`)
        if (!out.write(value)) await new Promise<void>((r) => out.once("drain", () => r()))
      }
    }
    await new Promise<void>((res, rej) => { out.once("error", rej); out.end(() => res()) })
    assertComplete(size, declared)
    await rename(tmp, full)
  } catch (e) {
    out.destroy()
    await rm(tmp, { force: true })
    throw e
  }
}

export async function openFile(userKey: string, id: string, clientPath: string) {
  const base = projectDir(userKey, id)
  const rel = await relFor(userKey, id, clientPath)
  const full = path.join(base, ...rel.split("/"))
  within(base, full)
  let s
  try {
    s = await stat(full)
  } catch {
    return null
  }
  if (!s.isFile()) return null
  return { size: s.size, isText: TEXT_EXT.test(rel), stream: Readable.toWeb(createReadStream(full)) as unknown as ReadableStream<Uint8Array> }
}

export async function removeFile(userKey: string, id: string, clientPath: string) {
  const base = projectDir(userKey, id)
  const rel = await relFor(userKey, id, clientPath)
  const full = path.join(base, ...rel.split("/"))
  within(base, full)
  await rm(full, { force: true })
}

export async function listFiles(userKey: string, id: string, prefix?: string) {
  const base = projectDir(userKey, id)
  const meta = await readMeta(userKey, id)
  const folder = `${meta?.name || id}.ca`
  const out: { path: string; type: "text" | "blob"; size: number }[] = []
  async function walk(dir: string, rel: string) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.endsWith(".tmp")) continue
      if (e.isDirectory()) await walk(path.join(dir, e.name), `${rel}${e.name}/`)
      else if (e.isFile()) {
        const r = `${rel}${e.name}`
        if (r === "meta.json") continue
        const s = await stat(path.join(dir, e.name))
        out.push({ path: `${folder}/${r}`, type: TEXT_EXT.test(r) ? "text" : "blob", size: s.size })
      }
    }
  }
  await walk(base, "")
  return prefix ? out.filter((f) => f.path.startsWith(prefix)) : out
}
