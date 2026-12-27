import path from "node:path"
import { mkdirSync } from "node:fs"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"

/**
 * Local account storage, used when no Supabase project is configured.
 *
 * The auth code talks to a supabase-js client. For local mode that client gets a custom `fetch`, which
 * answers the PostgREST-style requests supabase-js produces from a SQLite file
 * (<data folder>/auth.sqlite, node:sqlite, Node 22.13+). Same code path, same query semantics, no server.
 */

const SCHEMA = `
create table if not exists auth_users (
  id text primary key default (lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-4'||substr(lower(hex(randomblob(2))),2)||'-'||substr('89ab',abs(random())%4+1,1)||substr(lower(hex(randomblob(2))),2)||'-'||lower(hex(randomblob(6)))),
  username text not null,
  username_key text not null unique,
  password_hash text,
  role text not null default 'user' check (role in ('admin','user')),
  disabled integer not null default 0,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at text,
  last_login_ip text
);
create table if not exists auth_sessions (
  id text primary key default (lower(hex(randomblob(16)))),
  user_id text not null references auth_users(id) on delete cascade,
  token_hash text not null unique,
  csrf_token text not null,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at text not null,
  ip text,
  user_agent text
);
create index if not exists auth_sessions_user_idx on auth_sessions (user_id);
create table if not exists auth_passkeys (
  id text primary key default (lower(hex(randomblob(16)))),
  user_id text not null references auth_users(id) on delete cascade,
  credential_id text not null unique,
  public_key text not null,
  counter integer not null default 0,
  transports text,
  label text not null default 'Passkey',
  device_type text,
  backed_up integer not null default 0,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at text
);
create index if not exists auth_passkeys_user_idx on auth_passkeys (user_id);
create table if not exists auth_challenges (
  id text primary key default (lower(hex(randomblob(16)))),
  purpose text not null check (purpose in ('register','login')),
  challenge text not null,
  user_id text references auth_users(id) on delete cascade,
  expires_at text not null,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create table if not exists auth_groups (
  id text primary key default (lower(hex(randomblob(16)))),
  name text not null,
  name_key text not null unique,
  description text not null default '',
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create table if not exists auth_group_members (
  group_id text not null references auth_groups(id) on delete cascade,
  user_id text not null references auth_users(id) on delete cascade,
  primary key (group_id, user_id)
);
create table if not exists auth_group_tags (
  group_id text not null references auth_groups(id) on delete cascade,
  tag text not null,
  primary key (group_id, tag)
);
create table if not exists auth_item_tags (
  item_id text not null,
  tag text not null,
  primary key (item_id, tag)
);
create table if not exists auth_log (
  id integer primary key autoincrement,
  at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  event text not null,
  username text,
  attempted_username text,
  user_id text,
  ip text,
  user_agent text,
  detail text
);
create index if not exists auth_log_at_idx on auth_log (at desc);
create index if not exists auth_log_event_at_idx on auth_log (event, at desc);
create index if not exists auth_log_ip_at_idx on auth_log (ip, at desc);
create table if not exists auth_download_stats (
  item_id text primary key,
  downloads integer not null default 0,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create table if not exists auth_meta (
  key text primary key,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`

const BOOL_COLS = new Set(["disabled", "backed_up"])
const ARRAY_COLS = new Set(["transports"])
const ID = /^[a-z_][a-z0-9_]*$/
const TABLES = new Set(["auth_users", "auth_sessions", "auth_passkeys", "auth_challenges", "auth_groups", "auth_group_members", "auth_group_tags", "auth_item_tags", "auth_log", "auth_meta", "auth_download_stats"])

class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: string) {
    super(message)
  }
}

const q = (s: string) => {
  if (!ID.test(s)) throw new HttpError(400, `bad identifier ${s}`)
  return `"${s}"`
}

type Sqlite = { exec(sql: string): void; prepare(sql: string): { all(...p: unknown[]): any[]; run(...p: unknown[]): unknown } }

const g = globalThis as unknown as { __capLocalDb?: Sqlite; __capLocalClient?: SupabaseClient }

export function localDbPath(): string {
  const explicit = (process.env.AUTH_DB_PATH || "").trim()
  if (explicit) return path.resolve(explicit)
  const root = (process.env.CAPLAYGROUND_DIR || "").trim()
  const dir = root ? path.resolve(root) : path.resolve(process.cwd(), "auth-data")
  return path.join(dir, "auth.sqlite")
}

function openDb(): Sqlite {
  if (g.__capLocalDb) return g.__capLocalDb
  const mod = (process as any).getBuiltinModule?.("node:sqlite")
  if (!mod) throw new HttpError(503, "Local accounts need Node.js 22.13 or newer (node:sqlite). Update Node.js, or configure Supabase instead.")
  const file = localDbPath()
  mkdirSync(path.dirname(file), { recursive: true })
  const db = new mod.DatabaseSync(file) as Sqlite
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;")
  db.exec(SCHEMA)
  g.__capLocalDb = db
  return db
}

function splitTop(s: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ""
  for (const ch of s) {
    if (ch === "(") depth++
    if (ch === ")") depth--
    if (ch === "," && depth === 0) {
      out.push(cur)
      cur = ""
    } else cur += ch
  }
  if (cur) out.push(cur)
  return out
}

/**
 * The values of in.(a,"b,c",d). supabase-js puts double quotes around a value that holds a comma or a bracket (and
 * around no other), and escapes nothing, so exactly those quotes are taken off again.
 */
function inList(list: string): string[] {
  const out: string[] = []
  let at = 0
  while (at < list.length) {
    const quoted = /^"([^]*?)"(?=,|$)/.exec(list.slice(at))
    const whole = quoted && /[,()]/.test(quoted[1]) ? quoted : null
    const comma = list.indexOf(",", at)
    const value = whole ? whole[1] : list.slice(at, comma < 0 ? list.length : comma)
    out.push(value)
    at += (whole ? whole[0].length : value.length) + 1
  }
  return out
}

function buildSelect(sel: string | null, base: string) {
  const cols: string[] = []
  const inner: string[] = []
  const embedded: string[] = []
  for (const item of splitTop(sel || "*")) {
    const m = /^(?:(\w+):)?(\w+)(!inner)?\((.*)\)$/.exec(item.trim())
    if (m) {
      const [, alias, table, isInner, inside] = m
      if (!TABLES.has(table)) throw new HttpError(400, "unknown table")
      const fk = `${alias || table}_id`
      const list = inside.split(",").map((c) => c.trim())
      const obj = list.map((c) => `'${c}', e0.${q(c)}`).join(", ")
      cols.push(`(select json_object(${obj}) from ${q(table)} e0 where e0.id = ${base}.${q(fk)}) as ${q(alias || table)}`)
      embedded.push(alias || table)
      if (isInner) inner.push(`exists(select 1 from ${q(table)} e0 where e0.id = ${base}.${q(fk)})`)
    } else cols.push(item.trim() === "*" ? "*" : q(item.trim()))
  }
  return { cols: cols.join(", "), inner, embedded }
}

function filterValue(col: string, v: string): unknown {
  if (BOOL_COLS.has(col)) return v === "true" ? 1 : v === "false" ? 0 : v
  return v
}

function cond(col: string, spec: string, params: unknown[]): string {
  const dot = spec.indexOf(".")
  const op = spec.slice(0, dot)
  const val = spec.slice(dot + 1)
  const c = q(col)
  const p = (v: unknown) => {
    params.push(v)
    return "?"
  }
  switch (op) {
    case "eq": return `${c} = ${p(filterValue(col, val))}`
    case "neq": return `${c} <> ${p(filterValue(col, val))}`
    case "lt": return `${c} < ${p(val)}`
    case "lte": return `${c} <= ${p(val)}`
    case "gt": return `${c} > ${p(val)}`
    case "gte": return `${c} >= ${p(val)}`
    case "ilike":
    case "like": return `${c} LIKE ${p(val.replace(/\*/g, "%"))} ESCAPE '\\'`
    case "is": return `${c} IS ${val === "null" ? "NULL" : val === "true" ? "1" : "0"}`
    case "in": {
      const items = inList(val.slice(1, -1))
      if (!items.length) return "0"
      return `${c} IN (${items.map((i) => p(filterValue(col, i))).join(", ")})`
    }
    default: throw new HttpError(400, `unsupported operator ${op}`)
  }
}

function where(url: URL, params: unknown[]): string[] {
  const parts: string[] = []
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "columns", "on_conflict"].includes(k)) continue
    if (k === "or") {
      parts.push("(" + splitTop(v.slice(1, -1)).map((e) => { const i = e.indexOf("."); return cond(e.slice(0, i), e.slice(i + 1), params) }).join(" OR ") + ")")
      continue
    }
    parts.push(cond(k, v, params))
  }
  return parts
}

function toDb(v: unknown): unknown {
  if (v === undefined || v === null) return null
  if (typeof v === "boolean") return v ? 1 : 0
  if (Array.isArray(v) || (typeof v === "object" && !(v instanceof Uint8Array))) return JSON.stringify(v)
  return v
}

function fromDb(row: Record<string, any>, embedded: string[]): Record<string, any> {
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(row)) {
    if (embedded.includes(k)) {
      const o = typeof v === "string" ? JSON.parse(v) : v
      if (o) for (const b of BOOL_COLS) if (b in o) o[b] = !!o[b]
      out[k] = o
    } else if (BOOL_COLS.has(k)) out[k] = !!v
    else if (ARRAY_COLS.has(k)) out[k] = v == null ? null : JSON.parse(v)
    else out[k] = v
  }
  return out
}

function pick(rows: Record<string, any>[], cols: string) {
  if (cols === "*") return rows
  const keep = cols.split(",").map((c) => c.trim().replace(/"/g, ""))
  return rows.map((r) => Object.fromEntries(keep.map((k) => [k, r[k]])))
}

function respond(status: number, body: unknown, headers: Record<string, string> = {}, head = false) {
  return new Response(head ? null : body === null || body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  })
}

function handleRequest(db: Sqlite, urlStr: string, method: string, headers: Headers, rawBody: string | null): Response {
  const url = new URL(urlStr)
  const m = /^\/rest\/v1\/(\w+)$/.exec(url.pathname)
  if (!m || !TABLES.has(m[1])) throw new HttpError(404, "not found")
  const table = m[1]
  const T = q(table)
  const body = rawBody ? JSON.parse(rawBody) : null
  const prefer = headers.get("prefer") || ""
  const wantObject = (headers.get("accept") || "").includes("vnd.pgrst.object")
  const returning = prefer.includes("return=representation")
  const params: unknown[] = []
  const sel = buildSelect(url.searchParams.get("select"), T)
  const w = [...where(url, params), ...sel.inner]
  const W = w.length ? " WHERE " + w.join(" AND ") : ""
  let rows: Record<string, any>[]
  let total: number | undefined

  if (method === "GET" || method === "HEAD") {
    let order = ""
    const o = url.searchParams.get("order")
    if (o) order = " ORDER BY " + o.split(",").map((x) => { const [c, d] = x.split("."); return `${q(c)} ${d === "desc" ? "DESC" : "ASC"}` }).join(", ")
    const lim = url.searchParams.get("limit")
    const off = url.searchParams.get("offset")
    if (prefer.includes("count=exact")) {
      const countParams = [...params]
      total = Number((db.prepare(`SELECT count(*) AS c FROM ${T}${W}`).all(...countParams)[0] as any).c)
    }
    if (method === "HEAD") return respond(200, null, { "Content-Range": `*/${total ?? "*"}` }, true)
    const limitSql = lim ? ` LIMIT ${Number(lim)}` : off ? " LIMIT -1" : ""
    rows = db.prepare(`SELECT ${sel.cols} FROM ${T}${W}${order}${limitSql}${off ? ` OFFSET ${Number(off)}` : ""}`).all(...params).map((r) => fromDb(r, sel.embedded))
  } else if (method === "POST") {
    const list = Array.isArray(body) ? body : [body]
    const keys = Object.keys(list[0])
    const vals: unknown[] = []
    const tuples = list.map((r) => "(" + keys.map((k) => { vals.push(toDb(r[k])); return "?" }).join(", ") + ")")
    rows = db.prepare(`INSERT INTO ${T} (${keys.map(q).join(", ")}) VALUES ${tuples.join(", ")} RETURNING *`).all(...vals).map((r) => fromDb(r, []))
    if (!returning) return respond(201, null)
    rows = pick(rows, sel.cols)
  } else if (method === "PATCH") {
    const ks = Object.keys(body)
    const vals: unknown[] = ks.map((k) => toDb(body[k]))
    const set = ks.map((k) => `${q(k)} = ?`).join(", ")
    rows = db.prepare(`UPDATE ${T} SET ${set}${W} RETURNING *`).all(...vals, ...params).map((r) => fromDb(r, []))
    if (!returning) return respond(204, null)
    rows = pick(rows, sel.cols)
  } else if (method === "DELETE") {
    rows = db.prepare(`DELETE FROM ${T}${W} RETURNING *`).all(...params).map((r) => fromDb(r, []))
    if (!returning) return respond(204, null)
    rows = pick(rows, sel.cols)
  } else throw new HttpError(405, "method not allowed")

  if (method === "GET" && sel.cols !== "*" && !sel.embedded.length) rows = pick(rows, sel.cols)
  const hdr: Record<string, string> = total !== undefined ? { "Content-Range": `${rows.length ? `0-${rows.length - 1}` : "*"}/${total}` } : {}
  if (wantObject) {
    if (rows.length !== 1) throw new HttpError(406, "JSON object requested, multiple (or no) rows returned", "PGRST116", `The result contains ${rows.length} rows`)
    return respond(method === "POST" ? 201 : 200, rows[0], hdr)
  }
  return respond(method === "POST" ? 201 : 200, rows, hdr)
}

function errorResponse(e: any): Response {
  if (e instanceof HttpError) return respond(e.status, { code: e.code || "PGRST000", message: e.message, details: e.details ?? null, hint: null })
  const msg = String(e?.message || e)
  if (/UNIQUE constraint failed|PRIMARY KEY/i.test(msg)) return respond(409, { code: "23505", message: msg, details: null, hint: null })
  if (/FOREIGN KEY constraint failed/i.test(msg)) return respond(409, { code: "23503", message: msg, details: null, hint: null })
  if (/CHECK constraint failed|NOT NULL constraint failed/i.test(msg)) return respond(400, { code: "23514", message: msg, details: null, hint: null })
  return respond(500, { code: "XX000", message: msg, details: null, hint: null })
}

async function localFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    const req = input instanceof Request ? input : null
    const urlStr = req ? req.url : String(input)
    const method = (init?.method || req?.method || "GET").toUpperCase()
    const headers = new Headers(init?.headers || req?.headers)
    let raw: string | null = null
    if (init?.body != null) raw = typeof init.body === "string" ? init.body : String(init.body)
    else if (req && method !== "GET" && method !== "HEAD") raw = await req.text()
    return handleRequest(openDb(), urlStr, method, headers, raw || null)
  } catch (e) {
    return errorResponse(e)
  }
}

/** Opens (and creates) the database file now, so problems surface as a clear error instead of on the first query. */
export function assertLocalDb() {
  openDb()
}

export function localAdminClient(): SupabaseClient {
  g.__capLocalClient ??= createClient("http://local.invalid", "local-storage", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: localFetch as typeof fetch },
  })
  return g.__capLocalClient
}
