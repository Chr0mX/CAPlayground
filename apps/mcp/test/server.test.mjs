/** Starts the real server over stdio, as an MCP client would, on a throw-away data folder. Run: npm test */
import { Client } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, before, test } from "node:test"
import { fileURLToPath } from "node:url"
import JSZip from "../../web/node_modules/jszip/lib/index.js"

const start = fileURLToPath(new URL("../start.mjs", import.meta.url))
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwwY/oMAAFKfB/n5LQWzAAAAAElFTkSuQmCC"
let data, client

before(async () => {
  data = await mkdtemp(path.join(tmpdir(), "capmcp-"))
  client = new Client({ name: "test", version: "1.0.0" })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [start], cwd: tmpdir(), env: { ...process.env, CAPLAYGROUND_DIR: data } }))
})
after(async () => {
  await client.close()
  await rm(data, { recursive: true, force: true })
})

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args })
  const text = result.content.find((c) => c.type === "text")?.text ?? ""
  if (result.isError) throw new Error(text)
  try {
    return JSON.parse(text)
  } catch {
    return { text, content: result.content }
  }
}
const fails = (name, args, pattern) => assert.rejects(call(name, args), pattern)
const flat = (layers) => layers.flatMap((l) => [l, ...flat(Array.isArray(l.children) ? l.children : [])])
const read = async (id, ca) => (await call("get_project", { project_id: id, ca })).cas[ca]
const byName = async (id, ca, name) => flat((await read(id, ca)).layers).find((l) => l.name === name)

let id

test("lists its tools", async () => {
  const names = (await client.listTools()).tools.map((t) => t.name).sort()
  assert.deepEqual(names, ["add_layer", "create_project", "delete_layer", "delete_project", "export_project", "get_project", "import_wallpaper", "list_devices", "list_import_files", "list_projects", "move_layer", "set_animation", "set_parallax", "set_state_value", "update_layer", "update_project", "view_asset"])
})

test("creates a project with both CA folders", async () => {
  id = (await call("create_project", { name: "Test", device: "iPhone 16", background: "#102030" })).created.id
  for (const ca of ["Background.ca", "Floating.ca"]) assert.deepEqual((await readdir(path.join(data, "projects", id, ca))).sort(), ["assetManifest.caml", "index.xml", "main.caml"])
  const project = (await call("get_project", { project_id: id })).project
  assert.equal(project.background, "#102030")
  assert.equal(project.width, 393)
  await fails("create_project", { name: "x", device: "Nokia 3310" }, /Unknown device/)
})

const COMMON = { position: { x: 100, y: 200 }, size: { w: 80, h: 60 }, zPosition: 3, rotation: 10, rotationX: 20, rotationY: 30, opacity: 0.5, scale: 1.5, speed: 2, backgroundColor: "#336699", backgroundOpacity: 0.4, borderColor: "#ff0000", borderWidth: 2, cornerRadius: 8, anchorPoint: { x: 0, y: 1 }, geometryFlipped: 1, masksToBounds: 1, blendMode: "multiplyBlendMode", filters: [{ type: "gaussianBlur", value: 4 }] }

function close(actual, expected, where) {
  if (typeof expected === "number") return assert.ok(Math.abs(actual - expected) < 0.01, `${where}: ${actual} != ${expected}`)
  if (expected && typeof expected === "object") return Object.entries(expected).forEach(([k, v]) => close(actual?.[k], v, `${where}.${k}`))
  assert.equal(typeof actual === "string" ? actual.toLowerCase() : actual, typeof expected === "string" ? expected.toLowerCase() : expected, where)
}

const PER_TYPE = {
  basic: {},
  text: { text: 'Héllo <&> "quoted"\nsecond line', fontFamily: "Georgia", fontSize: 31, color: "#abcdef", align: "right", wrapped: 0 },
  gradient: { gradientType: "radial", startPoint: { x: 0.5, y: 0.5 }, endPoint: { x: 1, y: 0.25 }, colors: [{ color: "#ff0000", opacity: 1 }, { color: "#00ff00", opacity: 0.5 }, { color: "#0000ff", opacity: 0 }] },
  replicator: { instanceCount: 7, instanceTranslation: { x: 5, y: 6, z: 7 }, instanceRotation: 15, instanceDelay: 0.25, perspective: 500 },
  transform: { perspective: 800 },
  liquidGlass: {},
}

for (const [type, own] of Object.entries(PER_TYPE)) {
  test(`${type}: every property survives save and load`, async () => {
    const properties = { ...COMMON, ...own, name: `L ${type}` }
    if (type === "liquidGlass") delete properties.filters
    if (type !== "basic") {
      for (const key of ["backgroundColor", "backgroundOpacity", "borderColor", "borderWidth"]) {
        await fails("add_layer", { project_id: id, type, properties: { [key]: properties[key] } }, /does not keep/)
        delete properties[key]
      }
    }
    await call("add_layer", { project_id: id, type, properties })
    const layer = await byName(id, "floating", `L ${type}`)
    assert.ok(layer, "layer is there after reload")
    for (const [key, value] of Object.entries(properties)) {
      if (key === "filters") close(layer.filters, [{ type: "gaussianBlur", value: 4 }], "filters")
      else close(layer[key], value, `${type}.${key}`)
    }
  })
}

test("image: added from bytes and from a path, identical files stored once, non-images refused", async () => {
  await call("add_layer", { project_id: id, type: "image", image: { data_base64: PNG, file_name: "My pic!.png" }, properties: { name: "Pic A" } })
  const file = path.join(data, "outside.jpg")
  await writeFile(file, Buffer.from(PNG, "base64"))
  await call("add_layer", { project_id: id, type: "image", image: { path: file, file_name: "My pic!.png" }, properties: { name: "Pic B" } })
  const ca = await read(id, "floating")
  assert.deepEqual(ca.assets.map((a) => a.file), ["My_pic_.png"])
  assert.equal((await byName(id, "floating", "Pic B")).src, "assets/My_pic_.png")
  const seen = await call("view_asset", { project_id: id, file: "My_pic_.png" })
  assert.equal(seen.content[1].mimeType, "image/png")
  const secret = path.join(data, "secret.png")
  await writeFile(secret, "PASSWORD=hunter2")
  await fails("add_layer", { project_id: id, type: "image", image: { path: secret } }, /Only PNG and JPEG/)
  await fails("add_layer", { project_id: id, type: "image", src: "assets/../../meta.json" }, /no asset/)
})

test("emitter cells survive save and load", async () => {
  const cell = { image: { data_base64: PNG, file_name: "flake.png" }, birthRate: 12, lifetime: 4, lifetimeRange: 1, velocity: 70, velocityRange: 5, emissionRange: 45, emissionLongitude: 90, scale: 0.5, spin: 30, yAcceleration: -20, color: "#ffeedd", alpha: 0.8 }
  await call("add_layer", { project_id: id, type: "emitter", properties: { name: "Snow", emitterShape: "line", emitterSize: { w: 390, h: 1 }, renderMode: "additive", emitterCells: [cell] } })
  const layer = await byName(id, "floating", "Snow")
  assert.equal(layer.emitterShape, "line")
  const { image, ...values } = cell
  close(layer.emitterCells[0], values, "cell")
  assert.equal(layer.emitterCells[0].src, "assets/flake.png")
})

test("update, nest, reorder and delete", async () => {
  const group = (await call("add_layer", { project_id: id, type: "basic", properties: { name: "Group" } })).added.id
  const a = (await call("add_layer", { project_id: id, type: "basic", parent_id: group, properties: { name: "A" } })).added.id
  const b = (await call("add_layer", { project_id: id, type: "basic", parent_id: group, properties: { name: "B" } })).added.id
  await call("move_layer", { project_id: id, layer_id: b, before_id: a })
  assert.deepEqual((await byName(id, "floating", "Group")).children.map((c) => c.name), ["B", "A"])
  await fails("move_layer", { project_id: id, layer_id: group, parent_id: a }, /into or next to itself/)
  await call("update_layer", { project_id: id, layer_id: a, properties: { opacity: 0.2 } })
  assert.equal((await byName(id, "floating", "A")).opacity, 0.2)
  await fails("update_layer", { project_id: id, layer_id: a, properties: { fontSize: 3 } }, /has no fontSize/)
  await fails("update_layer", { project_id: id, layer_id: a, properties: { nonsense: 1 } }, /nonsense|unrecognized/i)
  await call("move_layer", { project_id: id, layer_id: a, parent_id: "root" })
  await call("delete_layer", { project_id: id, layer_id: group })
  const names = flat((await read(id, "floating")).layers).map((l) => l.name)
  assert.ok(names.includes("A") && !names.includes("B") && !names.includes("Group"))
})

test("parallel edits of one project are all kept", async () => {
  await Promise.all(Array.from({ length: 8 }, (_, i) => call("add_layer", { project_id: id, type: "basic", ca: "background", properties: { name: `P${i}` } })))
  assert.equal((await read(id, "background")).layers.length, 8)
})

test("state values stay put over repeated saves", async () => {
  const layer = (await byName(id, "floating", "L basic")).id
  const values = { "position.x": 250, "position.y": 90, zPosition: 4, "bounds.size.width": 33, "bounds.size.height": 44, "transform.rotation.z": 45, "transform.rotation.x": 30, "transform.rotation.y": 60, "transform.scale.xy": 2.5, opacity: 0.1, cornerRadius: 12, backgroundColor: "#445566" }
  for (const [key_path, value] of Object.entries(values)) await call("set_state_value", { project_id: id, layer_id: layer, state: "Locked", key_path, value })
  for (let i = 0; i < 3; i++) await call("update_layer", { project_id: id, layer_id: layer, properties: { zPosition: 3 } })
  const ca = await read(id, "floating")
  for (const state of ["Locked", "Unlock", "Sleep"]) {
    const here = Object.fromEntries(ca.state_values[state].filter((o) => o.targetId === layer).map((o) => [o.keyPath, o.value]))
    assert.deepEqual(Object.keys(here).sort(), Object.keys(values).sort(), state)
    if (state === "Locked") close(here, values, "Locked")
    else close(here, { "position.x": 100, opacity: 0.5, "transform.rotation.x": 20, "transform.scale.xy": 1.5, backgroundColor: "#336699" }, state)
  }
  assert.ok(!(await readFile(path.join(data, "projects", id, "Floating.ca", "main.caml"), "utf8")).includes('"undefined"'))
  await call("set_state_value", { project_id: id, layer_id: layer, state: "all", key_path: "opacity", value: null })
  assert.ok(!(await read(id, "floating")).state_values.Locked.some((o) => o.targetId === layer && o.keyPath === "opacity"))
  await fails("set_state_value", { project_id: id, layer_id: layer, state: "Awake", key_path: "opacity", value: 1 }, /has the states/)
})

test("animations of every key path survive save and load", async () => {
  const layer = (await byName(id, "floating", "A")).id
  const sets = {
    position: [{ x: 1, y: 2 }, { x: 30, y: 40 }],
    "position.x": [1, 50],
    "position.y": [2, 60],
    "transform.translation.x": [0, 10],
    "transform.translation.y": [0, 11],
    "transform.rotation.x": [0, 90],
    "transform.rotation.y": [0, 180],
    "transform.rotation.z": [0, 360],
    "transform.scale.xy": [1, 1.5],
    opacity: [0, 1],
    bounds: [{ w: 10, h: 20 }, { w: 30, h: 40 }],
    "anchorPoint.x": [0, 1],
    "anchorPoint.y": [0, 0.5],
    backgroundColor: ["#000000", "#ff8800"],
  }
  for (const [key_path, values] of Object.entries(sets)) await call("set_animation", { project_id: id, layer_id: layer, key_path, values, duration_seconds: 4, autoreverses: true, key_times: [0, 1], timing_function: "easeInEaseOut", time_offset_seconds: 1 })
  const animations = (await byName(id, "floating", "A")).animations
  assert.deepEqual(animations.map((a) => a.keyPath).sort(), Object.keys(sets).sort())
  for (const animation of animations) {
    close(animation.values, sets[animation.keyPath], animation.keyPath)
    close(animation, { durationSeconds: 4, autoreverses: 1, keyTimes: [0, 1], timingFunction: "easeInEaseOut", timeOffsetSeconds: 1 }, animation.keyPath)
  }
  const gradient = (await byName(id, "floating", "L gradient")).id
  const stops = [[{ color: "#111111", opacity: 1 }, { color: "#222222", opacity: 1 }, { color: "#333333", opacity: 1 }], [{ color: "#444444", opacity: 0.5 }, { color: "#555555", opacity: 1 }, { color: "#666666", opacity: 1 }]]
  await call("set_animation", { project_id: id, layer_id: gradient, key_path: "colors", values: stops })
  close((await byName(id, "floating", "L gradient")).animations[0].values, stops, "colors")
  await call("set_animation", { project_id: id, layer_id: gradient, key_path: "colors", values: null })
  assert.equal((await byName(id, "floating", "L gradient")).animations, undefined)
  await fails("set_animation", { project_id: id, layer_id: layer, key_path: "opacity", values: ["a", "b"] }, /must be numbers/)
})

async function zipEntries(file) {
  return Object.keys((await JSZip.loadAsync(await readFile(file))).files).filter((n) => !n.endsWith("/")).sort()
}

test("exports, leaving unused assets out, and imports the .tendies again", async () => {
  await call("add_layer", { project_id: id, type: "image", image: { data_base64: PNG, file_name: "orphan.png" }, properties: { name: "Orphan" } })
  await call("delete_layer", { project_id: id, layer_id: (await byName(id, "floating", "Orphan")).id })
  const ca = await call("export_project", { project_id: id, format: "ca" })
  const entries = await zipEntries(ca.file)
  assert.ok(entries.includes("Floating.ca/assets/flake.png") && entries.includes("Background.ca/main.caml"))
  assert.ok(!entries.includes("Floating.ca/assets/orphan.png"))
  assert.ok(existsSync(path.join(data, "projects", id, "Floating.ca", "assets", "orphan.png")), "the project keeps its file")

  const tendies = await call("export_project", { project_id: id, format: "tendies" })
  assert.ok((await zipEntries(tendies.file)).some((n) => n.includes("_Floating-390w-844h@3x~iphone.ca/main.caml")))
  const again = await call("export_project", { project_id: id, format: "tendies" })
  assert.notEqual(again.file, tendies.file)

  const imported = (await call("import_wallpaper", { file: tendies.file, name: "Back again" })).imported
  assert.equal(imported.gyro, false, "a normal project stays a normal project")
  assert.equal((await read(imported.id, "background")).layers.length, 8)
  const names = async (p) => flat((await read(p, "floating")).layers).map((l) => `${l.type} ${l.name}`)
  assert.deepEqual(await names(imported.id), await names(id))
  const zipImport = (await call("import_wallpaper", { file: ca.file })).imported
  assert.deepEqual(await names(zipImport.id), await names(id))

  // The same two packages under the name people give such a file: both are still read.
  await mkdir(path.join(data, "imports"), { recursive: true })
  await writeFile(path.join(data, "imports", "both.ca"), await readFile(ca.file))
  const caImport = (await call("import_wallpaper", { file: "both.ca" })).imported
  assert.deepEqual(await names(caImport.id), await names(id))
  assert.equal((await read(caImport.id, "background")).layers.length, 8)
})

test("gyro project: containers, tilt effects, state values", async () => {
  const gyro = (await call("create_project", { name: "Gyro", gyro: true })).created.id
  await fails("add_layer", { project_id: gyro, type: "basic", ca: "floating" }, /only CA/)
  const group = (await call("add_layer", { project_id: gyro, type: "transform", properties: { name: "Near" } })).added.id
  await call("add_layer", { project_id: gyro, type: "text", parent_id: group, properties: { name: "Hi", text: "hi" } })
  await call("set_parallax", { project_id: gyro, layer_id: group, effects: [{ axis: "x", key_path: "position.x", map_min_to: -30, map_max_to: 30 }, { axis: "y", key_path: "transform.rotation.x", map_min_to: -5, map_max_to: 5 }] })
  const containers = (await read(gyro, "wallpaper")).layers
  assert.deepEqual(containers.map((l) => l.name), ["BACKGROUND", "FLOATING"])
  await fails("delete_layer", { project_id: gyro, layer_id: containers[0].id }, /cannot be deleted/)
  await fails("move_layer", { project_id: gyro, layer_id: group, parent_id: "root" }, /inside the BACKGROUND or FLOATING/)
  await fails("add_layer", { project_id: gyro, type: "basic", properties: { name: "Near" } }, /is taken/)
  await call("set_state_value", { project_id: gyro, layer_id: group, state: "Locked", key_path: "opacity", value: 0.3 })
  await call("update_layer", { project_id: gyro, layer_id: group, properties: { name: "Closer" } })
  const ca = await read(gyro, "wallpaper")
  assert.deepEqual(ca.parallax.map((p) => [p.layerName, p.keyPath, p.mapMinTo, p.mapMaxTo]), [["Closer", "position.x", -30, 30], ["Closer", "transform.rotation.x", -5, 5]])
  close(Object.fromEntries(["Locked", "Unlock", "Sleep"].map((s) => [s, ca.state_values[s].find((o) => o.targetId === group).value])), { Locked: 0.3, Unlock: 1, Sleep: 1 }, "gyro states")

  const out = await call("export_project", { project_id: gyro, format: "tendies" })
  assert.ok((await zipEntries(out.file)).some((n) => n.endsWith("/wallpaper.ca/main.caml")))
  const imported = (await call("import_wallpaper", { file: out.file, name: "Gyro back" })).imported
  assert.equal(imported.gyro, true)
  const second = await call("export_project", { project_id: imported.id, format: "tendies" })
  assert.match(second.source, /imported in/)
  // The kept package leaves out what macOS added to the template's archive.
  const real = (names) => names.filter((n) => !/__MACOSX|\.DS_Store|\/\._/.test(n))
  assert.deepEqual(await zipEntries(second.file), real(await zipEntries(out.file)))
})

test("a project made in the web app but never opened in the editor can be exported", async () => {
  const meta = { id: "1700000000000", name: "Web made", createdAt: "2025-01-01T00:00:00.000Z", width: 390, height: 844 }
  await mkdir(path.join(data, "projects", meta.id), { recursive: true })
  await writeFile(path.join(data, "projects", meta.id, "meta.json"), JSON.stringify(meta))
  const out = await call("export_project", { project_id: meta.id, format: "ca" })
  assert.deepEqual(await zipEntries(out.file), ["Background.ca/assetManifest.caml", "Background.ca/index.xml", "Background.ca/main.caml", "Floating.ca/assetManifest.caml", "Floating.ca/index.xml", "Floating.ca/main.caml"])
})

test("parallel creations get their own ids and names", async () => {
  const made = await Promise.all(Array.from({ length: 5 }, () => call("create_project", { name: "Twin" })))
  assert.equal(new Set(made.map((m) => m.created.id)).size, 5)
  assert.equal(new Set(made.map((m) => m.created.name)).size, 5)
})

test("an imported gyro wallpaper without containers can be edited, but never loses its tilt effects", async () => {
  const gyro = (await call("create_project", { name: "Bare", gyro: true })).created.id
  const file = path.join(data, "projects", gyro, "Wallpaper.ca", "main.caml")
  const layer = '<CALayer id="only" name="Only" bounds="0 0 10 10" position="5 5"/>'
  const root = (style) => `<?xml version="1.0" encoding="UTF-8"?><caml xmlns="http://www.apple.com/CoreAnimation/1.0"><CALayer id="r" name="Root Layer" bounds="0 0 393 852" position="196 426">${style}<sublayers>${layer}</sublayers></CALayer></caml>`
  await writeFile(file, root(""))
  await call("add_layer", { project_id: gyro, type: "basic", properties: { name: "Added" } })
  assert.deepEqual((await read(gyro, "wallpaper")).layers.map((l) => l.name), ["Only", "Added"])
  const tilt = '<style><wallpaperParallaxGroups type="NSArray"><NSDictionary><axis type="string" value="x"/><keyPath type="string" value="position.x"/><layerName type="string" value="Only"/><mapMinTo type="integer" value="-1"/><mapMaxTo type="integer" value="1"/></NSDictionary></wallpaperParallaxGroups></style>'
  await writeFile(file, root(tilt))
  await fails("add_layer", { project_id: gyro, type: "basic" }, /would drop the effects/)
  assert.equal(await readFile(file, "utf8"), root(tilt))
})

test("rename, backups, delete to trash, unknown ids", async () => {
  await call("update_project", { project_id: id, name: "Renamed", background: "#000000" })
  assert.equal((await call("get_project", { project_id: id })).project.background, "#000000")
  assert.ok((await readdir(path.join(data, "mcp-backups", id))).length > 0)
  const { moved_to } = await call("delete_project", { project_id: id })
  assert.ok(existsSync(path.join(moved_to, "meta.json")))
  // A dot folder: the web server's scan for older projects must never pick it up.
  assert.equal(path.dirname(moved_to), path.join(data, ".trash"))
  await fails("get_project", { project_id: id }, /No project with id/)
  await fails("get_project", { project_id: "../.." }, /Invalid project id/)
})
