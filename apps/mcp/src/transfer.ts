/**
 * Getting wallpapers in and out. These follow what the web app does: export as components/editor/ExportDialog.tsx,
 * import as the Projects page (app/projects/page.tsx). Change them together.
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import JSZip from "jszip"
import { unpackCA, unpackDualCAZip, unpackTendies } from "@/lib/ca/ca-file"
import { ASSET_MANIFEST_XML, CA_FOLDERS, INDEX_XML, caKeysFor, type CaKey } from "@/lib/ca/project-format"
import { serializeCAML } from "@/lib/ca/serialize/serializeCAML"
import { fillPackage, PACKAGE_FILE } from "@/lib/ca/tendies-package"
import { collectReferencedAssets, normalize } from "@/lib/editor/file-utils"
import { importsDir, listLibrary, listUserImports, safeFileName } from "@/lib/server/import-store"
import { maxFileBytes } from "@/lib/server/project-store"
import { hasContainers, loadDoc, saveMissingCas } from "./document.ts"
import { listProjects, projectFiles, readBytes, removeProject, roots, saveMeta, writeFileInProject, type ProjectMeta } from "./store.ts"

const TEMPLATES = fileURLToPath(new URL("../../web/public/templates/", import.meta.url))

const WALLPAPER_DIR = "7400.WWDC_2022-390w-844h@3x~iphone.wallpaper"
const TEMPLATE_GYRO_CA = `descriptors/99990000-0000-0000-0000-000000000000/versions/0/contents/${WALLPAPER_DIR}/wallpaper.ca`
const TEMPLATE_CA: Record<"floating" | "background", string> = {
  floating: `descriptors/09E9B685-7456-4856-9C10-47DF26B76C33/versions/1/contents/${WALLPAPER_DIR}/7400.WWDC_2022_Floating-390w-844h@3x~iphone.ca`,
  background: `descriptors/09E9B685-7456-4856-9C10-47DF26B76C33/versions/1/contents/${WALLPAPER_DIR}/7400.WWDC_2022_Background-390w-844h@3x~iphone.ca`,
}

/** The project's CA files without the assets no layer uses (the editor deletes those before it exports). */
async function caFiles(meta: ProjectMeta): Promise<Record<CaKey, { path: string; data: Uint8Array }[]>> {
  const doc = await loadDoc(meta.id)
  await saveMissingCas(doc)
  const all = await projectFiles(meta)
  const out: Record<CaKey, { path: string; data: Uint8Array }[]> = { background: [], floating: [], wallpaper: [] }
  for (const key of caKeysFor(doc.gyro)) {
    const prefix = `${CA_FOLDERS[key]}/`
    const used = collectReferencedAssets(doc.cas[key]?.layers ?? [])
    for (const file of all) {
      if (!file.path.startsWith(prefix)) continue
      const rel = file.path.slice(prefix.length)
      if (rel.startsWith("assets/") && !used.has(normalize(rel.split("/assets/").pop()!.replace(/^assets\//, "")))) continue
      const data = await readBytes(meta, file.path)
      if (data) out[key].push({ path: rel, data })
    }
  }
  return out
}

async function freePath(dir: string, stem: string, ext: string): Promise<string> {
  for (let i = 0; ; i++) {
    const candidate = path.join(dir, `${stem}${i ? ` (${i})` : ""}${ext}`)
    if (!(await stat(candidate).catch(() => null))) return candidate
  }
}

export async function exportProject(meta: ProjectMeta, format: "tendies" | "ca"): Promise<{ file: string; bytes: number; source: string }> {
  const gyro = meta.gyroEnabled ?? false
  const files = await caFiles(meta)
  const keys = caKeysFor(gyro)
  let zip: JSZip
  let source: string

  if (format === "ca") {
    zip = new JSZip()
    for (const key of keys) for (const f of files[key]) zip.file(`${CA_FOLDERS[key]}/${f.path}`, f.data)
    source = "the project's CA folders"
  } else {
    // A wallpaper imported from a .tendies goes back into the package it came in, not into the template.
    const kept = gyro ? await readBytes(meta, PACKAGE_FILE) : null
    if (kept) {
      zip = (await fillPackage(new Uint8Array(kept).buffer as ArrayBuffer, files.wallpaper)) as unknown as JSZip
      source = "the package this wallpaper was imported in"
    } else {
      const template = await JSZip.loadAsync(await readFile(path.join(TEMPLATES, gyro ? "gyro-tendies.zip" : "tendies.zip")))
      zip = new JSZip()
      for (const [name, entry] of Object.entries(template.files)) if (!entry.dir) zip.file(name, await entry.async("uint8array"))
      for (const key of keys) {
        const folder = key === "wallpaper" ? TEMPLATE_GYRO_CA : TEMPLATE_CA[key]
        for (const f of files[key]) zip.file(`${folder}/${f.path}`, f.data)
      }
      source = `the ${gyro ? "gyro " : ""}tendies template`
    }
  }

  const bytes = await zip.generateAsync({ type: "uint8array" })
  const dir = path.join(roots().data, "exports")
  await mkdir(dir, { recursive: true })
  const stem = meta.name.replace(/[^a-z0-9\-_]+/gi, "-") || "Project"
  const file = await freePath(dir, stem, format === "tendies" ? ".tendies" : ".zip")
  await writeFile(file, bytes, { flag: "wx" })
  return { file, bytes: bytes.length, source }
}

export async function importSources() {
  const { data } = roots()
  const [library, userImports] = await Promise.all([listLibrary(), listUserImports()])
  return { library_folder: importsDir(), library, user_imports_folder: path.join(data, "user imports"), user_imports: userImports }
}

const IMPORTABLE = /\.(tendies|ca|zip)$/i

async function resolveImport(file: string): Promise<string> {
  if (!IMPORTABLE.test(file)) throw new Error("Only .tendies, .ca and .zip files can be imported.")
  if (path.isAbsolute(file)) return file
  const clean = safeFileName(file, IMPORTABLE)
  for (const folder of [importsDir()!, path.join(roots().data, "user imports")]) {
    const candidate = path.join(folder, clean)
    if (await stat(candidate).catch(() => null)) return candidate
  }
  throw new Error(`"${file}" is in neither the imports nor the user imports folder. Use list_import_files, or give an absolute path.`)
}

export async function uniqueName(base: string): Promise<string> {
  const taken = new Set((await listProjects()).map((p) => p.name))
  let name = base
  for (let i = 1; taken.has(name); i++) name = `${base} (${i})`
  return name
}

/** A new project id. The web app uses the time; a second import in the same millisecond must not collide. */
export async function newProjectId(): Promise<string> {
  const taken = new Set((await listProjects()).map((p) => p.id))
  let id = Date.now()
  while (taken.has(String(id))) id++
  return String(id)
}

const EMPTY_CAML = `<?xml version="1.0" encoding="UTF-8"?><caml xmlns="http://www.apple.com/CoreAnimation/1.0"/>`
const DEFAULT_BACKGROUND = "#e5e7eb"

interface Part {
  xml: string
  assets?: Record<string, { data: Blob | ArrayBuffer | string }>
}

async function writeImported(meta: ProjectMeta, parts: Partial<Record<CaKey, Part>>, warnings: string[]) {
  for (const key of caKeysFor(meta.gyroEnabled ?? false)) {
    const part = parts[key]
    const folder = CA_FOLDERS[key]
    await writeFileInProject(meta, `${folder}/main.caml`, part?.xml ?? EMPTY_CAML)
    await writeFileInProject(meta, `${folder}/index.xml`, INDEX_XML)
    await writeFileInProject(meta, `${folder}/assetManifest.caml`, ASSET_MANIFEST_XML)
    for (const [fileName, asset] of Object.entries(part?.assets ?? {})) {
      const data = asset.data instanceof Blob ? new Uint8Array(await asset.data.arrayBuffer()) : typeof asset.data === "string" ? asset.data : new Uint8Array(asset.data)
      // As in the web app, one unusable asset does not stop the import; unlike it, this says which.
      await writeFileInProject(meta, `${folder}/assets/${fileName}`, data).catch((error) => warnings.push(`Asset "${fileName}" was not imported: ${error.message}`))
    }
  }
}

export async function importWallpaper(file: string, wantedName?: string): Promise<{ meta: ProjectMeta; warnings: string[] }> {
  const source = await resolveImport(file)
  const info = await stat(source).catch(() => null)
  if (!info?.isFile()) throw new Error(`No file at ${source}`)
  if (info.size > maxFileBytes()) throw new Error("That file is larger than PROJECT_MAX_FILE_MB allows.")
  const blob = new Blob([new Uint8Array(await readFile(source))])
  const warnings: string[] = []

  const base = (wantedName || path.basename(source).replace(IMPORTABLE, "")).trim() || "Imported Wallpaper"
  const id = await newProjectId()
  const name = await uniqueName(base)

  let width: number
  let height: number
  let flipped: 0 | 1
  let gyro: boolean
  let keptPackage: Blob | undefined
  // Per CA: the parsed document to serialize, and the id its new root layer gets.
  const docs: Partial<Record<CaKey, { doc: any; rootId: string }>> = {}

  if (/\.tendies$/i.test(source)) {
    const tendies: any = await unpackTendies(blob)
    width = Math.round(tendies.project.width)
    height = Math.round(tendies.project.height)
    flipped = tendies.project.geometryFlipped
    gyro = !!tendies.wallpaper
    keptPackage = tendies.keptPackage
    if (tendies.wallpaper) docs.wallpaper = { doc: tendies.wallpaper, rootId: `${id}-Wallpaper` }
    if (tendies.floating) docs.floating = { doc: tendies.floating, rootId: `${id}-Floating` }
    if (tendies.background) docs.background = { doc: tendies.background, rootId: `${id}-Background` }
  } else {
    let dual: any = null
    let single: any = null
    if (/\.zip$/i.test(source)) {
      try {
        dual = await unpackDualCAZip(blob)
      } catch {
        single = await unpackCA(blob)
      }
    } else {
      single = await unpackCA(blob)
    }
    const project = (dual ?? single).project
    width = Math.round(project.width)
    height = Math.round(project.height)
    flipped = project.geometryFlipped ?? 0
    const root = dual ? dual.floating.root : single.root
    gyro = root?.children?.some((c: { name: string }) => c.name === "BACKGROUND" || c.name === "FLOATING") ?? false
    if (dual) {
      docs.floating = { doc: dual.floating, rootId: id }
      docs.background = { doc: dual.background, rootId: `${id}-bg` }
    } else {
      docs[gyro ? "wallpaper" : "floating"] = { doc: single, rootId: id }
    }
  }
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error("That file does not say how large its canvas is.")

  const parts: Partial<Record<CaKey, Part>> = {}
  for (const [key, { doc, rootId }] of Object.entries(docs) as [CaKey, { doc: any; rootId: string }][]) {
    const root = doc.root
    const background = root?.backgroundColor ?? DEFAULT_BACKGROUND
    const layers = Array.isArray(root.children) ? root.children : [root]
    const group = {
      id: rootId,
      name: "Root Layer",
      type: "basic",
      position: { x: Math.round(width / 2), y: Math.round(height / 2) },
      size: { w: width, h: height },
      backgroundColor: background,
      geometryFlipped: flipped,
      children: layers,
    } as any
    parts[key] = {
      xml: serializeCAML(group, { id, name, width, height, background, geometryFlipped: flipped }, doc.states, doc.stateOverrides, doc.stateTransitions, doc.wallpaperParallaxGroups),
      assets: doc.assets,
    }
  }

  const wallpaper = docs.wallpaper?.doc
  if (wallpaper?.wallpaperParallaxGroups?.length && !hasContainers(wallpaper.root.children ?? [])) {
    warnings.push("This wallpaper's tilt effects could not be kept: it has no BACKGROUND or FLOATING container (importing in the web app loses them too).")
  }

  const meta = await saveMeta({ id, name, createdAt: new Date().toISOString(), width, height, ...(gyro ? { gyroEnabled: true } : {}) } as ProjectMeta)
  try {
    if (keptPackage) await writeFileInProject(meta, PACKAGE_FILE, new Uint8Array(await keptPackage.arrayBuffer()))
    await writeImported(meta, parts, warnings)
  } catch (error) {
    await removeProject(meta.id) // nothing half-imported is left behind
    throw error
  }
  if (gyro && !keptPackage && /\.tendies$/i.test(source)) warnings.push("The package around this gyro wallpaper could not be kept; a .tendies export will use the gyro template.")
  return { meta, warnings }
}
