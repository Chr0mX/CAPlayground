import type { AnyLayer, CAStateOverrides, GyroParallaxDictionary } from "./types"
import { parseCAML, parseStateOverrides, parseStates, parseWallpaperParallaxGroups } from "./caml"
import { serializeCAML } from "./serialize/serializeCAML"

/**
 * How a project is laid out on storage, shared by the editor (components/editor/editor-context.tsx) and the MCP
 * server (apps/mcp), so both write the same files:
 *   <CA folder>/main.caml, index.xml, assetManifest.caml, assets/...
 * with Background.ca + Floating.ca for a normal project, or Wallpaper.ca for a gyro one.
 * main.caml holds a "Root Layer" the size of the canvas whose children are the layers the editor shows.
 */

export type CaKey = "background" | "floating" | "wallpaper"

export const CA_FOLDERS: Record<CaKey, string> = { background: "Background.ca", floating: "Floating.ca", wallpaper: "Wallpaper.ca" }

export const caKeysFor = (gyro: boolean): CaKey[] => (gyro ? ["wallpaper"] : ["background", "floating"])

export const INDEX_XML = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n  <string>main.caml</string>\n</dict>\n</plist>`

export const ASSET_MANIFEST_XML = `<?xml version="1.0" encoding="UTF-8"?>\n\n<caml xmlns="http://www.apple.com/CoreAnimation/1.0">\n  <MicaAssetManifest>\n    <modules type="NSArray"/>\n  </MicaAssetManifest>\n</caml>`

export interface CaMeta {
  id: string
  name: string
  width: number
  height: number
  background?: string
  geometryFlipped?: 0 | 1
}

export interface CaContent {
  layers: AnyLayer[]
  states?: string[]
  stateOverrides?: CAStateOverrides
  wallpaperParallaxGroups?: GyroParallaxDictionary[]
  camlHeaderComments?: string
}

/** Spring transitions for the properties that need one to animate between states. */
export function buildStateTransitions(stateNames: string[] | undefined, overrides: CAStateOverrides | undefined) {
  const result: Array<{ fromState: string; toState: string; elements: Array<{ targetId: string; keyPath: string; animation?: any }> }> = []
  if (!overrides) return result
  const allowed = new Set(["opacity", "cornerRadius", "zPosition"])
  const names = (stateNames || []).filter((n) => n && n !== "Base State")
  for (const st of names) {
    const ovs = (overrides[st] || []).filter((o) => allowed.has(o.keyPath))
    const els = ovs.map((o) => ({ targetId: o.targetId, keyPath: o.keyPath, animation: { type: "CASpringAnimation", damping: 50, mass: 2, stiffness: 300, velocity: 0, mica_autorecalculatesDuration: 1, keyPath: o.keyPath, duration: 0.8, fillMode: "backwards" } }))
    result.push({ fromState: "*", toState: st, elements: els })
    result.push({ fromState: st, toState: "*", elements: els })
  }
  return result
}

/** The text of one CA folder's main.caml. */
export function buildMainCaml(key: CaKey, meta: CaMeta, content: CaContent): string {
  const rootBase: AnyLayer = {
    id: meta.id,
    name: "Root Layer",
    type: "basic",
    position: { x: Math.round((meta.width || 0) / 2), y: Math.round((meta.height || 0) / 2) },
    size: { w: meta.width || 0, h: meta.height || 0 },
    geometryFlipped: meta.geometryFlipped ?? 0,
    children: content.layers || [],
  }
  // The floating layer has no colour of its own behind it.
  const root = key === "floating" ? rootBase : { ...rootBase, backgroundColor: meta.background }

  let caml = serializeCAML(
    root,
    {
      id: meta.id,
      name: meta.name,
      width: meta.width,
      height: meta.height,
      background: meta.background,
      geometryFlipped: meta.geometryFlipped ?? 0,
    },
    content.states,
    content.stateOverrides,
    buildStateTransitions(content.states, content.stateOverrides),
    content.wallpaperParallaxGroups,
  )
  if (content.camlHeaderComments) {
    caml = caml.replace('<?xml version="1.0" encoding="UTF-8"?>', `<?xml version="1.0" encoding="UTF-8"?>\n${content.camlHeaderComments}`)
  }
  return caml
}

export interface ReadCaml {
  camlHeaderComments?: string
  /** null when the file holds no layer at all. */
  root: {
    layers: AnyLayer[]
    states: string[]
    stateOverrides: CAStateOverrides
    wallpaperParallaxGroups: GyroParallaxDictionary[]
    geometryFlipped: 0 | 1
    background?: string
  } | null
}

/** Reads a main.caml the way the editor does. Throws when the file is not valid XML. */
export function readMainCaml(key: CaKey, xml: string): ReadCaml {
  const xmlDeclMatch = xml.match(/^<\?xml[^>]+\?>/)
  const afterXmlDecl = xmlDeclMatch ? xml.substring(xmlDeclMatch[0].length) : xml
  const camlHeaderComments = afterXmlDecl.match(/^\s*(<!--[\s\S]*?-->\s*)/)?.[1].trim()

  // A cut-off file parses partly and without an exception.
  if (new DOMParser().parseFromString(xml, "application/xml").getElementsByTagName("parsererror").length) {
    throw new Error(`${CA_FOLDERS[key]}/main.caml is not valid XML`)
  }
  const rootLayer = parseCAML(xml) as any
  if (!rootLayer) return { camlHeaderComments, root: null }
  return {
    camlHeaderComments,
    root: {
      layers: rootLayer.name === "Root Layer" && Array.isArray(rootLayer.children) ? rootLayer.children : [rootLayer],
      states: parseStates(xml),
      stateOverrides: parseStateOverrides(xml),
      wallpaperParallaxGroups: key === "wallpaper" ? parseWallpaperParallaxGroups(xml) : [],
      geometryFlipped: rootLayer.geometryFlipped ?? 0,
      // The colour behind everything is stored on the root layer (the floating layer has none of its own).
      background: key !== "floating" && typeof rootLayer.backgroundColor === "string" ? rootLayer.backgroundColor : undefined,
    },
  }
}
