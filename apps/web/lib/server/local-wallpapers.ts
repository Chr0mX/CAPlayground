import { createHash } from "node:crypto"
import { mkdir, open, readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { fileInside, hidden, importsDir, LIBRARY_EXT } from "./import-store"
import { readZipDirectory, readZipEntry, type ZipEntry } from "./zip-peek"

/**
 * The wallpaper files in the imports folder, for the gallery's Local tab. Nothing here takes a path or file name from a
 * request: a request names a wallpaper by its id, which is looked up among the files actually in the folder.
 */

export const LOCAL_EXTENSIONS = [".tendies", ".ca"]

const SIDECAR_EXT = /\.(png|jpe?g|webp|gif)$/i
const SIDECAR_ORDER = ["png", "jpg", "jpeg", "webp", "gif"]
const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024
const MAX_CACHED_THUMBNAIL_BYTES = 48 * 1024 * 1024
/** Longest side of a picture taken from inside a wallpaper: enough for a card on a 3x phone screen. */
const PREVIEW_PIXELS = 640
/** Raise when thumbnails are made differently, so that browsers, which keep them for a year, ask again. */
const THUMBNAIL_FORMAT = 2

export interface LocalWallpaper {
  id: string
  fileName: string
  name: string
  format: "tendies" | "ca"
  size: number
  mtimeMs: number
  /** Changes whenever the thumbnail may have; null when there is nothing to make one from. */
  thumbnailVersion: string | null
}

interface Found extends LocalWallpaper {
  real: string
  sidecar: { name: string; mtimeMs: number; size: number } | null
  images: ZipEntry[]
}

interface Inspection {
  problem?: string
  /** Pictures inside the archive that could serve as a thumbnail, best first. */
  images: ZipEntry[]
}

interface Picture {
  bytes: Buffer
  type: string
  /** The wallpaper's own art, unchanged: only those who may download the wallpaper may have it. */
  original: boolean
}

// Route bundles each get their own copy of a module, so the caches live on globalThis.
const gm = globalThis as unknown as { __capLocal?: { inspected: Map<string, Inspection>; thumbnails: Map<string, Picture>; refused: Set<string> } }
const cache = (gm.__capLocal ??= { inspected: new Map(), thumbnails: new Map(), refused: new Set() })

const digest = (text: string, length: number) => createHash("sha256").update(text).digest("hex").slice(0, length)

export const localId = (fileName: string) => `local-${digest(fileName, 16)}`

/** "Snow_Fall+v2.tendies" -> "Snow Fall v2" */
const displayName = (fileName: string) => fileName.replace(LIBRARY_EXT, "").replace(/[_+]+/g, " ").replace(/\s+/g, " ").trim() || fileName

function imageType(bytes: Buffer): string | null {
  if (bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47) return "image/png"
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
  if (bytes.toString("ascii", 0, 4) === "GIF8") return "image/gif"
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp"
  return null
}

/** Pictures named like a preview first, then the wallpaper's own assets, the largest (usually its background) first. */
function thumbnailCandidates(entries: ZipEntry[]): ZipEntry[] {
  const score = (e: ZipEntry) => (/(preview|snapshot|thumb|cover)[^/]*$/i.test(e.name) ? 2 : /(^|\/)assets\//i.test(e.name) ? 1 : 0)
  return entries
    .filter((e) => SIDECAR_EXT.test(e.name) && !/(^|\/)(__MACOSX\/|\._)/.test(e.name) && !e.encrypted && e.size > 0 && e.size <= MAX_THUMBNAIL_BYTES && (e.method === 0 || e.method === 8))
    .sort((a, b) => score(b) - score(a) || b.size - a.size)
    .slice(0, 3)
}

async function inspect(real: string, size: number, format: "tendies" | "ca"): Promise<Inspection> {
  const file = await open(real, "r")
  try {
    let entries: ZipEntry[] | null
    try {
      entries = await readZipDirectory(file, size)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code) throw e // a read failure, not a verdict on the file
      return { problem: (e as Error).message, images: [] }
    }
    if (!entries) return { images: [] }
    // The same documents the editor's importers look for.
    const document = format === "ca" ? /\.(caml|xml)$/i : /\.caml$/i
    if (!entries.some((e) => document.test(e.name))) return { problem: "no wallpaper document inside", images: [] }
    return { images: thumbnailCandidates(entries) }
  } finally {
    await file.close()
  }
}

/** The names of the folder by their lower-case form, to find a picture beside a wallpaper whatever its case. */
const byLowerCase = (names: string[]) => new Map(names.map((name) => [name.toLowerCase(), name]))

/** One file of the folder as a wallpaper, or null (with a warning) if it cannot be used. */
async function examine(dir: string, fileName: string, names: Map<string, string>, seen?: Set<string>): Promise<Found | null> {
  const file = await fileInside(dir, fileName, LIBRARY_EXT)
  if (!file) {
    if (!cache.refused.has(fileName)) console.warn(`[local] skipped "${fileName}": not a file inside the folder`)
    cache.refused.add(fileName)
    return null
  }
  const format = fileName.toLowerCase().endsWith(".ca") ? "ca" : "tendies"
  const key = `${file.real}|${file.mtimeMs}|${file.size}`
  seen?.add(key)
  let inspection = cache.inspected.get(key)
  if (!inspection) {
    try {
      inspection = await inspect(file.real, file.size, format)
    } catch (e) {
      console.warn(`[local] skipped "${fileName}": ${(e as Error).message}`)
      return null // not cached: a locked or unreadable file may be fine next time
    }
    cache.inspected.set(key, inspection)
    if (inspection.problem) console.warn(`[local] skipped "${fileName}": ${inspection.problem}`)
  }
  if (inspection.problem) return null

  const stem = fileName.replace(LIBRARY_EXT, "").toLowerCase()
  let sidecar: Found["sidecar"] = null
  for (const ext of SIDECAR_ORDER) {
    const match = names.get(`${stem}.${ext}`)
    const found = match ? await fileInside(dir, match, SIDECAR_EXT) : null
    if (match && found && found.size <= MAX_THUMBNAIL_BYTES) {
      sidecar = { name: match, mtimeMs: found.mtimeMs, size: found.size }
      break
    }
  }
  return {
    id: localId(fileName),
    fileName,
    name: displayName(fileName),
    format,
    size: file.size,
    mtimeMs: file.mtimeMs,
    real: file.real,
    sidecar,
    images: inspection.images,
    thumbnailVersion: sidecar || inspection.images.length ? digest(`${THUMBNAIL_FORMAT}|${key}|${sidecar ? `${sidecar.name}|${sidecar.mtimeMs}|${sidecar.size}` : ""}`, 16) : null,
  }
}

async function readNames(dir: string) {
  // Created when missing, as the other storage folders are.
  await mkdir(dir, { recursive: true })
  return readdir(dir, { withFileTypes: true })
}

/** `dir` is null when server storage is off. Unpacked .ca folders are only counted: the editor opens zip files. */
export async function listLocalWallpapers(): Promise<{ dir: string | null; items: LocalWallpaper[]; unpackedFolders: number }> {
  const dir = importsDir()
  if (!dir) return { dir, items: [], unpackedFolders: 0 }
  const entries = await readNames(dir)
  const names = byLowerCase(entries.map((e) => e.name))
  const seen = new Set<string>()
  const items: LocalWallpaper[] = []
  let unpackedFolders = 0
  for (const entry of entries) {
    if (hidden(entry.name) || !LIBRARY_EXT.test(entry.name)) continue
    if (entry.isDirectory()) {
      unpackedFolders++
      continue
    }
    const found = await examine(dir, entry.name, names, seen)
    if (!found) continue
    const { real: _real, sidecar: _sidecar, images: _images, ...wallpaper } = found
    items.push(wallpaper)
  }
  // Files that are gone or have changed since: what was learnt about them is of no more use.
  for (const key of cache.inspected.keys()) if (!seen.has(key)) cache.inspected.delete(key)
  return { dir, items: items.sort((a, b) => a.name.localeCompare(b.name)), unpackedFolders }
}

export async function findLocalWallpaper(id: string): Promise<Found | null> {
  const dir = importsDir()
  if (!dir) return null
  const names = (await readNames(dir)).map((e) => e.name)
  const fileName = names.find((n) => !hidden(n) && LIBRARY_EXT.test(n) && localId(n) === id)
  return fileName ? examine(dir, fileName, byLowerCase(names)) : null
}

/**
 * A small copy of a picture, or null when it cannot be redrawn (sharp is a native module, and the picture may be
 * damaged).
 */
async function shrunk(bytes: Buffer): Promise<Buffer | null> {
  try {
    const sharp = (await import("sharp")).default
    return await sharp(bytes)
      .autoOrient()
      .resize(PREVIEW_PIXELS, PREVIEW_PIXELS, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer()
  } catch (e) {
    console.warn(`[local] cannot make a small preview: ${(e as Error).message}`)
    return null
  }
}

/** The sidecar picture if there is a usable one, else a small copy of a picture from inside the archive. */
export async function readLocalThumbnail(id: string): Promise<(Picture & { version: string; mtimeMs: number; wallpaper: { id: string; name: string } }) | null> {
  const found = await findLocalWallpaper(id)
  if (!found?.thumbnailVersion) return null
  const version = found.thumbnailVersion
  const mtimeMs = found.sidecar?.mtimeMs ?? found.mtimeMs
  const about = { version, mtimeMs, wallpaper: { id: found.id, name: found.name } }
  const cached = cache.thumbnails.get(version)
  if (cached) {
    cache.thumbnails.delete(version) // re-inserted below: the Map's order is the eviction order
    cache.thumbnails.set(version, cached)
    return { ...cached, ...about }
  }

  let picture: Picture | null = null
  if (found.sidecar) {
    const file = await fileInside(importsDir()!, found.sidecar.name, SIDECAR_EXT)
    if (file && file.size <= MAX_THUMBNAIL_BYTES) {
      const bytes = await readFile(file.real)
      const type = imageType(bytes)
      if (type) picture = { bytes, type, original: false }
      else console.warn(`[local] "${path.basename(file.real)}" is not a picture; ignored`)
    }
  }
  if (!picture && found.images.length) {
    const file = await open(found.real, "r")
    try {
      for (const entry of found.images) {
        try {
          const bytes = await readZipEntry(file, entry, MAX_THUMBNAIL_BYTES)
          const type = imageType(bytes)
          if (type) {
            const small = await shrunk(bytes)
            picture = small ? { bytes: small, type: "image/webp", original: false } : { bytes, type, original: true }
            break
          }
        } catch (e) {
          console.warn(`[local] no picture from "${found.fileName}" entry "${entry.name}": ${(e as Error).message}`)
        }
      }
    } finally {
      await file.close()
    }
  }
  if (!picture) return null

  cache.thumbnails.set(version, picture)
  let total = [...cache.thumbnails.values()].reduce((n, t) => n + t.bytes.length, 0)
  for (const [key, value] of cache.thumbnails) {
    if (total <= MAX_CACHED_THUMBNAIL_BYTES) break
    cache.thumbnails.delete(key)
    total -= value.bytes.length
  }
  return { ...picture, ...about }
}
