import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { test } from "node:test"
import { dataFolder } from "./helpers.mjs"

dataFolder()
process.env.AUTH_INTERNAL_SECRET = "test-secret"
const { authenticate } = await import("@/lib/auth/guard")

const SETTINGS = ["AUTH_BYPASS_LOCALHOST", "CAP_DESKTOP", "TRUST_PROXY", "AUTH_ORIGIN", "AUTH_RP_ID"]
const configure = (env) => {
  for (const name of SETTINGS) delete process.env[name]
  Object.assign(process.env, env)
}

// A browser on the server itself, and also what a proxy on the same machine sends for anyone in the world when it is
// given nothing but proxy_pass. The server cannot tell the two apart.
const signedInByItself = async () =>
  (await authenticate(new Request("https://127.0.0.1:3443/api/auth/me", { headers: { host: "127.0.0.1:3443", "x-cap-peer": "test-secret|127.0.0.1|0|1" } })))?.bypass === true

test("a server signs nobody in by itself unless told to", async () => {
  configure({})
  assert.equal(await signedInByItself(), false)
})

test("the server the Windows launcher starts signs in the person at that PC", async () => {
  configure({ CAP_DESKTOP: "true" })
  assert.equal(await signedInByItself(), true)
})

test("but not once it is set up to be reached from elsewhere", async () => {
  for (const published of [{ TRUST_PROXY: "127.0.0.1" }, { AUTH_ORIGIN: "https://media.example.com" }, { AUTH_RP_ID: "example.com" }]) {
    configure({ CAP_DESKTOP: "true", ...published })
    assert.equal(await signedInByItself(), false, Object.keys(published)[0])
  }
  configure({ CAP_DESKTOP: "true", TRUST_PROXY: "false" })
  assert.equal(await signedInByItself(), true)
})

test("AUTH_BYPASS_LOCALHOST, when set, decides", async () => {
  configure({ AUTH_BYPASS_LOCALHOST: "true", AUTH_ORIGIN: "https://media.example.com" })
  assert.equal(await signedInByItself(), true)
  configure({ CAP_DESKTOP: "true", AUTH_BYPASS_LOCALHOST: "false" })
  assert.equal(await signedInByItself(), false)
})

test("the committed settings files leave it unset", () => {
  const { parse } = createRequire(import.meta.url)("../../../scripts/load-config.cjs")
  for (const file of ["../../../caplayground.env", "../.env.example"]) {
    assert.equal(parse(readFileSync(new URL(file, import.meta.url), "utf8")).AUTH_BYPASS_LOCALHOST, undefined, file)
  }
})
