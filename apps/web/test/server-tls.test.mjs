import assert from "node:assert/strict"
import { X509Certificate } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { ensureCertificate, parseNames } from "../server-tls.mjs"

const dir = mkdtempSync(path.join(os.tmpdir(), "cap-tls-"))
after(() => rmSync(dir, { recursive: true, force: true }))
const leaf = (tls) => new X509Certificate(tls.cert.slice(0, tls.cert.indexOf("-----END CERTIFICATE-----") + 25))

test("the names list is split, tidied and rid of what a certificate cannot hold", () => {
  assert.deepEqual(parseNames(" 192.168.1.20, Server.lan ,[fd00::2], bad name, ,http://x"), ["192.168.1.20", "server.lan", "fd00::2"])
})

test("with names given, the certificate covers them and is kept when the machine's own address changes", async () => {
  const names = ["192.168.1.20", "wallpapers.lan"]
  const first = await ensureCertificate(dir, { names })
  assert.ok(first.made)
  const certificate = leaf(first)
  assert.ok(certificate.checkIP("192.168.1.20"))
  assert.ok(certificate.checkHost("wallpapers.lan"))
  assert.ok(certificate.checkIP("127.0.0.1"))
  // A container gets another address each time it is made again; that must not mean a new certificate.
  const again = await ensureCertificate(dir, { names })
  assert.equal(again.made, null)
  assert.equal(again.fingerprint, first.fingerprint)
})

test("a name added later makes a new certificate", async () => {
  const more = await ensureCertificate(dir, { names: ["192.168.1.20", "wallpapers.lan", "10.0.0.7"] })
  assert.match(more.made, /did not name 10\.0\.0\.7/)
  assert.ok(leaf(more).checkIP("10.0.0.7"))
})
