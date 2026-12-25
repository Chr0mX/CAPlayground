import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { Readable } from "node:stream"
import { AuthError } from "@/lib/auth/db"
import { dataRoot, maxFileBytes, storeRoot, assertComplete } from "./project-store"

/**
 * <root>/imports        read-only library of .tendies files (the owner drops files there)
 * <root>/user imports   copies of .tendies / .ca / .zip files that users imported through the editor
 */
const LIBRARY_EXT = /\.tendies$/i
const USER_EXT = /\.(tendies|ca|zip)$/i

function dirs() {
  const root = storeRoot() && dataRoot()
  if (!root) throw new AuthError(404, "Server storage is not enabled.")
  return { imports: path.join(root, "imports"), userImports: path.join(root, "user imports") }
}

export async function ensureFolders() {
  const d = dirs()
  await mkdir(d.imports, { recursive: true })
  await mkdir(d.userImports, { recursive: true })
}

/** One plain file name: no separators, no traversal, no control or Windows-hostile characters. */
export function safeFileName(name: string, ext: RegExp): string {
  const n = (name || "").normalize("NFC").trim()
  if (!n || n.length > 200 || n === "." || n === ".." || /[\\/<>:"|?*\u0000-\u001f]/.test(n) || /[. ]$/.test(n) || !ext.test(n)) {
    throw new AuthError(400, "Invalid file name.")
  }
  return n
}

async function listDir(dir: string, ext: RegExp) {
  let names: string[] = []
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const out: { name: string; size: number; modified: string }[] = []
  for (const n of names) {
    if (!ext.test(n)) continue
    try {
      const s = await stat(path.join(dir, n))
      if (s.isFile()) out.push({ name: n, size: s.size, modified: s.mtime.toISOString() })
    } catch {}
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export async function listLibrary() {
  await ensureFolders()
  return listDir(dirs().imports, LIBRARY_EXT)
}

export async function listUserImports() {
  await ensureFolders()
  return listDir(dirs().userImports, USER_EXT)
}

export async function openLibraryFile(name: string) {
  const file = path.join(dirs().imports, safeFileName(name, LIBRARY_EXT))
  try {
    const s = await stat(file)
    if (!s.isFile()) return null
    return { size: s.size, stream: Readable.toWeb(createReadStream(file)) as unknown as ReadableStream<Uint8Array> }
  } catch {
    return null
  }
}

/** Saves an uploaded import; an existing name is kept and the new file becomes "name (1).ext". */
export async function saveUserImport(name: string, body: ReadableStream<Uint8Array> | null, declared = 0): Promise<string> {
  await ensureFolders()
  const clean = safeFileName(name, USER_EXT)
  const dir = dirs().userImports
  const ext = path.extname(clean)
  const stem = clean.slice(0, clean.length - ext.length)
  let finalName = clean
  for (let i = 1; ; i++) {
    try {
      await stat(path.join(dir, finalName))
      finalName = `${stem} (${i})${ext}`
    } catch {
      break
    }
  }
  const tmp = path.join(dir, `.${randomBytes(4).toString("hex")}.tmp`)
  const out = createWriteStream(tmp)
  const limit = maxFileBytes()
  let size = 0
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
    await rename(tmp, path.join(dir, finalName))
  } catch (e) {
    out.destroy()
    await rm(tmp, { force: true })
    throw e
  }
  return finalName
}
