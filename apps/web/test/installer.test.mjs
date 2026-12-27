// scripts/install.sh, the parts that can be checked without Docker: what it refuses, and that settings are kept.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { fileURLToPath } from "node:url"

const script = fileURLToPath(new URL("../../../scripts/install.sh", import.meta.url))
const skip = process.platform !== "linux" && "the installer is for Linux"
const dir = mkdtempSync(path.join(os.tmpdir(), "cap-install-"))
after(() => rmSync(dir, { recursive: true, force: true }))

const sh = (commands) => execFileSync("bash", ["-c", `source "${script}"; ${commands}`], { env: { ...process.env, CAP_SOURCE_ONLY: "1", CAP_REPO: "", CAP_IMAGE_REPO: "" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
const refused = (commands, message) => assert.throws(() => sh(commands), (error) => message.test(error.stderr))

test("refuses folders it must not take over, and values a settings file would misread", { skip }, () => {
  for (const folder of ["/", "/home", "/usr/", "relative", "/a b", "/x/../etc"]) refused(`check_folder '${folder}' --dir`, /--dir/)
  sh("check_folder /opt/caplayground --dir")
  refused("parse_args --port 70000; check_args", /not a port/)
  refused("parse_args --host 'a.lan;reboot'; check_args", /--host/)
  refused("parse_args --ref ../x; check_args", /branch, tag or commit/)
  refused("parse_args --purge; check_args", /--uninstall/)
  refused("parse_args --nonsense", /unknown option/)
})

test("a data folder holding other files is left alone", { skip }, () => {
  writeFileSync(path.join(dir, "someone-elses-file"), "x")
  refused(`prepare_data '${dir}'`, /holds other files/)
})

test("changing one setting keeps the rest, including lines added by hand", { skip }, () => {
  writeFileSync(path.join(dir, ".env"), "# mine\nCAP_PORT=3443\nAUTH_ORIGIN=https://a.example\n")
  sh(`DIR='${dir}'; set_env CAP_PORT 8443; set_env CAP_TLS_NAMES a.lan`)
  assert.equal(readFileSync(path.join(dir, ".env"), "utf8"), "# mine\nAUTH_ORIGIN=https://a.example\nCAP_PORT=8443\nCAP_TLS_NAMES=a.lan\n")
  assert.equal(sh(`DIR='${dir}'; get_env CAP_PORT`).trim(), "8443")
  assert.equal(sh(`DIR='${dir}'; get_env NOT_THERE`), "")
})

test("the setup token is long and different each time", { skip }, () => {
  const [a, b] = sh("random_token; echo; random_token").trim().split("\n")
  assert.match(a, /^[0-9a-f]{48}$/)
  assert.notEqual(a, b)
})

test("the published image is run unless building is asked for, and the choice is kept", { skip }, () => {
  const mode = (args, env = "") => {
    writeFileSync(path.join(dir, ".env"), env)
    return sh(`DIR='${dir}'; parse_args ${args}; check_args; DIR='${dir}'; choose_image; echo "$BUILD|$IMAGE|$SOURCE"`).trim()
  }
  const published = "ghcr.io/chr0mx/caplayground"
  assert.equal(mode(""), `0|${published}:latest|`)
  assert.equal(mode("--tag 1.0.0"), `0|${published}:1.0.0|`)
  assert.equal(mode("--image registry.example/x:1"), "0|registry.example/x:1|")
  assert.equal(mode("--build"), "1||")
  assert.equal(mode("", `CAP_IMAGE=${published}:mcp-server\n`), `0|${published}:mcp-server|`)
  assert.equal(mode("", "CAP_BUILD=1\nCAP_BUILD_FROM=/home/me/code\n"), "1||/home/me/code")
  assert.equal(mode("--tag latest", "CAP_BUILD=1\n"), `0|${published}:latest|`)
  // An installation from when the installer always built switches to the published image.
  assert.equal(mode("", "CAP_SOURCE_DIR=./src\nCAP_REF=mcp-server\n"), `0|${published}:latest|`)
  refused("parse_args --build --tag 1; check_args", /either build/)
  refused("parse_args --image a --tag b; check_args", /either --image or --tag/)
  refused("parse_args --tag 'a b'; check_args", /image tag/)
})

test("a removed setting leaves the others", { skip }, () => {
  writeFileSync(path.join(dir, ".env"), "A=1\nCAP_BUILD=1\nB=2\n")
  sh(`DIR='${dir}'; unset_env CAP_BUILD; unset_env NOT_THERE`)
  assert.equal(readFileSync(path.join(dir, ".env"), "utf8"), "A=1\nB=2\n")
})
