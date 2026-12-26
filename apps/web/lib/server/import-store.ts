import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, readdir, realpath, rename, rm, stat } from "node:fs/promises"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { Readable } from "node:stream"
import { AuthError } from "@/lib/auth/db"
import { dataRoot, maxFileBytes, storeRoot, assertComplete } from "./project-store"

/**
 * <root>/imports        read-only library of .tendies / .ca files (the owner drops files there); IMPORTS_DIR moves it
 * <root>/user imports   copies of .tendies / .ca / .zip files that users imported through the editor
 */
export const LIBRARY_EXT = /\.(tendies|ca)$/i
const USER_EXT = /\.(tendies|ca|zip)$/i

/** The folder wallpaper files are dropped into: IMPORTS_DIR, else <data folder>/imports; null when there is neither. */
export function importsDir(): string | null {
  const own = (process.env.IMPORTS_DIR || "").trim().replace(/^"(.*)"$/, "$1")
  if (own) return path.resolve(own)
  const root = storeRoot() && dataRoot()
  return root ? path.join(root, "imports") : null
}

function dirs() {
  const root = storeRoot() && dataRoot()
  if (!root) throw new AuthError(404, "Server storage is not enabled.")
  return { imports: importsDir()!, userImports: path.join(root, "user imports") }
}

/** Dotfiles and the "~" files programs leave while working are not wallpapers. */
export const hidden = (name: string) => name.startsWith(".") || name.startsWith("~")

/**
 * The real file behind `name` directly inside `dir`, or null. A hidden name, a name with a path in it, or a link that
 * leads out of the folder or to another kind of file, is refused.
 */
export async function fileInside(dir: string, name: string, ext: RegExp): Promise<{ real: string; size: number; mtimeMs: number } | null> {
  if (!name || name !== path.basename(name) || hidden(name) || !ext.test(name)) return null
  try {
    const root = await realpath(dir)
    const real = await realpath(path.join(root, name))
    const rel = path.relative(root, real)
    if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) || !ext.test(real)) return null
    const s = await stat(real)
    return s.isFile() ? { real, size: s.size, mtimeMs: s.mtimeMs } : null
  } catch {
    return null
  }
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
    const file = await fileInside(dir, n, ext)
    if (file) out.push({ name: n, size: file.size, modified: new Date(file.mtimeMs).toISOString() })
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
  const file = await fileInside(dirs().imports, safeFileName(name, LIBRARY_EXT), LIBRARY_EXT)
  if (!file) return null
  return { size: file.size, stream: Readable.toWeb(createReadStream(file.real)) as unknown as ReadableStream<Uint8Array> }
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
