import assert from "node:assert/strict"
import { test } from "node:test"
import { dataFolder } from "./helpers.mjs"

dataFolder()
process.env.AUTH_INTERNAL_SECRET = "test-secret" // what server.mjs signs the socket facts with
process.env.AUTH_SETUP_TOKEN = "setup-me"
process.env.AUTH_BYPASS_LOCALHOST = "false"

const { NextRequest } = await import("next/server")
const { createUser } = await import("@/lib/auth/users")
const { createSession } = await import("@/lib/auth/sessions")
const password = await import("@/app/api/auth/password/route")
const setup = await import("@/app/api/auth/setup/route")

const ORIGIN = "https://localhost:3443"
const call = (route, path, ip, body, headers = {}) =>
  route.POST(
    new NextRequest(`${ORIGIN}${path}`, {
      method: "POST",
      headers: { host: "localhost:3443", origin: ORIGIN, "content-type": "application/json", "x-cap-peer": `test-secret|${ip}|0|1`, ...headers },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  )

test("guesses at the setup token are limited", async () => {
  const codes = []
  for (let i = 0; i < 25; i++) codes.push((await call(setup, "/api/auth/setup", "203.0.113.1", { username: "x", password: "y", setupToken: `guess-${i}` })).status)
  assert.equal(codes[0], 403)
  assert.equal(codes.at(-1), 429)
})

test("guesses at the current password on a password change are limited", async () => {
  const user = await createUser({ username: "victim", password: "correct horse battery", role: "user" })
  const { token, csrf } = await createSession(user.id, "203.0.113.2", "test")
  const headers = { cookie: `__Secure-caplayground_session=${token}`, "x-csrf-token": csrf }
  const change = (currentPassword) => call(password, "/api/auth/password", "203.0.113.2", { currentPassword, newPassword: "another long passphrase" }, headers)
  const codes = []
  for (let i = 0; i < 7; i++) codes.push((await change(`guess-${i}`)).status)
  assert.equal(codes[0], 400)
  assert.equal(codes.at(-1), 429)
  assert.equal((await change("correct horse battery")).status, 429, "a limited caller is not told whether this guess was right")
})
