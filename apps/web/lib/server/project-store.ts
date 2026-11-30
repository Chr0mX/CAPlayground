// Projects saved as plain files in a folder on the PC running the server (PROJECTS_DIR, which the
// Windows launchers read from projects.txt). Every browser that opens this server - 127.0.0.1, the
// LAN IP, a phone - then sees the same projects, and nothing depends on browser storage.
//
// Layout matches the browser OPFS backend so projects can be copied either way unchanged:
//   <root>/<projectId>/meta.json
//   <root>/<projectId>/<file path without the leading "<project name>.ca/">
// Deleted projects are moved to <root>/.trash/ instead of being removed.
import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';

export type ProjectMeta = { id: string; name: string; createdAt: string; width: number; height: number; gyroEnabled?: boolean };
export type StoredFile = { path: string; type: 'text' | 'blob'; data: Buffer };

const TEXT_RE = /\.(caml|xml|plist|json|txt|md|svg)$/i;
const ID_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;
const WIN_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const TRASH = '.trash';

export class StoreError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function storeRoot(): string | null {
  const raw = (process.env.PROJECTS_DIR || '').trim().replace(/^"(.*)"$/, '$1');
  return raw ? path.resolve(raw) : null;
}

// Creates the folder if needed and proves it is writable.
export async function checkStore(root: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await fs.mkdir(root, { recursive: true });
    const probe = path.join(root, `.write-test-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    await fs.writeFile(probe, 'ok');
    await fs.rm(probe, { force: true });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: `${e?.code || 'error'}: ${e?.message || e}` };
  }
}

export function isTextPath(p: string): boolean {
  return TEXT_RE.test(p);
}

function checkId(id: string): string {
  if (!ID_RE.test(id) || id === TRASH) throw new StoreError(400, 'Invalid project id');
  return id;
}

// Splits a client path into safe segments. Rejects anything that could leave the project folder or
// that Windows would silently rewrite (trailing dots/spaces, reserved device names, drive letters).
function cleanSegments(rel: string): string[] {
  if (typeof rel !== 'string' || !rel || rel.length > 1024 || rel.startsWith('/') || rel.includes('\0') || rel.includes('\\')) {
    throw new StoreError(400, 'Invalid path');
  }
  const segs = rel.split('/').filter((s) => s.length > 0);
  if (segs.length === 0) throw new StoreError(400, 'Invalid path');
  for (const s of segs) {
    if (s === '.' || s === '..' || s.includes(':') || /[. ]$/.test(s) || WIN_RESERVED.test(s) || /[<>"|?*\x00-\x1f]/.test(s)) {
      throw new StoreError(400, `Invalid path segment: ${s}`);
    }
  }
  return segs;
}

async function insideRoot(root: string, full: string): Promise<void> {
  // Resolve symlinks/junctions on the deepest existing ancestor and require it to stay under root.
  const realRoot = await fs.realpath(root);
  let probe = full;
  for (;;) {
    try {
      const real = await fs.realpath(probe);
      const r = path.relative(realRoot, real);
      if (r.startsWith('..') || path.isAbsolute(r)) throw new StoreError(403, 'Path escapes the projects folder');
      return;
    } catch (e: any) {
      if (e instanceof StoreError) throw e;
      const parent = path.dirname(probe);
      if (parent === probe) throw new StoreError(403, 'Path escapes the projects folder');
      probe = parent;
    }
  }
}

function projectDir(root: string, id: string): string {
  return path.join(root, checkId(id));
}

async function readMeta(root: string, id: string): Promise<ProjectMeta | null> {
  try {
    const t = await fs.readFile(path.join(projectDir(root, id), 'meta.json'), 'utf8');
    return JSON.parse(t) as ProjectMeta;
  } catch {
    return null;
  }
}

// Same rule as the OPFS backend: "<name>.ca/x" is stored as "x".
async function storedRel(root: string, id: string, clientPath: string): Promise<string[]> {
  const meta = await readMeta(root, id);
  const nameFolder = `${meta?.name || id}.ca/`;
  const rel = clientPath.startsWith(nameFolder) ? clientPath.slice(nameFolder.length) : clientPath;
  return cleanSegments(rel);
}

async function atomicWrite(full: string, data: Buffer | string): Promise<void> {
  await fs.mkdir(path.dirname(full), { recursive: true });
  const tmp = `${full}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  await fs.writeFile(tmp, data);
  // Windows can briefly lock the target (indexers, antivirus); retry the replace a few times.
  for (let i = 0; ; i++) {
    try {
      await fs.rename(tmp, full);
      return;
    } catch (e: any) {
      if (i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(e?.code)) {
        await fs.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
      await new Promise((r) => setTimeout(r, 50 * (i + 1)));
    }
  }
}

export async function listProjects(root: string): Promise<ProjectMeta[]> {
  const out: ProjectMeta[] = [];
  let entries: import('fs').Dirent[] = [];
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (!e.isDirectory() || !ID_RE.test(e.name) || e.name === TRASH) continue;
    const m = await readMeta(root, e.name);
    if (m && m.id === e.name) out.push(m);
  }
  return out.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
}

export async function getProject(root: string, id: string): Promise<ProjectMeta | null> {
  checkId(id);
  return readMeta(root, id);
}

export async function putProject(root: string, id: string, meta: ProjectMeta): Promise<void> {
  checkId(id);
  if (!meta || typeof meta !== 'object' || meta.id !== id || typeof meta.name !== 'string') {
    throw new StoreError(400, 'Invalid project metadata');
  }
  const dir = projectDir(root, id);
  await insideRoot(root, dir);
  await atomicWrite(path.join(dir, 'meta.json'), JSON.stringify(meta));
}

export async function deleteProject(root: string, id: string): Promise<void> {
  const dir = projectDir(root, id);
  try { await fs.access(dir); } catch { return; }
  await insideRoot(root, dir);
  const trash = path.join(root, TRASH);
  await fs.mkdir(trash, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await fs.rename(dir, path.join(trash, `${id}-${stamp}`));
}

export async function getFile(root: string, id: string, clientPath: string): Promise<{ full: string; type: 'text' | 'blob'; size: number } | null> {
  const segs = await storedRel(root, id, clientPath);
  const full = path.join(projectDir(root, id), ...segs);
  await insideRoot(root, full);
  try {
    const st = await fs.stat(full);
    if (!st.isFile()) return null;
    return { full, type: isTextPath(segs.join('/')) ? 'text' : 'blob', size: st.size };
  } catch {
    return null;
  }
}

export async function putFile(root: string, id: string, clientPath: string, data: Buffer): Promise<void> {
  const segs = await storedRel(root, id, clientPath);
  if (segs[0] === 'meta.json' && segs.length === 1) throw new StoreError(400, 'Use the project endpoint for meta.json');
  const full = path.join(projectDir(root, id), ...segs);
  await insideRoot(root, full);
  await atomicWrite(full, data);
}

export async function deleteFile(root: string, id: string, clientPath: string): Promise<void> {
  const segs = await storedRel(root, id, clientPath);
  const full = path.join(projectDir(root, id), ...segs);
  await insideRoot(root, full);
  await fs.rm(full, { force: true });
}

// All files of a project with paths as the OPFS backend reports them ("<name>.ca/<stored path>").
export async function listFiles(root: string, id: string, prefix?: string): Promise<StoredFile[]> {
  const dir = projectDir(root, id);
  try { await fs.access(dir); } catch { return []; }
  await insideRoot(root, dir);
  const meta = await readMeta(root, id);
  const nameFolder = `${meta?.name || id}.ca`;
  const out: StoredFile[] = [];
  async function walk(d: string, rel: string) {
    const entries = await fs.readdir(d, { withFileTypes: true });
    for (const e of entries) {
      if (e.name.includes('.tmp-')) continue; // interrupted atomic write
      const full = path.join(d, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(full, r);
      else if (e.isFile()) {
        const clientPath = `${nameFolder}/${r}`;
        if (prefix && !clientPath.startsWith(prefix)) continue;
        out.push({ path: clientPath, type: isTextPath(r) ? 'text' : 'blob', data: await fs.readFile(full) });
      }
    }
  }
  await walk(dir, '');
  return out;
}

// Binary bundle used for batch transfers in both directions:
//   uint32 LE header length | UTF-8 JSON [{path, type, size}] | file bytes back to back
export function packFiles(files: StoredFile[]): Buffer {
  const header = Buffer.from(JSON.stringify(files.map((f) => ({ path: f.path, type: f.type, size: f.data.length }))), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(header.length, 0);
  return Buffer.concat([len, header, ...files.map((f) => f.data)]);
}

export function unpackFiles(buf: Buffer): Array<{ path: string; data: Buffer }> {
  if (buf.length < 4) throw new StoreError(400, 'Bad bundle');
  const hlen = buf.readUInt32LE(0);
  if (hlen > buf.length - 4) throw new StoreError(400, 'Bad bundle header');
  let entries: Array<{ path: string; size: number }>;
  try { entries = JSON.parse(buf.subarray(4, 4 + hlen).toString('utf8')); } catch { throw new StoreError(400, 'Bad bundle header'); }
  if (!Array.isArray(entries)) throw new StoreError(400, 'Bad bundle header');
  let off = 4 + hlen;
  const out: Array<{ path: string; data: Buffer }> = [];
  for (const e of entries) {
    if (!e || typeof e.path !== 'string' || !Number.isInteger(e.size) || e.size < 0 || off + e.size > buf.length) {
      throw new StoreError(400, 'Bad bundle entry');
    }
    out.push({ path: e.path, data: buf.subarray(off, off + e.size) });
    off += e.size;
  }
  if (off !== buf.length) throw new StoreError(400, 'Bundle size mismatch');
  return out;
}
