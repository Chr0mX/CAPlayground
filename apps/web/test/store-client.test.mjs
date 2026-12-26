import assert from "node:assert/strict"
import { test } from "node:test"

let me = 500
globalThis.fetch = async (url) => {
  if (url === "/api/auth/me") return me === 200 ? Response.json({ csrfToken: "token" }) : new Response(null, { status: me })
  return Response.json({ error: "Project not found." }, { status: 404 })
}

const { csrfHeaders } = await import("@/lib/auth-client")
const store = await import("@/lib/server-store-client")

test("a failed look-up of the security token is not remembered", async () => {
  assert.deepEqual(await csrfHeaders(), {})
  me = 200
  assert.deepEqual(await csrfHeaders(), { "X-CSRF-Token": "token" })
})

test("writing to a project that no longer exists is an error, not a save", async () => {
  const gone = (error) => error.status === 404
  await assert.rejects(store.putText("p", "a.caml", "<caml/>"), gone)
  await assert.rejects(store.putBlob("p", "a.png", new ArrayBuffer(1)), gone)
  await assert.rejects(store.updateProject({ id: "p", name: "n" }), gone)
})

test("reading or deleting what is not there stays quiet", async () => {
  assert.equal(await store.getProject("p"), undefined)
  assert.equal(await store.getFile("p", "a.caml"), undefined)
  await store.deleteProject("p")
  await store.deleteFile("p", "a.caml")
})
