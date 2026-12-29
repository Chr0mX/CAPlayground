// Production/dev entry point:  node server.mjs [--dev]
//
// Why a custom server: Next.js fills x-forwarded-for/-proto/-host from the socket when they are
// absent (next/dist/server/base-server.js), so application code cannot tell "direct loopback
// connection" from "proxied" by looking at those headers. This wrapper records, before Next
// touches the request, the real socket peer, whether the client itself sent any forwarding
// header, and whether the socket is TLS. The values travel in `x-cap-peer`, signed with a
// per-process secret that clients cannot know (AUTH_INTERNAL_SECRET). The same header sent by a
// client is always overwritten.
//
// The app is served over HTTPS only (port 3443; HTTPS_PORT changes it), with a certificate made on first start: see
// server-tls.mjs. The plain HTTP port (PORT, 3000) redirects there, apart from the certificate itself, which another
// device has to fetch before it can trust this server, and requests from a reverse proxy that ends TLS itself.
//
// In a container: PUBLIC_HTTPS_PORT / PUBLIC_HTTP_PORT are the ports as published, CAP_TLS_NAMES the names and addresses
// of the host, and CAP_CERT_DIR a folder that outlives the container.
import { createServer } from "node:http"
import { createServer as createSecureServer } from "node:https"
import { randomBytes } from "node:crypto"
import { createRequire } from "node:module"
import { accessSync, constants, existsSync, mkdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import next from "next"

// Settings file (caplayground.env in the repo root): real environment variables win over it.
const loader = fileURLToPath(new URL("../../scripts/load-config.cjs", import.meta.url))
if (existsSync(loader)) {
  const r = createRequire(import.meta.url)(loader).loadConfig()
  if (r.found) console.log(`> settings: ${r.file}${r.applied.length ? ` (${r.applied.length} applied)` : ""}`)
}

// Data folder default, the same as the Windows launcher's: <repo>/projects-data (projects, imports, accounts).
// "browser" keeps projects in each browser; accounts then still need a folder for auth.sqlite.
if (existsSync(loader) && !process.env.PROJECTS_DIR) {
  const repoRoot = fileURLToPath(new URL("../../", import.meta.url))
  const fallback = `${repoRoot}projects-data`
  if (!process.env.CAPLAYGROUND_DIR) process.env.CAPLAYGROUND_DIR = fallback
  if (process.env.CAPLAYGROUND_DIR.toLowerCase() === "browser") {
    delete process.env.CAPLAYGROUND_DIR
    process.env.AUTH_DB_PATH ||= `${fallback}/auth.sqlite`
  }
}

// A data folder this user cannot write (a folder of root's mounted into a container) leaves a server that starts and
// then cannot sign anyone in: stop here, with the reason.
if (process.env.CAPLAYGROUND_DIR) {
  try {
    mkdirSync(process.env.CAPLAYGROUND_DIR, { recursive: true })
    accessSync(process.env.CAPLAYGROUND_DIR, constants.W_OK)
  } catch (error) {
    console.error(`> Cannot start: the data folder ${process.env.CAPLAYGROUND_DIR} cannot be written (${error.code || error.message}).`)
    console.error(`  Give it to the user this server runs as, id ${process.getuid?.() ?? "?"}. With Docker: sudo chown -R 1000:1000 <the folder mounted at /data>`)
    process.exit(1)
  }
}

// Make the data folder's sub-folders at once, so that files can be put into imports/ before anyone has signed in.
if (process.env.CAPLAYGROUND_DIR || process.env.PROJECTS_DIR) {
  const projects = process.env.PROJECTS_DIR || path.join(process.env.CAPLAYGROUND_DIR, "projects")
  const data = process.env.CAPLAYGROUND_DIR || path.dirname(path.resolve(projects))
  for (const folder of [projects, process.env.IMPORTS_DIR || path.join(data, "imports"), path.join(data, "user imports")]) {
    try {
      mkdirSync(folder, { recursive: true })
    } catch (error) {
      console.warn(`> Cannot make ${folder} (${error.code || error.message})`)
    }
  }
}

const dev = process.argv.includes("--dev") || process.env.NODE_ENV === "development"
const hostname = process.env.HOST || "0.0.0.0"
const port = Number.parseInt(process.env.PORT || "3000", 10)

process.env.AUTH_INTERNAL_SECRET = randomBytes(32).toString("hex")
const SECRET = process.env.AUTH_INTERNAL_SECRET

// Keep in sync with FORWARDING_HEADERS in lib/auth/net.ts
const FORWARDING = [
  "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-forwarded-server",
  "x-real-ip", "forwarded", "via", "cf-connecting-ip", "cf-ray", "true-client-ip", "x-client-ip",
  "x-cluster-client-ip", "fastly-client-ip", "x-original-forwarded-for", "x-vercel-forwarded-for",
]

function stamp(req) {
  const sawForwarding = FORWARDING.some((h) => req.headers[h] !== undefined)
  const peer = req.socket.remoteAddress || ""
  const tls = req.socket.encrypted ? "1" : "0"
  req.headers["x-cap-peer"] = [SECRET, peer, sawForwarding ? "1" : "0", tls].join("|")
}

// Next writes every loopback address in a request's URL as "localhost", but compares a rewrite against the name given
// here. When the two differ, the sign-in screen's rewrite of "/" looks like another site, which Next tries to proxy to
// and fails: with HOST=127.0.0.1, every signed-out visitor got an error page.
const appHostname = /^(127(\.\d{1,3}){3}|::1|\[::1\])$/.test(hostname) ? "localhost" : hostname
const app = next({ dev, hostname: appHostname, port })
const handle = app.getRequestHandler()
await app.prepare()

function fail(message) {
  console.error(`> Cannot start: ${message}`)
  process.exit(1)
}

function httpsPort() {
  let setting = (process.env.HTTPS_PORT || "3443").trim().toLowerCase()
  if (setting === "off") {
    console.warn("> HTTPS_PORT=off no longer works: the app is only served over HTTPS. Using 3443.")
    setting = "3443"
  }
  const value = Number(setting)
  if (!Number.isInteger(value) || value < 1 || value > 65535 || value === port) fail(`HTTPS_PORT must be a port other than ${port} (it is "${setting}")`)
  return value
}
const securePort = httpsPort()
// Behind a published or forwarded port, the address bar needs the outside number, not the one listened on here.
const publicSecurePort = Number.parseInt(process.env.PUBLIC_HTTPS_PORT || "", 10) || securePort
const publicPort = Number.parseInt(process.env.PUBLIC_HTTP_PORT || "", 10) || port

// Without a certificate there is nothing to serve: falling back to plain HTTP is exactly what must not happen.
const certificateDir = process.env.CAP_CERT_DIR ? path.resolve(process.env.CAP_CERT_DIR) : fileURLToPath(new URL("../../certs", import.meta.url))
let tls, lanAddresses, names
try {
  const module = await import("./server-tls.mjs")
  lanAddresses = module.lanAddresses
  names = module.parseNames(process.env.CAP_TLS_NAMES)
  tls = await module.ensureCertificate(certificateDir, { names })
} catch (error) {
  fail(`the HTTPS certificate could not be made (${error.message})`)
}

// Dev HMR websocket and any other upgrade requests.
const upgrade = app.getUpgradeHandler?.()

/** The certificate a phone installs. It is public, and is served before Next and the sign-in. */
function sendCertificate(res) {
  res.writeHead(200, {
    "Content-Type": "application/x-x509-ca-cert",
    "Content-Disposition": 'attachment; filename="caplayground-ca.crt"',
    "Cache-Control": "no-store",
  })
  res.end(tls.ca)
}

/**
 * A plain HTTP request that reached a TLS-ending reverse proxy over HTTPS. A browser cannot add this header itself, so
 * the only one who can fake it is a client choosing to send its own traffic unencrypted.
 */
function behindTlsProxy(req) {
  const trust = (process.env.TRUST_PROXY || "").trim()
  if (!trust || /^(0|false|no|off)$/i.test(trust)) return false
  return String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase() === "https"
}

/** The same address on the HTTPS port. 307 is not remembered by browsers, so a changed port takes effect. */
function redirectToHttps(req, res) {
  let host
  try {
    host = new URL(`http://${req.headers.host}`).hostname
  } catch {
    res.writeHead(400).end()
    return
  }
  const target = req.url.startsWith("/") ? req.url : "/"
  res.writeHead(307, { Location: `https://${host}:${publicSecurePort}${target}`, "Cache-Control": "no-store" }).end()
}

function serve(req, res) {
  stamp(req)
  handle(req, res)
}

const secure = createSecureServer({ key: tls.key, cert: tls.cert }, (req, res) => (req.url === "/ca.crt" ? sendCertificate(res) : serve(req, res)))
const plain = createServer((req, res) => {
  if (req.url === "/ca.crt") sendCertificate(res)
  else if (behindTlsProxy(req)) serve(req, res)
  else redirectToHttps(req, res)
})
if (upgrade) {
  secure.on("upgrade", (req, socket, head) => {
    stamp(req)
    upgrade(req, socket, head)
  })
  plain.on("upgrade", (req, socket, head) => {
    if (!behindTlsProxy(req)) return socket.destroy()
    stamp(req)
    upgrade(req, socket, head)
  })
}

secure.on("error", (error) => fail(`cannot listen on HTTPS port ${securePort} (${error.code || error.message})`))
plain.on("error", (error) => fail(`cannot listen on port ${port} (${error.code || error.message})`))

secure.listen(securePort, hostname, () => {
  plain.listen(port, hostname, () => {
    if (tls.made) console.log(`> HTTPS: made a new certificate in ${certificateDir} (${tls.made})`)
    console.log(`> CAPlayground ready (${dev ? "development" : "production"}), HTTPS only; http port ${publicPort} redirects`)
    // In a container the addresses seen here are its own, which nobody outside can use.
    if (!names.length) console.log(`> HTTPS: https://127.0.0.1:${publicSecurePort}`)
    const addresses = (names.length ? names : lanAddresses().main).map((a) => (a.includes(":") ? `[${a}]` : a))
    for (const a of addresses) console.log(`> HTTPS: https://${a}:${publicSecurePort}`)
    if (addresses.length) {
      console.log(`> To trust it on a phone or another computer, open http://${addresses[0]}:${publicPort}/ca.crt there and install it`)
      console.log(`  iPhone: Allow, then Settings > Profile Downloaded > Install, then Settings > General > About >`)
      console.log(`  Certificate Trust Settings and switch it on. Fingerprint (SHA-256): ${tls.fingerprint}`)
    }
  })
})

// Docker and systemd stop a server with SIGTERM: let what is being sent or received finish, but not for long.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    let open = 2
    const closed = () => --open || process.exit(0)
    secure.close(closed)
    plain.close(closed)
    setTimeout(() => process.exit(0), 5000).unref()
  })
}
