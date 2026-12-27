#!/usr/bin/env node
// Lockout recovery: sets a new random password for an admin account (or creates one) straight in the account
// database, signs that account out everywhere and prints the password once. Run it on the server machine:
//
//   node scripts/reset-admin.mjs                 first enabled admin (or creates "admin" if none exists)
//   node scripts/reset-admin.mjs alice           that account (created as an admin if it does not exist)
//   node scripts/reset-admin.mjs alice --password "a long passphrase"
//   node scripts/reset-admin.mjs --db D:\path\to\auth.sqlite
//
// Stop the server first for local accounts if you can; SQLite handles a concurrent write, but a running
// server may cache a session for up to AUTH_SESSION_CACHE_SECONDS (default 0).
import { createRequire } from "node:module"
import { randomBytes, scryptSync } from "node:crypto"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
require("./load-config.cjs").loadConfig()

const args = process.argv.slice(2)
if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node scripts/reset-admin.mjs [username] [--password <passphrase>] [--db <path to auth.sqlite>]\n\nSets a new random password (or the one you pass) for an admin account, creating it if needed,\nsigns that account out everywhere and prints the password once.")
  process.exit(0)
}
const flag = (name) => {
  const i = args.indexOf(name)
  if (i < 0) return undefined
  const v = args[i + 1]
  args.splice(i, 2)
  return v
}
const dbArg = flag("--db")
const pwArg = flag("--password")
const wanted = args.find((a) => !a.startsWith("--"))

function fail(msg) {
  console.error(`\nreset-admin: ${msg}\n`)
  process.exit(1)
}

const MIN = Number.parseInt(process.env.AUTH_PASSWORD_MIN_LENGTH || "10", 10) || 10
if (pwArg !== undefined && (pwArg.length < MIN || pwArg.length > 256)) fail(`the password must be ${MIN}-256 characters.`)
if (wanted !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._@-]{2,63}$/.test(wanted)) fail("invalid username (3-64 characters: letters, numbers and . _ @ -).")
const password = pwArg ?? randomBytes(18).toString("base64url")

// Same format as lib/auth/password.ts: scrypt N=2^17 r=8 p=1.
function hashPassword(pw) {
  const salt = randomBytes(16)
  const key = scryptSync(pw.normalize("NFKC"), salt, 64, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 17 * 128 * 8 + 128 * 1024 * 1024 })
  return ["scrypt", 17, 8, 1, salt.toString("base64"), key.toString("base64")].join("$")
}
const nowIso = () => new Date().toISOString()
const uuid = () => crypto.randomUUID()

const useSupabase =
  process.env.AUTH_STORAGE === "supabase" ||
  (process.env.AUTH_STORAGE !== "local" && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY)

let store // { findAdmin(), findByName(n), setPassword(id, hash), create(name, hash), revokeSessions(id), log(...) }

if (useSupabase) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/+$/, "")
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) fail("AUTH_STORAGE=supabase needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
  const rest = async (method, p, body) => {
    const res = await fetch(`${base}/rest/v1/${p}`, {
      method,
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) fail(`Supabase said ${res.status}: ${await res.text()}`)
    return res.status === 204 ? [] : res.json()
  }
  console.log(`Accounts: Supabase (${base})`)
  store = {
    findAdmin: async () => (await rest("GET", "auth_users?role=eq.admin&disabled=eq.false&order=created_at.asc&limit=1"))[0],
    findByName: async (n) => (await rest("GET", `auth_users?username_key=eq.${encodeURIComponent(n.toLowerCase())}&limit=1`))[0],
    setPassword: (id, hash) => rest("PATCH", `auth_users?id=eq.${id}`, { password_hash: hash, disabled: false, updated_at: nowIso() }),
    create: async (n, hash) => (await rest("POST", "auth_users", { username: n, username_key: n.toLowerCase(), password_hash: hash, role: "admin" }))[0],
    revokeSessions: (id) => rest("DELETE", `auth_sessions?user_id=eq.${id}`),
    log: (detail, username, userId) => rest("POST", "auth_log", { event: "user_updated", username, user_id: userId, ip: "console", user_agent: "reset-admin script", detail }),
  }
} else {
  const sqlite = process.getBuiltinModule?.("node:sqlite")
  if (!sqlite) fail("local accounts need Node.js 22.13 or newer (node:sqlite).")
  const dir = process.env.CAPLAYGROUND_DIR && process.env.CAPLAYGROUND_DIR.toLowerCase() !== "browser" ? process.env.CAPLAYGROUND_DIR : path.join(root, "projects-data")
  const file = path.resolve(dbArg || process.env.AUTH_DB_PATH || path.join(dir, "auth.sqlite"))
  if (!existsSync(file)) fail(`no account database at ${file}\nStart the server once so it is created, or point to it with --db <path>.`)
  console.log(`Accounts: local database ${file}`)
  const db = new sqlite.DatabaseSync(file)
  db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;")
  store = {
    findAdmin: async () => db.prepare("select * from auth_users where role='admin' and disabled=0 order by created_at asc limit 1").get(),
    findByName: async (n) => db.prepare("select * from auth_users where username_key = ?").get(n.toLowerCase()),
    setPassword: async (id, hash) => db.prepare("update auth_users set password_hash=?, disabled=0, updated_at=? where id=?").run(hash, nowIso(), id),
    create: async (n, hash) => {
      const row = { id: uuid(), username: n, username_key: n.toLowerCase(), password_hash: hash }
      db.prepare("insert into auth_users (id, username, username_key, password_hash, role) values (?,?,?,?, 'admin')").run(row.id, row.username, row.username_key, row.password_hash)
      return { ...row, role: "admin" }
    },
    revokeSessions: async (id) => db.prepare("delete from auth_sessions where user_id=?").run(id),
    log: async (detail, username, userId) => db.prepare("insert into auth_log (event, username, user_id, ip, user_agent, detail) values ('user_updated', ?, ?, 'console', 'reset-admin script', ?)").run(username, userId, detail),
  }
}

const hash = hashPassword(password)
let user = wanted ? await store.findByName(wanted) : await store.findAdmin()
let action
if (user) {
  await store.setPassword(user.id, hash)
  action = `password reset${user.role === "admin" ? "" : ` (this account's role is "${user.role}", not admin)`}`
} else {
  const name = wanted || "admin"
  if (!wanted && (await store.findByName(name))) fail('an account named "admin" exists but is not an enabled admin; pass its name: node scripts/reset-admin.mjs admin')
  user = await store.create(name, hash)
  action = "admin account created"
}
await store.revokeSessions(user.id)
await store.log(`${action}; sessions revoked (reset-admin script)`, user.username, user.id)

const lines = [
  `CAPlayground: ${action}`,
  "",
  `  username: ${user.username}`,
  pwArg !== undefined ? "  password: (the one you passed)" : `  password: ${password}`,
  "",
  "All of this account's sessions were signed out.",
]
const w = Math.max(...lines.map((l) => l.length))
console.log(["", "=".repeat(w + 4), ...lines.map((l) => `| ${l.padEnd(w)} |`), "=".repeat(w + 4), ""].join("\n"))
