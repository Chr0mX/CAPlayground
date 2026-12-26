import { unpackCA, unpackDualCAZip } from "./ca-file"

/**
 * A .ca or .zip file in either layout the editor exports: Background.ca and Floating.ca together, or one package.
 * Reading a two-package archive as one package would silently keep only one of them.
 */
export async function unpackCaArchive(blob: Blob) {
  try {
    return { dual: await unpackDualCAZip(blob), single: null }
  } catch {
    return { dual: null, single: await unpackCA(blob) }
  }
}
