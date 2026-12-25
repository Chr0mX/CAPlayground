/**
 * A project opened for editing: the layers, states and gyro effects of each CA folder, read and written with the same
 * functions the editor uses (apps/web/lib/ca/project-format.ts).
 */
import { ASSET_MANIFEST_XML, CA_FOLDERS, INDEX_XML, buildMainCaml, caKeysFor, readMainCaml, type CaKey } from "@/lib/ca/project-format"
import type { AnyLayer, CAStateOverrides, GyroParallaxDictionary } from "@/lib/ca/types"
import { backupCaml, getMeta, readText, writeFileInProject, type ProjectMeta } from "./store.ts"

export const BASE_STATES = ["Locked", "Unlock", "Sleep"]
const DEFAULT_BACKGROUND = "#e5e7eb"

export interface CaDoc {
  layers: AnyLayer[]
  states: string[]
  stateOverrides: CAStateOverrides
  wallpaperParallaxGroups: GyroParallaxDictionary[]
  camlHeaderComments?: string
}

export interface Doc {
  meta: ProjectMeta
  gyro: boolean
  background: string
  geometryFlipped: 0 | 1
  cas: Partial<Record<CaKey, CaDoc>>
}

/** The two containers a gyro wallpaper is made of; layers outside them are not rendered. */
export function gyroContainers(width: number, height: number): AnyLayer[] {
  const size = { w: width, h: height }
  const position = { x: width / 2, y: height / 2 }
  return [
    { name: "BACKGROUND", id: "background", type: "basic", position, size, backgroundColor: DEFAULT_BACKGROUND, children: [] },
    { name: "FLOATING", id: "floating", type: "basic", position, size, children: [] },
  ]
}

const emptyCa = (layers: AnyLayer[] = []): CaDoc => ({ layers, states: [...BASE_STATES], stateOverrides: {}, wallpaperParallaxGroups: [] })

export async function loadDoc(id: string): Promise<Doc> {
  const meta = await getMeta(id)
  const gyro = meta.gyroEnabled ?? false
  const doc: Doc = { meta, gyro, background: DEFAULT_BACKGROUND, geometryFlipped: 0, cas: {} }
  // Floating first, then background, as the editor reads them: the background colour comes from the latter.
  const keys = gyro ? caKeysFor(true) : (["floating", "background"] as CaKey[])
  for (const key of keys) {
    const xml = await readText(meta, `${CA_FOLDERS[key]}/main.caml`)
    if (xml === null) {
      doc.cas[key] = emptyCa(gyro ? gyroContainers(meta.width, meta.height) : [])
      continue
    }
    // A file that cannot be read throws here, so it is never saved over.
    const read = readMainCaml(key, xml)
    const ca = emptyCa()
    ca.camlHeaderComments = read.camlHeaderComments
    if (read.root) {
      ca.layers = read.root.layers
      ca.states = read.root.states.length ? read.root.states : [...BASE_STATES]
      ca.stateOverrides = read.root.stateOverrides
      ca.wallpaperParallaxGroups = read.root.wallpaperParallaxGroups
      doc.geometryFlipped = read.root.geometryFlipped
      if (read.root.background !== undefined) doc.background = read.root.background
    }
    doc.cas[key] = ca
  }
  return doc
}

export const hasContainers = (layers: AnyLayer[]) => layers.some((l) => l.name === "BACKGROUND" || l.name === "FLOATING")

export async function saveCa(doc: Doc, key: CaKey): Promise<void> {
  const ca = doc.cas[key]
  if (!ca) throw new Error(`This project has no ${CA_FOLDERS[key]}.`)
  // The serializer writes tilt effects only next to these containers; without them it would drop the effects.
  if (key === "wallpaper" && ca.wallpaperParallaxGroups.length && !hasContainers(ca.layers)) {
    throw new Error("This gyro wallpaper has tilt effects but no BACKGROUND or FLOATING container. Saving it would drop the effects (the web editor's save does the same), so nothing was changed.")
  }
  const folder = CA_FOLDERS[key]
  const xml = buildMainCaml(
    key,
    { id: doc.meta.id, name: doc.meta.name, width: doc.meta.width, height: doc.meta.height, background: doc.background, geometryFlipped: doc.geometryFlipped },
    ca,
  )
  await backupCaml(doc.meta, folder)
  await writeFileInProject(doc.meta, `${folder}/main.caml`, xml)
  await writeFileInProject(doc.meta, `${folder}/index.xml`, INDEX_XML)
  await writeFileInProject(doc.meta, `${folder}/assetManifest.caml`, ASSET_MANIFEST_XML)
}

/** A project made in the web app but never saved in the editor has no CA files yet; an export needs all of them. */
export async function saveMissingCas(doc: Doc): Promise<void> {
  for (const key of caKeysFor(doc.gyro)) {
    if ((await readText(doc.meta, `${CA_FOLDERS[key]}/main.caml`)) === null) await saveCa(doc, key)
  }
}

/** The CA a request means: the one named, or the only sensible one. */
export function resolveCa(doc: Doc, wanted?: CaKey): { key: CaKey; ca: CaDoc } {
  const key: CaKey = wanted ?? (doc.gyro ? "wallpaper" : "floating")
  const ca = doc.cas[key]
  if (!ca) {
    throw new Error(
      doc.gyro ? 'This is a gyro project: its only CA is "wallpaper".' : 'This project has the CAs "floating" and "background" (no "wallpaper": it is not a gyro project).',
    )
  }
  return { key, ca }
}
