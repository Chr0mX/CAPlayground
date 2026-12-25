// HTTPS for the other devices on the network. Browsers give a page the private file system (OPFS) and
// crypto.randomUUID only over HTTPS or on localhost, so a phone on http://192.168.x.x does without.
//
// On first start, and whenever it is missing, about to run out or no longer names this computer's address, a
// certificate is made in <repo>/certs:
//   ca.crt       what a phone or another computer installs to trust this server (self-signed, not secret)
//   server.crt   the server's certificate, signed by it
//   server.key   the server's private key
// The key that signed them is thrown away, so trusting ca.crt vouches for this one server certificate and nothing
// else: nobody can make further certificates with it, even with a copy of the folder.
import "reflect-metadata"
import * as x509 from "@peculiar/x509"
import { createPrivateKey, KeyObject, randomBytes, webcrypto, X509Certificate } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

x509.cryptoProvider.set(webcrypto)

const ALGORITHM = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" }
const DAY = 86_400_000
// Apple refuses server certificates valid for more than 825 days.
const VALID_DAYS = 800
const RENEW_DAYS = 30
// Interfaces that come and go with virtual machines, containers and VPNs: a change on one of these alone is no
// reason to make a new certificate, which every phone would then have to be told to trust again.
const PASSING = /^(docker|br-|veth|virbr|vethernet|vmware|vmnet|vboxnet|virtualbox|utun|tun|tap|wg|zt|tailscale)/i

/** This computer's IPv4 addresses on the network: all of them, and those of its ordinary network cards. */
export function lanAddresses(interfaces = os.networkInterfaces()) {
  const all = []
  const main = []
  for (const [name, addresses] of Object.entries(interfaces)) {
    for (const a of addresses || []) {
      if (a.internal || (a.family !== "IPv4" && a.family !== 4) || a.address.startsWith("169.254.")) continue
      all.push(a.address)
      if (!PASSING.test(name)) main.push(a.address)
    }
  }
  return { all, main }
}

function altNames(addresses, hostname) {
  const host = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(hostname) ? hostname.toLowerCase() : ""
  const dns = new Set(["localhost", host, host && !host.includes(".") ? `${host}.local` : ""].filter(Boolean))
  const ips = new Set(["127.0.0.1", "::1", ...addresses])
  return [...[...dns].map((value) => ({ type: "dns", value })), ...[...ips].map((value) => ({ type: "ip", value }))]
}

/** A positive 128-bit serial number. */
function serial() {
  const bytes = randomBytes(16)
  bytes[0] = (bytes[0] & 0x7f) | 0x40
  return bytes.toString("hex")
}

async function make(dir, addresses, hostname) {
  const signer = await webcrypto.subtle.generateKey(ALGORITHM, false, ["sign", "verify"])
  const server = await webcrypto.subtle.generateKey(ALGORITHM, true, ["sign", "verify"])
  const notBefore = new Date(Date.now() - DAY) // a phone with a slightly slow clock
  const notAfter = new Date(Date.now() + VALID_DAYS * DAY)
  const root = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: serial(),
    name: `CN=CAPlayground on ${hostname.replace(/[^a-z0-9.-]/gi, "-") || "this computer"}`,
    notBefore,
    notAfter,
    signingAlgorithm: ALGORITHM,
    keys: signer,
    extensions: [
      new x509.BasicConstraintsExtension(true, 0, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign, true),
      await x509.SubjectKeyIdentifierExtension.create(signer.publicKey),
    ],
  })
  const leaf = await x509.X509CertificateGenerator.create({
    serialNumber: serial(),
    subject: "CN=CAPlayground server",
    issuer: root.subject,
    notBefore,
    notAfter,
    signingAlgorithm: ALGORITHM,
    publicKey: server.publicKey,
    signingKey: signer.privateKey,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
      new x509.SubjectAlternativeNameExtension(altNames(addresses, hostname)),
      await x509.SubjectKeyIdentifierExtension.create(server.publicKey),
      await x509.AuthorityKeyIdentifierExtension.create(signer.publicKey),
    ],
  })
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const key = KeyObject.from(server.privateKey).export({ type: "pkcs8", format: "pem" })
  writeFileSync(path.join(dir, "server.key"), key, { mode: 0o600 })
  writeFileSync(path.join(dir, "server.crt"), `${leaf.toString("pem")}\n`)
  writeFileSync(path.join(dir, "ca.crt"), `${root.toString("pem")}\n`)
}

function read(dir) {
  try {
    const [key, cert, ca] = ["server.key", "server.crt", "ca.crt"].map((name) => readFileSync(path.join(dir, name), "utf8"))
    return { key, cert, ca }
  } catch {
    return null
  }
}

/** Why the certificate in `dir` cannot be used, or null when it can. */
function problem(files, addresses) {
  if (!files) return "there was none"
  try {
    const leaf = new X509Certificate(files.cert)
    const root = new X509Certificate(files.ca)
    if (!leaf.checkPrivateKey(createPrivateKey(files.key)) || !leaf.verify(root.publicKey)) return "the files did not match"
    if (new Date(leaf.validFrom).getTime() > Date.now()) return "it was not valid yet (was the clock wrong?)"
    if (new Date(leaf.validTo).getTime() - Date.now() < RENEW_DAYS * DAY) return "it was about to run out"
    const missing = addresses.filter((ip) => !leaf.checkIP(ip))
    return missing.length ? `this computer's address is now ${missing.join(", ")}` : null
  } catch {
    return "it could not be read"
  }
}

/**
 * The certificate to serve with, made first if needed. `made` says why a new one was made (null: the old one is
 * still good); `fingerprint` is that of ca.crt, to compare with what a phone shows before trusting it.
 */
export async function ensureCertificate(dir, { addresses = lanAddresses(), hostname = os.hostname() } = {}) {
  const made = problem(read(dir), addresses.main)
  if (made) await make(dir, addresses.all, hostname)
  const files = read(dir)
  const wrong = problem(files, addresses.main)
  if (wrong) throw new Error(`the new certificate cannot be used: ${wrong}`)
  return {
    key: files.key,
    cert: `${files.cert}${files.ca}`,
    ca: files.ca,
    made,
    fingerprint: new X509Certificate(files.ca).fingerprint256,
  }
}
