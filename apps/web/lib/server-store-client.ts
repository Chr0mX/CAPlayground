import { csrfHeaders } from "./auth-client"
import type { IDBFileRecord, IDBProject } from "./idb"

/** Browser side of /api/store: same shapes as the OPFS and IndexedDB backends. */

export interface ServerStoreInfo {
  enabled: boolean
  userKey: string | null
  maxFileMB: number
}

let info: Promise<ServerStoreInfo> | null = null
export function serverStoreInfo(): Promise<ServerStoreInfo> {
  info ??= fetch("/api/store", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { enabled: false, userKey: null, maxFileMB: 0 }))
    .catch(() => ({ enabled: false, userKey: null, maxFileMB: 0 }))
  return info
}

/** A failed /api/store call. `status` 401 = session ended, 403 = security check, 413 = file too large. */
export class StoreError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = "StoreError"
  }
}

/** `missingOk`: for reads and deletes "not found" is an answer. For a write it means the change was not stored. */
async function call(url: string, init: RequestInit = {}, missingOk = false): Promise<Response> {
  const method = (init.method || "GET").toUpperCase()
  const headers = new Headers(init.headers)
  if (method !== "GET") for (const [k, v] of Object.entries(await csrfHeaders())) headers.set(k, v)
  const res = await fetch(url, { ...init, headers, cache: "no-store" })
  if (!res.ok && !(missingOk && res.status === 404)) {
    let msg = `Server storage error (${res.status})`
    try { msg = (await res.json()).error || msg } catch {}
    throw new StoreError(res.status, msg)
  }
  return res
}

/** An answer nobody reads stays open in the browser; the Projects page asks for files that may not exist. */
async function discard(res: Response): Promise<undefined> {
  await res.body?.cancel()
  return undefined
}

const enc = encodeURIComponent
const P = (id: string) => `/api/store/projects/${enc(id)}`
const json = (body: unknown): RequestInit => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })

export async function listProjects(): Promise<IDBProject[]> {
  return (await (await call("/api/store/projects")).json()).projects
}
export async function projectRevisions(): Promise<Record<string, string>> {
  return (await (await call("/api/store/projects?revisions=1")).json()).revisions
}
export async function getProject(id: string): Promise<IDBProject | undefined> {
  const r = await call(P(id), {}, true)
  if (r.status === 404) return discard(r)
  return (await r.json()).project
}
export async function createProject(p: IDBProject): Promise<void> {
  await call("/api/store/projects", { method: "POST", ...json(p) })
}
export async function updateProject(p: IDBProject): Promise<void> {
  await call(P(p.id), { method: "PUT", ...json(p) })
}
export async function deleteProject(id: string): Promise<void> {
  await call(P(id), { method: "DELETE" }, true)
}
export async function putText(projectId: string, path: string, data: string): Promise<void> {
  // keepalive lets small writes finish while the page is being closed (browsers cap in-flight keepalive bodies at 64 KB).
  const keepalive = new Blob([data]).size < 50_000
  await call(`${P(projectId)}/file?path=${enc(path)}`, { method: "PUT", body: data, keepalive })
}
export async function putBlob(projectId: string, path: string, data: Blob | ArrayBuffer): Promise<void> {
  await call(`${P(projectId)}/file?path=${enc(path)}`, { method: "PUT", body: data })
}
export async function getFile(projectId: string, path: string): Promise<IDBFileRecord | undefined> {
  const r = await call(`${P(projectId)}/file?path=${enc(path)}`, {}, true)
  if (r.status === 404) return discard(r)
  const type = r.headers.get("X-Cap-Type") === "text" ? "text" : "blob"
  return { id: `${projectId}:${path}`, projectId, path, type, data: type === "text" ? await r.text() : await r.arrayBuffer() }
}
export async function listFiles(projectId: string, prefix?: string): Promise<IDBFileRecord[]> {
  const q = prefix ? `?prefix=${enc(prefix)}` : ""
  const { files } = (await (await call(`${P(projectId)}/files${q}`)).json()) as { files: { path: string }[] }
  const out: IDBFileRecord[] = []
  let next = 0
  const worker = async () => {
    while (next < files.length) {
      const f = files[next++]
      const rec = await getFile(projectId, f.path)
      if (rec) out.push(rec)
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, files.length) }, worker))
  return out
}
export async function listFilePaths(projectId: string): Promise<string[]> {
  return ((await (await call(`${P(projectId)}/files`)).json()) as { files: { path: string }[] }).files.map((f) => f.path)
}
export async function deleteFile(projectId: string, path: string): Promise<void> {
  await call(`${P(projectId)}/file?path=${enc(path)}`, { method: "DELETE" }, true)
}

/** Best-effort copy of a file the user imported into <root>/user imports (failures never block the import). */
export async function saveUserImport(file: File): Promise<void> {
  try {
    await call(`/api/store/user-imports?name=${enc(file.name)}`, { method: "PUT", body: file })
  } catch {}
}
