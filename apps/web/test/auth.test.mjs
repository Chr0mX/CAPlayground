import assert from "node:assert/strict"
import { test } from "node:test"
import { dataFolder } from "./helpers.mjs"

dataFolder()

const { parseCookies } = await import("@/lib/auth/guard")
const { createUser, updateUser } = await import("@/lib/auth/users")
const { createSession, resolveSession } = await import("@/lib/auth/sessions")
const groups = await import("@/lib/auth/groups")
const { countDownload, allDownloadStats } = await import("@/lib/auth/download-stats")

test("a malformed cookie from another app on the same host does not break the request", () => {
  const cookies = parseCookies("other=%E0%A4%A; rate=100%; caplayground_session=abc%3D")
  assert.equal(cookies.caplayground_session, "abc=")
  assert.equal(cookies.rate, "100%")
})

test("demoting an admin ends their sessions", async () => {
  await createUser({ username: "first-admin", password: "correct horse battery", role: "admin" })
  const second = await createUser({ username: "second-admin", password: "correct horse battery", role: "admin" })
  const { token } = await createSession(second.id, "127.0.0.1", "test")
  assert.ok(await resolveSession(token))
  await updateUser(second.id, { role: "user" })
  assert.equal(await resolveSession(token), null)
})

test("tags holding commas or brackets can be removed again", async () => {
  const tags = ["plain", "creator:smith, jr", "series (2)", '"quoted"']
  const id = await groups.createGroup({ name: "g1", tags })
  await groups.updateGroup(id, { tags: ["plain"] })
  assert.deepEqual((await groups.listGroups()).find((g) => g.id === id).tags, ["plain"])

  await groups.setItemTags("item-1", tags)
  await groups.setItemTags("item-1", [])
  assert.equal((await groups.getItemTagMap()).get("item-1"), undefined)
})

test("two first downloads of one item at the same time are both counted without an error", async () => {
  const results = await Promise.all([countDownload("alice", "42"), countDownload("bob", "42")])
  assert.deepEqual(results, [true, true])
  assert.deepEqual(await allDownloadStats(), [{ id: "42", downloads: 2 }])
})

test("concurrent downloads of an item that already has a count lose none", async () => {
  await countDownload("carol", "7")
  await Promise.all(["a", "b", "c", "d", "e"].map((who) => countDownload(who, "7")))
  assert.equal((await allDownloadStats()).find((r) => r.id === "7").downloads, 6)
})
