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

const sh = (commands) => execFileSync("bash", ["-c", `source "${script}"; ${commands}`], { env: { ...process.env, CAP_SOURCE_ONLY: "1" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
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
