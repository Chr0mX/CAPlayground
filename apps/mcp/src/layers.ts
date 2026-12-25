/**
 * Layers: what a tool call may set on each type, the editor's defaults for new ones, and the tree operations
 * (reused from apps/web/lib/editor/layer-utils.ts).
 *
 * Coordinates are canvas points. With geometryFlipped = 0 (the default) the origin is the bottom-left corner and y
 * grows upwards, as in Core Animation on iOS. `position` is where the layer's anchor point (its centre by default)
 * sits inside its parent. Angles are degrees.
 */
import * as z from "zod"
import { CAEmitterCell } from "@/components/editor/emitter/emitter"
import { blendModes } from "@/lib/blending"
import type { AnyLayer } from "@/lib/ca/types"
import { findById, genId, getNextLayerName } from "@/lib/editor/layer-utils"
import { supportedFilters, type SupportedFilterTypes } from "@/lib/filters"

export const LAYER_TYPES = ["basic", "text", "image", "gradient", "emitter", "replicator", "transform", "liquidGlass"] as const
export type NewLayerType = (typeof LAYER_TYPES)[number]

const num = z.number().finite()
const positive = num.positive()
const unit = num.min(0).max(1)
const flag = z.union([z.literal(0), z.literal(1)])
export const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour as #rrggbb")
const vec2 = z.object({ x: num, y: num })
const size = z.object({ w: num.min(0), h: num.min(0) })

/** Gyro effects and state values find layers by name inside an XML query, which quotes would break. */
export const layerName = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[^"\\\u0000-\u001f]+$/, "A layer name cannot contain quotes, backslashes or control characters")

/** Either a file on the machine the server runs on, or the bytes themselves. PNG and JPEG only. */
export const imageInput = z
  .object({
    path: z.string().optional().describe("Absolute path of a PNG or JPEG file on the machine running this server"),
    data_base64: z.string().optional().describe("The image file as base64, instead of path"),
    file_name: z.string().optional().describe("Name to store the asset under (required with data_base64)"),
  })
  .strict()
export type ImageInput = z.infer<typeof imageInput>

const emitterCell = z
  .object({
    image: imageInput.optional().describe("Particle picture to add to the project"),
    src: z.string().optional().describe('Or an asset already in this CA, as "assets/<file>"'),
    name: z.string().max(100).optional(),
    birthRate: num.min(0).optional().describe("Particles per second (default 10)"),
    lifetime: num.min(0).optional().describe("Seconds (default 5)"),
    lifetimeRange: num.optional(),
    velocity: num.optional().describe("Points per second (default 50)"),
    velocityRange: num.optional(),
    emissionRange: num.optional().describe("Degrees"),
    emissionLongitude: num.optional().describe("Degrees"),
    emissionLatitude: num.optional().describe("Degrees"),
    scale: num.min(0).optional(),
    scaleRange: num.optional(),
    scaleSpeed: num.optional(),
    alpha: unit.optional(),
    alphaRange: num.optional(),
    alphaSpeed: num.optional(),
    spin: num.optional().describe("Degrees per second"),
    spinRange: num.optional().describe("Degrees per second"),
    xAcceleration: num.optional(),
    yAcceleration: num.optional(),
    color: hexColor.optional(),
    redRange: num.optional(),
    greenRange: num.optional(),
    blueRange: num.optional(),
    redSpeed: num.optional(),
    greenSpeed: num.optional(),
    blueSpeed: num.optional(),
  })
  .strict()
export type EmitterCellInput = z.infer<typeof emitterCell>

/**
 * The app's parser reads these back only on plain (basic/shape) and image layers: on any other type the editor, and
 * this server, would silently drop them the next time the file is opened.
 */
const BOXED = ["basic", "shape", "image"]
const BOX = {
  backgroundColor: hexColor,
  backgroundOpacity: unit,
  borderColor: hexColor,
  borderWidth: num.min(0),
}

const COMMON = {
  name: layerName,
  position: vec2,
  size,
  zPosition: num,
  rotation: num.describe("Degrees around z"),
  rotationX: num.describe("Degrees"),
  rotationY: num.describe("Degrees"),
  opacity: unit,
  scale: positive,
  speed: positive,
  cornerRadius: num.min(0).describe("Half the width of a square layer makes a circle"),
  anchorPoint: z.object({ x: unit, y: unit }),
  geometryFlipped: flag,
  masksToBounds: flag,
  blendMode: z.enum(Object.keys(blendModes) as [string, ...string[]]),
  filters: z.array(z.object({ type: z.enum(Object.keys(supportedFilters) as [SupportedFilterTypes, ...SupportedFilterTypes[]]), value: num, enabled: z.boolean().optional() }).strict()).max(12),
}

const BY_TYPE = {
  text: {
    text: z.string().max(5000),
    fontFamily: z.string().max(100),
    fontSize: positive,
    color: hexColor,
    align: z.enum(["left", "center", "right", "justified"]),
    wrapped: flag,
  },
  gradient: {
    gradientType: z.enum(["axial", "radial", "conic"]),
    startPoint: vec2.describe("Unit coordinates of the layer, 0..1"),
    endPoint: vec2.describe("Unit coordinates of the layer, 0..1"),
    colors: z.array(z.object({ color: hexColor, opacity: unit.default(1) }).strict()).min(2).max(32),
  },
  emitter: {
    emitterPosition: vec2,
    emitterSize: size,
    emitterShape: z.enum(["point", "line", "rectangle", "cuboid", "circle", "sphere"]),
    emitterMode: z.enum(["volume", "outline", "surface"]),
    renderMode: z.enum(["unordered", "additive"]),
    emitterCells: z.array(emitterCell).max(50).describe("Replaces all cells"),
  },
  replicator: {
    instanceCount: z.number().int().min(1).max(1000),
    instanceTranslation: z.object({ x: num, y: num, z: num.default(0) }),
    instanceRotation: num.describe("Degrees per copy"),
    instanceDelay: num.min(0).describe("Seconds per copy"),
    perspective: num,
  },
  transform: { perspective: num },
} as const

const everyProperty: Record<string, z.ZodType> = { ...COMMON, ...BOX }
for (const group of Object.values(BY_TYPE)) Object.assign(everyProperty, group)

/** Every settable property, all optional; which ones apply to which type is checked by `checkProps`. */
export const layerProps = z.object(Object.fromEntries(Object.entries(everyProperty).map(([k, v]) => [k, v.optional()]))).strict()
export type LayerProps = Record<string, any>

export function checkProps(type: string, props: LayerProps): void {
  const own = (BY_TYPE as Record<string, object>)[type] ?? {}
  const boxed = BOXED.includes(type)
  const wrong = Object.keys(props).filter((k) => !(k in COMMON) && !(k in own) && !(boxed && k in BOX))
  if (wrong.some((k) => k in BOX)) throw new Error(`A ${type} layer does not keep ${wrong.join(", ")}: put it inside a basic layer that has them.`)
  if (wrong.length) throw new Error(`A ${type} layer has no ${wrong.join(", ")}.`)
  if (type === "liquidGlass" && props.filters) throw new Error("A liquidGlass layer sets its own filters.")
}

export function allLayers(layers: AnyLayer[]): AnyLayer[] {
  return layers.flatMap((l) => [l, ...allLayers(l.children ?? [])])
}

export function requireLayer(layers: AnyLayer[], id: string): AnyLayer {
  const layer = findById(layers, id)
  if (!layer) throw new Error(`No layer with id "${id}" in this CA. get_project lists the ids.`)
  return layer
}

/** The layers from the root down to `id`, both ends included. */
export function pathTo(layers: AnyLayer[], id: string): AnyLayer[] | null {
  for (const l of layers) {
    if (l.id === id) return [l]
    const below = pathTo(l.children ?? [], id)
    if (below) return [l, ...below]
  }
  return null
}

const BASE_NAMES: Record<NewLayerType, string> = {
  basic: "Basic Layer",
  text: "Text Layer",
  image: "Image Layer",
  gradient: "Gradient Layer",
  emitter: "Emitter Layer",
  replicator: "Replicator",
  transform: "Transform Layer",
  liquidGlass: "Liquid Glass Layer",
}

/** A new layer with the editor's defaults; `space` is the parent (or canvas) it is centred in. */
export function newLayer(type: NewLayerType, existing: AnyLayer[], space: { w: number; h: number }, canvas: { w: number; h: number }, props: LayerProps): AnyLayer {
  const centre = { x: space.w / 2, y: space.h / 2 }
  const base = {
    id: genId(),
    name: getNextLayerName(existing, BASE_NAMES[type]),
    position: centre,
    zPosition: 0,
    size: { w: 120, h: 120 },
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    cornerRadius: 0,
    opacity: 1,
    visible: true,
    speed: 1,
  }
  const full = { w: canvas.w, h: canvas.h }
  const text = typeof props.text === "string" ? props.text : "Text Layer"
  const fontSize = typeof props.fontSize === "number" ? props.fontSize : 16
  const longest = Math.max(...text.split("\n").map((line) => line.length))
  const textWidth = Math.min(canvas.w * 0.9, Math.max(120, Math.ceil(longest * fontSize * 0.6)))
  const lines = text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil((line.length * fontSize * 0.6) / textWidth)), 0)

  const defaults: Record<NewLayerType, object> = {
    basic: { backgroundColor: "#60a5fa", backgroundOpacity: 1 },
    text: { text, color: "#111827", fontSize, align: "center", fontFamily: "SFProText-Regular", wrapped: 1, size: { w: textWidth, h: Math.ceil(lines * fontSize * 1.4) } },
    image: { fit: "fill" },
    gradient: {
      size: { w: 200, h: 200 },
      gradientType: "axial",
      startPoint: { x: 0, y: 0 },
      endPoint: { x: 1, y: 1 },
      colors: [
        { color: "#ffffff", opacity: 1 },
        { color: "#000000", opacity: 1 },
      ],
    },
    emitter: { size: full, emitterPosition: { x: 0, y: 0 }, emitterSize: { w: 0, h: 0 }, emitterShape: "point", emitterMode: "volume", renderMode: "unordered", emitterCells: [] },
    replicator: { size: full, instanceCount: 5, instanceTranslation: { x: 0, y: 0, z: 0 }, instanceRotation: 0, instanceDelay: 0 },
    transform: { size: { w: 200, h: 200 } },
    liquidGlass: { size: { w: 200, h: 200 }, cornerRadius: 40 },
  }
  return { ...base, ...defaults[type], type } as AnyLayer
}

/** `props` as they are stored on a layer. Emitter cells are built separately because they can carry new files. */
export function toLayerPatch(props: LayerProps): Partial<AnyLayer> {
  const { emitterCells: _cells, filters, ...rest } = props
  const patch: Record<string, unknown> = { ...rest }
  if (filters) {
    patch.filters = (filters as { type: SupportedFilterTypes; value: number; enabled?: boolean }[]).map((f, i, all) => {
      const nth = all.slice(0, i).filter((o) => o.type === f.type).length
      return { ...supportedFilters[f.type], value: f.value, enabled: f.enabled ?? true, name: nth ? `${supportedFilters[f.type].name} ${nth + 1}` : supportedFilters[f.type].name }
    })
  }
  return patch as Partial<AnyLayer>
}

export function newEmitterCell(input: EmitterCellInput, src: string): CAEmitterCell {
  const { image: _image, src: _src, ...values } = input
  return Object.assign(new CAEmitterCell(), { birthRate: 10, lifetime: 5, velocity: 50 }, values, { id: genId(), src })
}
