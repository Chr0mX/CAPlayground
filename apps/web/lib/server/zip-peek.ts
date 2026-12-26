import type { FileHandle } from "node:fs/promises"
import { promisify } from "node:util"
import { inflateRaw } from "node:zlib"

/**
 * Looks into a zip archive without loading it: its list of entries, and single small entries. Wallpaper files can be
 * hundreds of megabytes, and listing a folder of them must not read them all.
 */

const inflate = promisify(inflateRaw)
const END_OF_DIRECTORY = 0x06054b50
const DIRECTORY_ENTRY = 0x02014b50
const LOCAL_HEADER = 0x04034b50
const MAX_DIRECTORY_BYTES = 16 * 1024 * 1024

export interface ZipEntry {
  name: string
  method: number
  encrypted: boolean
  compressedSize: number
  size: number
  headerOffset: number
}

async function readAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const out = Buffer.alloc(length)
  let done = 0
  while (done < length) {
    const { bytesRead } = await file.read(out, done, length - done, position + done)
    if (!bytesRead) throw new Error("the file is cut short")
    done += bytesRead
  }
  return out
}

/** The archive's entries, or null for a ZIP64 archive, which is not looked into. Throws unless it is a complete zip. */
export async function readZipDirectory(file: FileHandle, fileSize: number): Promise<ZipEntry[] | null> {
  if (fileSize < 22) throw new Error("not a zip archive")
  const tail = await readAt(file, fileSize - Math.min(fileSize, 22 + 0xffff), Math.min(fileSize, 22 + 0xffff))
  let at = tail.length - 22
  while (at >= 0 && !(tail.readUInt32LE(at) === END_OF_DIRECTORY && at + 22 + tail.readUInt16LE(at + 20) <= tail.length)) at--
  if (at < 0) throw new Error("not a zip archive, or cut short")

  const count = tail.readUInt16LE(at + 10)
  const directorySize = tail.readUInt32LE(at + 12)
  const directoryOffset = tail.readUInt32LE(at + 16)
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) return null

  const end = fileSize - tail.length + at
  // Bytes placed in front of the archive move every offset by the same amount.
  const shift = end - directorySize - directoryOffset
  if (shift < 0 || directorySize > MAX_DIRECTORY_BYTES) throw new Error("the zip directory is damaged")
  const directory = await readAt(file, end - directorySize, directorySize)

  const entries: ZipEntry[] = []
  let p = 0
  for (let i = 0; i < count; i++) {
    if (p + 46 > directory.length || directory.readUInt32LE(p) !== DIRECTORY_ENTRY) throw new Error("the zip directory is damaged")
    const nameLength = directory.readUInt16LE(p + 28)
    entries.push({
      name: directory.toString("utf8", p + 46, p + 46 + nameLength).replace(/\\/g, "/"),
      method: directory.readUInt16LE(p + 10),
      encrypted: (directory.readUInt16LE(p + 8) & 1) === 1,
      compressedSize: directory.readUInt32LE(p + 20),
      size: directory.readUInt32LE(p + 24),
      headerOffset: directory.readUInt32LE(p + 42) + shift,
    })
    p += 46 + nameLength + directory.readUInt16LE(p + 30) + directory.readUInt16LE(p + 32)
  }
  return entries
}

export async function readZipEntry(file: FileHandle, entry: ZipEntry, maxBytes: number): Promise<Buffer> {
  if (entry.encrypted || entry.size > maxBytes || entry.compressedSize > maxBytes) throw new Error("this entry is not read")
  const header = await readAt(file, entry.headerOffset, 30)
  if (header.readUInt32LE(0) !== LOCAL_HEADER) throw new Error("the zip entry is damaged")
  const data = await readAt(file, entry.headerOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28), entry.compressedSize)
  if (entry.method === 0) return data
  // maxOutputLength stops an entry that unpacks to far more than it claims.
  if (entry.method === 8) return inflate(data, { maxOutputLength: maxBytes })
  throw new Error("unsupported compression")
}
