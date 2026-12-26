/** The MCP tools. Each edit loads the project, changes it and saves the one CA it touched. */
import "./dom.ts" // must come before anything from apps/web
import { McpServer } from "@modelcontextprotocol/server"
import { serveStdio } from "@modelcontextprotocol/server/stdio"
import * as z from "zod"
import { CA_FOLDERS, caKeysFor, type CaKey } from "@/lib/ca/project-format"
import type { AnyLayer, CAStateOverride, KeyPath } from "@/lib/ca/types"
import { devices } from "@/lib/devices"
import { insertInTree, insertIntoSelected, removeFromTree, updateInTree } from "@/lib/editor/layer-utils"
import { addAsset, identifyImage, loadPicture } from "./assets.ts"
import { BASE_STATES, hasContainers, loadDoc, resolveCa, saveCa, saveMissingCas, type CaDoc, type Doc } from "./document.ts"
import {
  allLayers,
  checkProps,
  hexColor,
  layerName,
  LAYER_TYPES,
  layerProps,
  newEmitterCell,
  newLayer,
  pathTo,
  requireLayer,
  toLayerPatch,
  type EmitterCellInput,
  type ImageInput,
  imageInput,
  type LayerProps,
} from "./layers.ts"
import { listProjects, projectFiles, readBytes, roots, saveMeta, trashProject, withProject, getMeta, type ProjectMeta } from "./store.ts"
import { exportProject, importSources, importWallpaper, newProjectId, uniqueName } from "./transfer.ts"

const INSTRUCTIONS = `CAPlayground makes iOS Core Animation wallpapers. These tools read and edit the projects the CAPlayground web app uses.

Coordinates are canvas points. Unless a project says geometry_flipped = 1, the origin is the bottom-left corner and y grows upwards. A layer's position is where its centre (anchorPoint 0.5, 0.5) sits inside its parent. Angles are degrees. Later siblings draw on top.

A normal project has two CAs: "background" (behind the lock screen clock) and "floating" (in front of it); layer tools default to "floating". A gyro project has one CA, "wallpaper", holding the containers BACKGROUND and FLOATING: only layers inside them are rendered, and tilt effects (set_parallax) go on transform layers.

States: a layer's own properties are its base look; set_state_value changes a property in Locked, Unlock or Sleep, and iOS animates between them.

You cannot see a rendering. After editing, tell the person to open or reload the project in the web editor to check it. If the project is already open in a browser tab, that tab must be reloaded before they touch it, or its autosave overwrites your changes.`

/** Lock key for creating projects, so two calls cannot pick the same id or name. */
const CREATE = "new project"

const projectId = z.string().describe("Project id from list_projects")
const caKey = z.enum(["background", "floating", "wallpaper"]).optional().describe('Which CA. Default: "floating", or "wallpaper" in a gyro project')
const layerId = z.string().describe("Layer id from get_project")

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 1) }] })

const summary = (m: ProjectMeta) => ({ id: m.id, name: m.name, width: m.width, height: m.height, gyro: m.gyroEnabled ?? false, created: m.createdAt })

const DEFAULTS: Record<string, unknown> = { zPosition: 0, rotation: 0, rotationX: 0, rotationY: 0, cornerRadius: 0, opacity: 1, speed: 1, scale: 1, visible: true }

/** A layer without the values that are only defaults, so a large wallpaper stays readable. */
function compact(layer: AnyLayer, depth: number): Record<string, unknown> {
  const out: Record<string, unknown> = { id: layer.id, type: layer.type, name: layer.name }
  for (const [key, value] of Object.entries(layer)) {
    if (key === "children" || key in out || value === undefined || DEFAULTS[key] === value || (Array.isArray(value) && !value.length && key === "animations")) continue
    out[key] = value
  }
  const children = layer.children ?? []
  if (children.length) out.children = depth > 0 ? children.map((c) => compact(c, depth - 1)) : `${children.length} not shown: call get_project with layer_id "${layer.id}"`
  return out
}

const rounded = (_key: string, v: unknown) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v)

/** Loads, edits and saves one CA of a project, one call at a time per project. */
function edit<T>(id: string, ca: CaKey | undefined, change: (ca: CaDoc, doc: Doc, key: CaKey) => T | Promise<T>): Promise<T> {
  return withProject(id, async () => {
    const doc = await loadDoc(id)
    const target = resolveCa(doc, ca)
    const result = await change(target.ca, doc, target.key)
    await saveCa(doc, target.key)
    await saveMissingCas(doc)
    return result
  })
}

const isContainer = (doc: Doc, layer: AnyLayer) => doc.gyro && (layer.name === "BACKGROUND" || layer.name === "FLOATING")

function assertRenderedPlace(doc: Doc, layers: AnyLayer[], parentId: string) {
  // Imported wallpapers can be built differently; the rule applies where the containers exist.
  if (!doc.gyro || !hasContainers(layers)) return
  if (!pathTo(layers, parentId)?.some((l) => isContainer(doc, l))) throw new Error("In a gyro project layers go inside the BACKGROUND or FLOATING container.")
}

function assertFreeName(doc: Doc, layers: AnyLayer[], name: string, self?: string) {
  if (doc.gyro && allLayers(layers).some((l) => l.name === name && l.id !== self)) {
    throw new Error(`A gyro project finds layers by name, and "${name}" is taken.`)
  }
}

async function cellsFrom(doc: Doc, key: CaKey, cells: EmitterCellInput[]) {
  const out = []
  for (const cell of cells) {
    let src = cell.src
    if (cell.image) src = await addAsset(doc.meta, key, await loadPicture(cell.image))
    else if (src) await assertAsset(doc.meta, key, src)
    else throw new Error("Every emitter cell needs a picture: give image or src.")
    out.push(newEmitterCell(cell, src!))
  }
  return out
}

async function assertAsset(meta: ProjectMeta, key: CaKey, src: string) {
  if (!/^assets\/[^/]+$/.test(src) || !(await readBytes(meta, `${CA_FOLDERS[key]}/${src}`))) {
    throw new Error(`There is no asset "${src}" in ${CA_FOLDERS[key]}.`)
  }
}

/* ---------------- state values ---------------- */

const STATE_KEYS = [
  "position.x",
  "position.y",
  "zPosition",
  "bounds.size.width",
  "bounds.size.height",
  "transform.rotation.z",
  "transform.rotation.x",
  "transform.rotation.y",
  "transform.scale.xy",
  "opacity",
  "cornerRadius",
  "backgroundColor",
] as const

function baseValue(layer: AnyLayer, keyPath: (typeof STATE_KEYS)[number]): string | number {
  const values: Record<(typeof STATE_KEYS)[number], string | number> = {
    "position.x": layer.position.x,
    "position.y": layer.position.y,
    zPosition: layer.zPosition ?? 0,
    "bounds.size.width": layer.size.w,
    "bounds.size.height": layer.size.h,
    "transform.rotation.z": layer.rotation ?? 0,
    "transform.rotation.x": layer.rotationX ?? 0,
    "transform.rotation.y": layer.rotationY ?? 0,
    "transform.scale.xy": layer.scale ?? 1,
    opacity: layer.opacity ?? 1,
    cornerRadius: layer.cornerRadius ?? 0,
    backgroundColor: layer.backgroundColor ?? "#ffffff",
  }
  return values[keyPath]
}

/* ---------------- animations ---------------- */

const ANIMATION_KEYS = [
  "position",
  "position.x",
  "position.y",
  "transform.translation.x",
  "transform.translation.y",
  "transform.rotation.x",
  "transform.rotation.y",
  "transform.rotation.z",
  "transform.scale.xy",
  "opacity",
  "bounds",
  "anchorPoint.x",
  "anchorPoint.y",
  "colors",
  "backgroundColor",
] as const satisfies readonly KeyPath[]

function checkValues(layer: AnyLayer, keyPath: KeyPath, values: unknown[]) {
  const point = z.object({ x: z.number(), y: z.number() }).strict()
  const rect = z.object({ w: z.number().min(0), h: z.number().min(0) }).strict()
  let schema: z.ZodType = z.number().finite()
  let want = "numbers"
  if (keyPath === "position") [schema, want] = [point, "{x, y} points"]
  else if (keyPath === "bounds") [schema, want] = [rect, "{w, h} sizes"]
  else if (keyPath === "backgroundColor") [schema, want] = [hexColor, "#rrggbb colours"]
  else if (keyPath === "colors") {
    if (layer.type !== "gradient") throw new Error('Only a gradient layer can animate "colors".')
    const stops = layer.colors.length
    schema = z.array(z.object({ color: hexColor, opacity: z.number().min(0).max(1) }).strict()).length(stops)
    want = `lists of ${stops} {color, opacity} stops`
  }
  if (!values.every((v) => schema.safeParse(v).success)) throw new Error(`The values of "${keyPath}" must be ${want}.`)
}

const PARALLAX_KEYS = [
  "position.x",
  "position.y",
  "transform.translation.x",
  "transform.translation.y",
  "transform.rotation.x",
  "transform.rotation.y",
  "transform.rotation.z",
  "anchorPoint.x",
  "anchorPoint.y",
] as const

/* ---------------- the server ---------------- */

function createServer(): McpServer {
  const server = new McpServer({ name: "caplayground", version: "1.0.0" }, { instructions: INSTRUCTIONS })
  const read = { readOnlyHint: true }

  server.registerTool("list_projects", { description: "List the wallpaper projects.", annotations: read }, async () => {
    const all = await listProjects()
    return text({ folder: roots().projects, projects: all.map(summary) })
  })

  server.registerTool("list_devices", { description: "List the device names create_project accepts, with their canvas size in points.", annotations: read }, async () =>
    text(devices.map((d) => `${d.name}: ${d.width}x${d.height}`).join("\n")),
  )

  server.registerTool(
    "create_project",
    {
      description: "Create an empty wallpaper project. Give a device name, or width and height (default: iPhone 16).",
      inputSchema: z
        .object({
          name: z.string().min(1).max(100),
          device: z.string().optional(),
          width: z.number().int().min(1).max(5000).optional(),
          height: z.number().int().min(1).max(5000).optional(),
          gyro: z.boolean().optional().describe("A wallpaper that reacts to tilting the phone"),
          background: hexColor.optional().describe("Colour behind everything (default #e5e7eb)"),
        })
        .strict(),
    },
    async ({ name, device, width, height, gyro, background }) => withProject(CREATE, async () => {
      let size = { w: width, h: height }
      if (device || (!width && !height)) {
        const wanted = device ?? "iPhone 16"
        const found = devices.find((d) => d.name.toLowerCase() === wanted.toLowerCase())
        if (!found) throw new Error(`Unknown device "${wanted}". list_devices shows the names.`)
        size = { w: found.width, h: found.height }
      }
      if (!size.w || !size.h) throw new Error("Give both width and height, or a device.")
      const meta = await saveMeta({
        id: await newProjectId(),
        name: await uniqueName(name.trim()),
        createdAt: new Date().toISOString(),
        width: size.w,
        height: size.h,
        ...(gyro ? { gyroEnabled: true } : {}),
      } as ProjectMeta)
      const doc = await loadDoc(meta.id)
      if (background) {
        doc.background = background
        const container = doc.cas.wallpaper?.layers.find((l) => l.name === "BACKGROUND")
        if (container) container.backgroundColor = background
      }
      for (const key of caKeysFor(doc.gyro)) await saveCa(doc, key)
      return text({ created: summary(meta) })
    }),
  )

  server.registerTool(
    "get_project",
    {
      description: "Read a project: its layer tree, state values, animations, tilt effects and asset files. Properties at their default are left out.",
      inputSchema: z
        .object({
          project_id: projectId,
          ca: z.enum(["background", "floating", "wallpaper"]).optional().describe("Only this CA"),
          layer_id: z.string().optional().describe("Only this layer and what is inside it"),
          depth: z.number().int().min(0).max(30).optional().describe("How many levels of sublayers to include (default 6)"),
        })
        .strict(),
      annotations: read,
    },
    async ({ project_id, ca, layer_id, depth = 6 }) => {
      const doc = await loadDoc(project_id)
      const files = await projectFiles(doc.meta)
      const keys = ca ? [resolveCa(doc, ca).key] : caKeysFor(doc.gyro)
      const cas: Record<string, unknown> = {}
      for (const key of keys) {
        const current = doc.cas[key]!
        const shown = layer_id ? allLayers(current.layers).filter((l) => l.id === layer_id) : current.layers
        if (layer_id && !shown.length) continue
        const prefix = `${CA_FOLDERS[key]}/assets/`
        cas[key] = {
          layers: shown.map((l) => compact(l, depth)),
          states: current.states,
          state_values: current.stateOverrides,
          ...(current.wallpaperParallaxGroups.length ? { parallax: current.wallpaperParallaxGroups } : {}),
          assets: files.filter((f) => f.path.startsWith(prefix)).map((f) => ({ file: f.path.slice(prefix.length), bytes: f.size })),
        }
      }
      if (layer_id && !Object.keys(cas).length) throw new Error(`No layer with id "${layer_id}".`)
      return text(JSON.stringify({ project: { ...summary(doc.meta), background: doc.background, geometry_flipped: doc.geometryFlipped }, cas }, rounded, 1))
    },
  )

  server.registerTool(
    "update_project",
    {
      description: "Rename a project or change its background colour.",
      inputSchema: z.object({ project_id: projectId, name: z.string().min(1).max(100).optional(), background: hexColor.optional() }).strict(),
    },
    async ({ project_id, name, background }) =>
      withProject(project_id, async () => {
        const doc = await loadDoc(project_id)
        if (name && name.trim() !== doc.meta.name) doc.meta = await saveMeta({ ...doc.meta, name: await uniqueName(name.trim()) })
        if (background) {
          doc.background = background
          const key: CaKey = doc.gyro ? "wallpaper" : "background"
          const container = doc.cas.wallpaper?.layers.find((l) => l.name === "BACKGROUND")
          if (container) container.backgroundColor = background
          await saveCa(doc, key)
        }
        return text({ project: summary(doc.meta), background: doc.background })
      }),
  )

  server.registerTool(
    "delete_project",
    {
      description: "Delete a project. Its folder is moved to the .trash folder next to the projects folder, so it can be restored by hand.",
      inputSchema: z.object({ project_id: projectId }).strict(),
      annotations: { destructiveHint: true },
    },
    async ({ project_id }) => withProject(project_id, async () => text({ moved_to: await trashProject(project_id) })),
  )

  server.registerTool(
    "add_layer",
    {
      description:
        "Add a layer (on top of its siblings). Types: basic (rectangle; cornerRadius rounds it), text, image (needs image or src), gradient, emitter (particles), replicator (repeats its sublayers), transform (groups layers in 3D, carries tilt effects), liquidGlass. Video layers cannot be created here.",
      inputSchema: z
        .object({
          project_id: projectId,
          ca: caKey,
          type: z.enum(LAYER_TYPES),
          parent_id: z.string().optional().describe("Put it inside this layer. Default: the top level (gyro: FLOATING)"),
          properties: layerProps.optional(),
          image: imageInput.optional().describe("For type image: the picture to add"),
          src: z.string().optional().describe('For type image: an asset already in this CA, as "assets/<file>"'),
        })
        .strict(),
    },
    async ({ project_id, ca, type, parent_id, properties = {}, image, src }) =>
      edit(project_id, ca, async (current, doc, key) => {
        const props = properties as LayerProps
        checkProps(type, props)
        const parentId = parent_id ?? (doc.gyro ? current.layers.find((l) => l.name === "FLOATING")?.id : undefined)
        if (doc.gyro) assertRenderedPlace(doc, current.layers, parentId ?? "")
        const parent = parentId ? requireLayer(current.layers, parentId) : undefined
        const canvas = { w: doc.meta.width, h: doc.meta.height }
        const layer = newLayer(type, allLayers(current.layers), parent?.size ?? canvas, canvas, props) as any
        Object.assign(layer, toLayerPatch(props))
        if (props.name) assertFreeName(doc, current.layers, props.name)

        if (type === "image") {
          if (!image === !src) throw new Error("An image layer needs either image or src.")
          if (image) {
            const picture = await loadPicture(image as ImageInput)
            layer.src = await addAsset(doc.meta, key, picture)
            if (!props.size) {
              const fit = Math.min(1, canvas.w / picture.width, canvas.h / picture.height)
              layer.size = { w: Math.round(picture.width * fit), h: Math.round(picture.height * fit) }
            }
          } else {
            await assertAsset(doc.meta, key, src!)
            layer.src = src
          }
        } else if (image || src) throw new Error("Only an image layer takes image or src.")
        if (type === "emitter") layer.emitterCells = await cellsFrom(doc, key, (props.emitterCells ?? []) as EmitterCellInput[])

        current.layers = insertIntoSelected(current.layers, parentId ?? null, layer)
        return text({ added: compact(layer, 1), ca: key })
      }),
  )

  server.registerTool(
    "update_layer",
    {
      description: "Change properties of a layer's base look. Only the given properties change. Values already set for a lock screen state (state_values in get_project) stay as they are: change those with set_state_value.",
      inputSchema: z.object({ project_id: projectId, ca: caKey, layer_id: layerId, properties: layerProps }).strict(),
    },
    async ({ project_id, ca, layer_id, properties }) =>
      edit(project_id, ca, async (current, doc, key) => {
        const layer = requireLayer(current.layers, layer_id)
        const props = properties as LayerProps
        checkProps(layer.type, props)
        if (props.name && props.name !== layer.name) {
          if (isContainer(doc, layer)) throw new Error("The gyro containers cannot be renamed.")
          assertFreeName(doc, current.layers, props.name, layer.id)
          current.wallpaperParallaxGroups = current.wallpaperParallaxGroups.map((d) => (d.layerName === layer.name ? { ...d, layerName: props.name } : d))
        }
        const patch = toLayerPatch(props) as any
        if (props.emitterCells) patch.emitterCells = await cellsFrom(doc, key, props.emitterCells as EmitterCellInput[])
        current.layers = updateInTree(current.layers, layer_id, patch)
        return text({ updated: compact(requireLayer(current.layers, layer_id), 0) })
      }),
  )

  server.registerTool(
    "move_layer",
    {
      description: "Change a layer's parent or its place among its siblings (later siblings draw on top).",
      inputSchema: z
        .object({
          project_id: projectId,
          ca: caKey,
          layer_id: layerId,
          parent_id: z.string().optional().describe('New parent, or "root" for the top level'),
          before_id: z.string().optional().describe("Place it just below this sibling"),
          after_id: z.string().optional().describe("Place it just above this sibling"),
        })
        .strict(),
    },
    async ({ project_id, ca, layer_id, parent_id, before_id, after_id }) =>
      edit(project_id, ca, (current, doc) => {
        const layer = requireLayer(current.layers, layer_id)
        if (isContainer(doc, layer)) throw new Error("The gyro containers cannot be moved.")
        if (before_id && after_id) throw new Error("Give before_id or after_id, not both.")
        const sibling = before_id ?? after_id
        const inside = allLayers([layer]).map((l) => l.id)
        if (inside.includes(sibling ?? "") || inside.includes(parent_id ?? "")) throw new Error("A layer cannot be moved into or next to itself.")
        const oldPath = pathTo(current.layers, layer_id)!
        const oldParent = oldPath.length > 1 ? oldPath[oldPath.length - 2].id : null

        let newParent = parent_id === undefined ? oldParent : parent_id === "root" ? null : parent_id
        if (sibling) {
          requireLayer(current.layers, sibling)
          const siblingPath = pathTo(current.layers, sibling)!
          const siblingParent = siblingPath.length > 1 ? siblingPath[siblingPath.length - 2].id : null
          if (parent_id !== undefined && siblingParent !== newParent) throw new Error("That sibling is not inside parent_id.")
          newParent = siblingParent
        }
        if (newParent) requireLayer(current.layers, newParent)
        if (doc.gyro) assertRenderedPlace(doc, current.layers, newParent ?? "")

        const without = removeFromTree(current.layers, layer_id).layers
        current.layers = sibling ? insertInTree(without, sibling, layer, before_id ? "before" : "after").layers : insertIntoSelected(without, newParent, layer)
        return text({ moved: layer.name, parent_id: newParent ?? "root" })
      }),
  )

  server.registerTool(
    "delete_layer",
    {
      description: "Delete a layer with everything inside it. The previous file is kept in the mcp-backups folder.",
      inputSchema: z.object({ project_id: projectId, ca: caKey, layer_id: layerId }).strict(),
      annotations: { destructiveHint: true },
    },
    async ({ project_id, ca, layer_id }) =>
      edit(project_id, ca, (current, doc) => {
        const layer = requireLayer(current.layers, layer_id)
        if (isContainer(doc, layer)) throw new Error("The gyro containers cannot be deleted.")
        const gone = allLayers([layer])
        const ids = new Set(gone.map((l) => l.id))
        current.layers = removeFromTree(current.layers, layer_id).layers
        current.stateOverrides = Object.fromEntries(Object.entries(current.stateOverrides).map(([state, list]) => [state, list.filter((o) => !ids.has(o.targetId))]))
        const remaining = new Set(allLayers(current.layers).map((l) => l.name))
        current.wallpaperParallaxGroups = current.wallpaperParallaxGroups.filter((d) => remaining.has(d.layerName))
        return text({ deleted: gone.map((l) => l.name) })
      }),
  )

  server.registerTool(
    "set_state_value",
    {
      description:
        'Set what a property of a layer is in a lock screen state (Locked, Unlock or Sleep). The other states keep, or get, their own value. value null returns that state to the base value; with state "all" it removes the property from every state.',
      inputSchema: z
        .object({
          project_id: projectId,
          ca: caKey,
          layer_id: layerId,
          state: z.string().describe('"Locked", "Unlock", "Sleep", or "all" with value null'),
          key_path: z.enum(STATE_KEYS),
          value: z.union([z.number().finite(), hexColor, z.null()]),
        })
        .strict(),
    },
    async ({ project_id, ca, layer_id, state, key_path, value }) =>
      edit(project_id, ca, (current, doc) => {
        const layer = requireLayer(current.layers, layer_id)
        const states = (current.states.length ? current.states : BASE_STATES).filter((s) => s !== "Base State")
        const isColor = key_path === "backgroundColor"
        if (value !== null && isColor !== (typeof value === "string")) throw new Error(isColor ? "backgroundColor takes a #rrggbb colour." : `${key_path} takes a number.`)
        if (doc.gyro && isColor) throw new Error("A gyro wallpaper cannot change colours between states.")
        if (typeof value === "number") {
          if (key_path === "opacity" && (value < 0 || value > 1)) throw new Error("opacity is between 0 and 1.")
          if ((key_path.startsWith("bounds.") || key_path === "transform.scale.xy" || key_path === "cornerRadius") && value < 0) throw new Error(`${key_path} cannot be negative.`)
        }
        if (doc.gyro) assertFreeName(doc, current.layers, layer.name, layer.id)

        const matches = (o: CAStateOverride) => o.targetId === layer_id && o.keyPath === key_path
        const next = { ...current.stateOverrides }
        if (state === "all") {
          if (value !== null) throw new Error('state "all" is only for removing (value null).')
          for (const s of Object.keys(next)) next[s] = next[s].filter((o) => !matches(o))
        } else {
          if (!states.includes(state)) throw new Error(`This CA has the states ${states.join(", ")}.`)
          const existed = states.some((s) => next[s]?.some(matches))
          if (value !== null || existed) {
            // Every state needs a value for the property, or iOS does not animate it.
            for (const s of states) {
              const list = [...(next[s] ?? [])]
              const at = list.findIndex(matches)
              const entry = { targetId: layer_id, keyPath: key_path, value: s === state ? (value ?? baseValue(layer, key_path)) : at >= 0 ? list[at].value : baseValue(layer, key_path) }
              if (at >= 0) list[at] = entry
              else list.push(entry)
              next[s] = list
            }
          }
        }
        current.stateOverrides = next
        return text({ layer: layer.name, [key_path]: Object.fromEntries(states.map((s) => [s, next[s]?.find(matches)?.value ?? "base"])) })
      }),
  )

  server.registerTool(
    "set_animation",
    {
      description:
        "Add or replace the looping keyframe animation of one property of a layer; values null removes it. Values: numbers, except {x,y} for position, {w,h} for bounds, #rrggbb for backgroundColor, and lists of {color,opacity} for colors. Rotations are degrees.",
      inputSchema: z
        .object({
          project_id: projectId,
          ca: caKey,
          layer_id: layerId,
          key_path: z.enum(ANIMATION_KEYS),
          values: z.array(z.any()).min(2).max(2000).nullable(),
          duration_seconds: z.number().positive().max(3600).optional().describe("One cycle (default: one second per step)"),
          autoreverses: z.boolean().optional(),
          infinite: z.boolean().optional().describe("Default true"),
          repeat_duration_seconds: z.number().positive().optional().describe("With infinite false: how long to keep repeating"),
          calculation_mode: z.enum(["linear", "discrete"]).optional(),
          timing_function: z.enum(["linear", "easeIn", "easeOut", "easeInEaseOut"]).optional(),
          key_times: z.array(z.number().min(0).max(1)).optional().describe("One per value, from 0, ascending"),
          time_offset_seconds: z.number().min(0).optional(),
          speed: z.number().positive().optional(),
        })
        .strict(),
    },
    async (a) =>
      edit(a.project_id, a.ca, (current) => {
        const layer = requireLayer(current.layers, a.layer_id)
        if (layer.type === "video") throw new Error("A video layer's animation is made from its frames.")
        const others = (layer.animations ?? []).filter((x) => x.keyPath !== a.key_path)
        let animations = others
        if (a.values !== null) {
          checkValues(layer, a.key_path, a.values)
          if (a.key_times) {
            const ascending = a.key_times.every((t, i) => i === 0 || t >= a.key_times![i - 1])
            if (a.key_times.length !== a.values.length || a.key_times[0] !== 0 || !ascending) throw new Error("key_times needs one ascending entry per value, starting at 0.")
          }
          animations = [
            ...others,
            {
              enabled: true,
              keyPath: a.key_path,
              values: a.values,
              durationSeconds: a.duration_seconds ?? a.values.length - 1,
              autoreverses: a.autoreverses ? 1 : 0,
              infinite: a.infinite === false ? 0 : 1,
              ...(a.repeat_duration_seconds ? { repeatDurationSeconds: a.repeat_duration_seconds } : {}),
              calculationMode: a.calculation_mode ?? "linear",
              timingFunction: a.timing_function ?? "linear",
              ...(a.key_times ? { keyTimes: a.key_times } : {}),
              ...(a.time_offset_seconds ? { timeOffsetSeconds: a.time_offset_seconds } : {}),
              speed: a.speed ?? 1,
            },
          ]
        }
        current.layers = updateInTree(current.layers, a.layer_id, { animations } as Partial<AnyLayer>)
        return text({ layer: layer.name, animated: animations.map((x) => x.keyPath) })
      }),
  )

  server.registerTool(
    "set_parallax",
    {
      description:
        "Gyro projects only: set how a transform layer follows the phone's tilt. Replaces the layer's effects ([] removes them). Each maps tilt on one axis to a property, between map_min_to and map_max_to (points, or degrees for rotations).",
      inputSchema: z
        .object({
          project_id: projectId,
          layer_id: layerId,
          effects: z
            .array(z.object({ axis: z.enum(["x", "y"]), key_path: z.enum(PARALLAX_KEYS), map_min_to: z.number().finite(), map_max_to: z.number().finite(), title: z.string().max(100).optional() }).strict())
            .max(10),
        })
        .strict(),
    },
    async ({ project_id, layer_id, effects }) =>
      edit(project_id, "wallpaper", (current, doc) => {
        const layer = requireLayer(current.layers, layer_id)
        if (layer.type !== "transform") throw new Error("Tilt effects go on a transform layer: add one and move the layers into it.")
        assertFreeName(doc, current.layers, layer.name, layer.id)
        if (new Set(effects.map((e) => `${e.axis} ${e.key_path}`)).size !== effects.length) throw new Error("Each axis and key_path pair can appear once.")
        current.wallpaperParallaxGroups = [
          ...current.wallpaperParallaxGroups.filter((d) => d.layerName !== layer.name),
          ...effects.map((e) => ({ axis: e.axis, image: "null", keyPath: e.key_path as KeyPath, layerName: layer.name, mapMaxTo: e.map_max_to, mapMinTo: e.map_min_to, title: e.title ?? "New Gyro Effect", view: "" })),
        ]
        return text({ layer: layer.name, effects: effects.length })
      }),
  )

  server.registerTool(
    "view_asset",
    {
      description: "Look at a picture in a project.",
      inputSchema: z.object({ project_id: projectId, ca: caKey, file: z.string().describe("A file name from get_project's assets") }).strict(),
      annotations: read,
    },
    async ({ project_id, ca, file }) => {
      const meta = await getMeta(project_id)
      const key = ca ?? (meta.gyroEnabled ? "wallpaper" : "floating")
      const bytes = await readBytes(meta, `${CA_FOLDERS[key]}/assets/${file.replace(/^assets\//, "")}`)
      if (!bytes) throw new Error(`No asset "${file}" in ${CA_FOLDERS[key]}.`)
      const info = identifyImage(bytes)
      if (!info) throw new Error("Only PNG and JPEG assets can be shown.")
      if (bytes.length > 5 * 1024 * 1024) return text(`${file}: ${info.width}x${info.height}, ${bytes.length} bytes (too large to show).`)
      return {
        content: [
          { type: "text" as const, text: `${file}: ${info.width}x${info.height}` },
          { type: "image" as const, data: Buffer.from(bytes).toString("base64"), mimeType: info.mimeType },
        ],
      }
    },
  )

  server.registerTool("list_import_files", { description: "List the wallpaper files waiting in the imports and user imports folders.", annotations: read }, async () => text(await importSources()))

  server.registerTool(
    "import_wallpaper",
    {
      description: "Create a project from a .tendies, .ca or .zip file.",
      inputSchema: z.object({ file: z.string().describe("A file name from list_import_files, or an absolute path"), name: z.string().max(100).optional() }).strict(),
    },
    async ({ file, name }) =>
      withProject(CREATE, async () => {
        const { meta, warnings } = await importWallpaper(file, name)
        return text({ imported: summary(meta), ...(warnings.length ? { warnings } : {}) })
      }),
  )

  server.registerTool(
    "export_project",
    {
      description: 'Write the project to a file in the exports folder: "tendies" for installing on an iPhone, "ca" for a zip of the .ca packages.',
      inputSchema: z.object({ project_id: projectId, format: z.enum(["tendies", "ca"]) }).strict(),
    },
    async ({ project_id, format }) => withProject(project_id, async () => text(await exportProject(await getMeta(project_id), format))),
  )

  return server
}

export function main() {
  const where = roots()
  serveStdio(createServer)
  console.error(`CAPlayground MCP server ready. Projects: ${where.projects}`)
}
