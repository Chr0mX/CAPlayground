#!/usr/bin/env node
/**
 * Entry point, so an MCP client can start the server from any directory with `node <repo>/apps/mcp/start.mjs`:
 * reads the same settings file and data folder as the web server, then runs the TypeScript sources through tsx.
 */
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

// stdout carries the protocol: anything a library logs has to go to stderr.
for (const method of ["log", "info", "debug", "trace", "dir", "table"]) console[method] = (...args) => console.error(...args)

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, "..", "..")
const web = path.join(repo, "apps", "web")
const require = createRequire(import.meta.url)

require(path.join(repo, "scripts", "load-config.cjs")).loadConfig()
// A relative folder means relative to where the web server runs, not to wherever the MCP client started this.
for (const key of ["CAPLAYGROUND_DIR", "PROJECTS_DIR", "IMPORTS_DIR"]) {
  const value = process.env[key]
  if (value && value.toLowerCase() !== "browser") process.env[key] = path.resolve(web, value)
}
if (!process.env.PROJECTS_DIR) {
  process.env.CAPLAYGROUND_DIR ||= path.join(repo, "projects-data")
  if (process.env.CAPLAYGROUND_DIR.toLowerCase() === "browser") delete process.env.CAPLAYGROUND_DIR
}

try {
  require.resolve(path.join(web, "node_modules", "jszip"))
} catch {
  console.error(`The web app's dependencies are not installed. Run "npm install" in ${web} and try again.`)
  process.exit(1)
}

process.env.TSX_TSCONFIG_PATH = path.join(here, "tsconfig.json")
require("tsx/cjs/api").register()
const { register } = await import("tsx/esm/api")
register({ tsconfig: process.env.TSX_TSCONFIG_PATH })

try {
  const server = await import(pathToFileURL(path.join(here, "src", "server.ts")).href)
  server.main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
