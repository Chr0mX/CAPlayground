import assert from "node:assert/strict"
import { mkdir, readdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import JSZip from "jszip"
import sharp from "sharp"
import { dataFolder } from "./helpers.mjs"

const root = dataFolder()
const imports = path.join(root, "imports")
await mkdir(imports, { recursive: true })

const art = await sharp({ create: { width: 1200, height: 2400, channels: 3, background: "#336699" } }).png().toBuffer()
const wallpaper = async (name, entries = { "x.ca/main.caml": "<caml/>", "x.ca/assets/background.png": art }) => {
  const zip = new JSZip()
  for (const [file, data] of Object.entries(entries)) zip.file(file, data)
  await writeFile(path.join(imports, name), await zip.generateAsync({ type: "nodebuffer" }))
}
await wallpaper("inside.tendies")
await wallpaper("beside.tendies")
await writeFile(path.join(imports, "beside.png"), art)

const local = await import("@/lib/server/local-wallpapers")

test("art from inside a wallpaper is served only as a small copy", async () => {
  const thumbnail = await local.readLocalThumbnail(local.localId("inside.tendies"))
  assert.equal(thumbnail.original, false)
  assert.equal(thumbnail.type, "image/webp")
  const { width, height } = await sharp(thumbnail.bytes).metadata()
  assert.deepEqual([width, height], [320, 640])
})

test("a picture put beside the file is served as it is", async () => {
  const thumbnail = await local.readLocalThumbnail(local.localId("beside.tendies"))
  assert.equal(thumbnail.original, false, "the owner chose to publish this picture")
  assert.equal(thumbnail.type, "image/png")
  assert.ok(thumbnail.bytes.equals(art))
})

test("art that cannot be redrawn is marked, so that only those who may download get it", async () => {
  const broken = Buffer.concat([art.subarray(0, 40), Buffer.alloc(200, 7)]) // a PNG header, then nonsense
  await wallpaper("broken.tendies", { "x.ca/main.caml": "<caml/>", "x.ca/assets/background.png": broken })
  const thumbnail = await local.readLocalThumbnail(local.localId("broken.tendies"))
  assert.equal(thumbnail.original, true)
})

test("what was learnt about a removed file is forgotten", async () => {
  const cache = () => [...globalThis.__capLocal.inspected.keys()].map((key) => path.basename(key.split("|")[0])).sort()
  await local.listLocalWallpapers()
  assert.deepEqual(cache(), ["beside.tendies", "broken.tendies", "inside.tendies"])
  await rm(path.join(imports, "broken.tendies"))
  await local.listLocalWallpapers()
  assert.deepEqual(cache(), ["beside.tendies", "inside.tendies"])
})

test("a file name keeps its ending in the download header", async () => {
  const { attachment } = await import("@/lib/server/attachment")
  assert.equal(attachment("Sam's (new) wall*.tendies"), "attachment; filename*=UTF-8''Sam%27s%20%28new%29%20wall%2A.tendies")
})

test("someone who may not download gets the small copy, never the wallpaper's own art", async () => {
  process.env.AUTH_INTERNAL_SECRET = "test-secret"
  process.env.AUTH_BYPASS_LOCALHOST = "false"
  const { NextRequest } = await import("next/server")
  const { createUser } = await import("@/lib/auth/users")
  const { createSession } = await import("@/lib/auth/sessions")
  const route = await import("@/app/api/wallpapers/local/thumbnail/route")
  const get = async (name, user) => {
    const { token } = await createSession(user.id, "203.0.113.9", "test")
    const req = new NextRequest(`https://localhost:3443/api/wallpapers/local/thumbnail?id=${local.localId(name)}`, {
      headers: { host: "localhost:3443", cookie: `__Secure-caplayground_session=${token}`, "x-cap-peer": "test-secret|203.0.113.9|0|1" },
    })
    return route.GET(req, { params: Promise.resolve({}) })
  }
  const admin = await createUser({ username: "the-admin", password: "correct horse battery", role: "admin" })
  const guest = await createUser({ username: "no-groups", password: "correct horse battery", role: "user" })
  await wallpaper("broken.tendies", { "x.ca/main.caml": "<caml/>", "x.ca/assets/background.png": Buffer.concat([art.subarray(0, 40), Buffer.alloc(200, 7)]) })

  assert.equal((await get("inside.tendies", guest)).headers.get("content-type"), "image/webp")
  assert.equal((await get("broken.tendies", guest)).status, 404)
  assert.equal((await get("broken.tendies", admin)).status, 200)
})
