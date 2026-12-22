import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { Readable } from "node:stream"
import { AuthError } from "@/lib/auth/db"
import { primaryAdminId } from "@/lib/auth/users"

/**
 * Per-user project storage on disk. Layout (same shape the browser OPFS backend uses):
 *   <PROJECTS_DIR>/<user>/<projectId>/meta.json
 *   <PROJECTS_DIR>/<user>/<projectId>/<relative file path>
 * <user> is the account id, or "local" for the localhost-bypass admin.
 * Disabled unless PROJECTS_DIR is set (so serverless deployments keep browser storage).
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

export function storeRoot(): string | null {
  const r = (process.env.PROJECTS_DIR || "").trim()
  return r ? path.resolve(r) : null
}

export function maxFileBytes(): number {
  const mb = Number.parseInt(process.env.PROJECT_MAX_FILE_MB || "", 10)
  return (Number.isFinite(mb) && mb > 0 ? mb : 256) * 1024 * 1024
}

/**
 * Whose folder a request uses: the account id, except the localhost-bypass admin, who works in the
 * primary admin account's folder (so "me at the PC" and "me signed in from my phone" see the same
 * projects), or in "local" while no admin account exists.
 */
export async function ownerKey(auth: { user: { id: string }; bypass: boolean }): Promise<string> {
  if (!auth.bypass) return auth.user.id
  const key = (await primaryAdminId()) ?? "local"
  await adoptLegacyProjects(key)
  return key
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

function userDir(userKey: string): string {
  if (!USER_RE.test(userKey)) throw new AuthError(400, "Invalid user.")
  return path.join(requireRoot(), userKey)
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

/**
 * Adopts projects that predate per-account folders into `target` (the localhost admin's folder):
 *  - the older single-user layout, <root>/<projectId>/meta.json (as the fix/import-arbitrary-ca-bundles
 *    branch writes it), and
 *  - <root>/local/<projectId> when `target` is a real account.
 * Folders are moved (renamed, never copied or deleted) and an existing project of the same id is left alone.
 * Runs once per target per process.
 */
const adoptedFor = new Set<string>()
async function adoptLegacyProjects(target: string) {
  if (adoptedFor.has(target)) return
  adoptedFor.add(target)
  const root = requireRoot()
  const jobs: { from: string; id: string }[] = []
  let names: string[] = []
  try {
    names = await readdir(root)
  } catch {
    return
  }
  for (const n of names) {
    if (!ID_RE.test(n) || n === "local" || n === target) continue
    try {
      await stat(path.join(root, n, "meta.json"))
      jobs.push({ from: path.join(root, n), id: n })
    } catch {}
  }
  if (target !== "local") {
    try {
      for (const n of await readdir(path.join(root, "local"))) {
        if (ID_RE.test(n)) jobs.push({ from: path.join(root, "local", n), id: n })
      }
    } catch {}
  }
  let moved = 0
  for (const j of jobs) {
    const dest = path.join(root, target, j.id)
    try {
      await mkdir(path.join(root, target), { recursive: true })
      try { await stat(dest); continue } catch {}
      await rename(j.from, dest)
      moved++
    } catch (e) {
      console.error(`[store] could not adopt project "${j.id}":`, (e as Error).message)
    }
  }
  if (moved) console.log(`[store] moved ${moved} existing project(s) into ${path.join(root, target)}`)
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

export async function putFile(userKey: string, id: string, clientPath: string, body: ReadableStream<Uint8Array> | null) {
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
