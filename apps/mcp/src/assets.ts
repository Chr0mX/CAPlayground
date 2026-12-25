/**
 * Pictures added to a project. Only files that really are PNG or JPEG are accepted, whatever their name says, so a
 * tool call cannot copy an arbitrary file of the computer into a project.
 */
import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import { sanitizeFilename } from "@/lib/editor/file-utils"
import { CA_FOLDERS, type CaKey } from "@/lib/ca/project-format"
import { maxFileBytes } from "@/lib/server/project-store"
import type { ImageInput } from "./layers.ts"
import { readBytes, writeFileInProject, type ProjectMeta } from "./store.ts"

export interface Picture {
  bytes: Uint8Array
  fileName: string
  mimeType: "image/png" | "image/jpeg"
  width: number
  height: number
}

export function identifyImage(bytes: Uint8Array): { mimeType: Picture["mimeType"]; width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length > 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    return { mimeType: "image/png", width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    // Walk the segments to the frame header, which holds the dimensions.
    let at = 2
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) return null
      const marker = bytes[at + 1]
      if (marker === 0xff) {
        at += 1
        continue
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        at += 2
        continue
      }
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isFrame) return { mimeType: "image/jpeg", height: view.getUint16(at + 5), width: view.getUint16(at + 7) }
      at += 2 + view.getUint16(at + 2)
    }
  }
  return null
}

export async function loadPicture(input: ImageInput): Promise<Picture> {
  if (!input.path === !input.data_base64) throw new Error("Give an image as either path or data_base64.")
  let bytes: Uint8Array
  if (input.path) {
    if (!path.isAbsolute(input.path)) throw new Error("image.path must be an absolute path.")
    const info = await stat(input.path).catch(() => null)
    if (!info?.isFile()) throw new Error(`No file at ${input.path}`)
    if (info.size > maxFileBytes()) throw new Error("That image is larger than PROJECT_MAX_FILE_MB allows.")
    bytes = new Uint8Array(await readFile(input.path))
  } else {
    if (!input.file_name) throw new Error("file_name is required with data_base64.")
    bytes = new Uint8Array(Buffer.from(input.data_base64!, "base64"))
    if (bytes.length > maxFileBytes()) throw new Error("That image is larger than PROJECT_MAX_FILE_MB allows.")
  }
  const info = identifyImage(bytes)
  if (!info || !info.width || !info.height) throw new Error("Only PNG and JPEG images are accepted (checked by their content).")
  const wanted = input.file_name || path.basename(input.path!)
  const stem = sanitizeFilename(wanted).replace(/\.(png|jpe?g)$/i, "").replace(/^\.+/, "") || "image"
  return { bytes, fileName: `${stem}.${info.mimeType === "image/png" ? "png" : "jpg"}`, ...info }
}

/** Stores a picture in a CA's assets and returns the `src` that layers use. Identical files are stored once. */
export async function addAsset(meta: ProjectMeta, key: CaKey, picture: Picture): Promise<string> {
  const stem = picture.fileName.replace(/\.[^.]+$/, "")
  const ext = picture.fileName.slice(stem.length)
  for (let i = 0; ; i++) {
    const name = i ? `${stem}-${i}${ext}` : picture.fileName
    const rel = `${CA_FOLDERS[key]}/assets/${name}`
    const existing = await readBytes(meta, rel)
    if (existing && !Buffer.from(existing).equals(Buffer.from(picture.bytes))) continue
    if (!existing) await writeFileInProject(meta, rel, picture.bytes)
    return `assets/${name}`
  }
}
