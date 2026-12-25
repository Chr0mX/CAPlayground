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
// The same app is also served over HTTPS (port 3443; HTTPS_PORT changes it, HTTPS_PORT=off stops it) with a
// certificate made on first start, for phones and other computers on the network: see server-tls.mjs.
import { createServer } from "node:http"
import { createServer as createSecureServer } from "node:https"
import { randomBytes } from "node:crypto"
import { createRequire } from "node:module"
import { existsSync } from "node:fs"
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

const app = next({ dev, hostname, port })
const handle = app.getRequestHandler()
await app.prepare()

// Dev HMR websocket and any other upgrade requests.
const upgrade = app.getUpgradeHandler?.()
// The certificate a phone installs, once there is one. It is public, and it is served before Next and the sign-in:
// over plain HTTP too, so fetching it needs no warning to be clicked away.
let rootCertificate = null

function wire(server) {
  server.on("request", (req, res) => {
    if (rootCertificate && req.url === "/ca.crt") {
      res.writeHead(200, {
        "Content-Type": "application/x-x509-ca-cert",
        "Content-Disposition": 'attachment; filename="caplayground-ca.crt"',
        "Cache-Control": "no-store",
      })
      res.end(rootCertificate)
      return
    }
    stamp(req)
    handle(req, res)
  })
  if (upgrade) {
    server.on("upgrade", (req, socket, head) => {
      stamp(req)
      upgrade(req, socket, head)
    })
  }
  return server
}

/** HTTPS beside HTTP. Anything wrong here leaves HTTP running and says why. */
async function listenSecure() {
  const setting = (process.env.HTTPS_PORT || "3443").trim().toLowerCase()
  if (setting === "off") return
  const securePort = Number(setting)
  if (!Number.isInteger(securePort) || securePort < 1 || securePort > 65535 || securePort === port) {
    console.warn(`> HTTPS is off: HTTPS_PORT must be a port other than ${port}, or "off" (it is "${setting}")`)
    return
  }
  try {
    const { ensureCertificate, lanAddresses } = await import("./server-tls.mjs")
    const dir = fileURLToPath(new URL("../../certs", import.meta.url))
    const tls = await ensureCertificate(dir)
    const secure = wire(createSecureServer({ key: tls.key, cert: tls.cert }))
    secure.on("error", (error) => console.warn(`> HTTPS is off: cannot listen on port ${securePort} (${error.code || error.message})`))
    secure.listen(securePort, hostname, () => {
      rootCertificate = tls.ca
      if (tls.made) console.log(`> HTTPS: made a new certificate in ${dir} (${tls.made})`)
      const addresses = lanAddresses().main
      for (const ip of addresses.length ? addresses : ["127.0.0.1"]) console.log(`> HTTPS: https://${ip}:${securePort}`)
      if (addresses.length) {
        console.log(`> To trust it on a phone or another computer, open http://${addresses[0]}:${port}/ca.crt there and install it`)
        console.log(`  iPhone: Allow, then Settings > Profile Downloaded > Install, then Settings > General > About >`)
        console.log(`  Certificate Trust Settings and switch it on. Fingerprint (SHA-256): ${tls.fingerprint}`)
      }
    })
  } catch (error) {
    console.warn(`> HTTPS is off: ${error.message}`)
  }
}

wire(createServer()).listen(port, hostname, () => {
  console.log(`> CAPlayground ready on http://${hostname}:${port} (${dev ? "development" : "production"})`)
  void listenSecure()
})
