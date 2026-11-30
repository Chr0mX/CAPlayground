// Browser side of the PC-folder project store (app/api/store/*). Same functions and results as the
// OPFS backend in storage.ts, but every byte lives in the folder set in projects.txt on the PC.
import type { IDBProject, IDBFileRecord } from './idb';

export type DiskStatus = { enabled: boolean; root?: string; error?: string };

const TEXT_RE = /\.(caml|xml|plist|json|txt|md|svg)$/i;
const BATCH_BYTES = 24 * 1024 * 1024;

export async function probeDiskStore(timeoutMs = 4000): Promise<DiskStatus> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return { enabled: false };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch('/api/store', { cache: 'no-store', signal: ctrl.signal });
    if (!r.ok) return { enabled: false };
    const j = await r.json();
    return { enabled: !!j?.enabled, root: typeof j?.root === 'string' ? j.root : undefined, error: typeof j?.error === 'string' ? j.error : undefined };
  } catch {
    return { enabled: false };
  } finally {
    clearTimeout(t);
  }
}

function q(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

async function ok(r: Response, what: string): Promise<Response> {
  if (r.ok) return r;
  let msg = `${r.status}`;
  try { const j = await r.json(); if (j?.error) msg += ` ${j.error}`; } catch {}
  throw new Error(`Saving to the PC folder failed (${what}): ${msg}`);
}

async function toBytes(data: Blob | ArrayBuffer | Uint8Array | string): Promise<Uint8Array> {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(await data.arrayBuffer());
}

function bodyOf(b: Uint8Array): ArrayBuffer {
  return b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? (b.buffer as ArrayBuffer) : (b.slice().buffer as ArrayBuffer);
}

export async function listProjects(): Promise<IDBProject[]> {
  const r = await ok(await fetch('/api/store/projects', { cache: 'no-store' }), 'list projects');
  return r.json();
}

export async function getProject(id: string): Promise<IDBProject | undefined> {
  const r = await fetch(`/api/store/project?${q({ id })}`, { cache: 'no-store' });
  if (r.status === 404) return undefined;
  return (await ok(r, 'read project')).json();
}

export async function putProject(p: IDBProject): Promise<void> {
  await ok(await fetch(`/api/store/project?${q({ id: p.id })}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p),
  }), 'save project');
}

export async function deleteProject(id: string): Promise<void> {
  await ok(await fetch(`/api/store/project?${q({ id })}`, { method: 'DELETE' }), 'delete project');
}

export async function putFile(projectId: string, path: string, data: Blob | ArrayBuffer | string): Promise<void> {
  const bytes = await toBytes(data);
  await ok(await fetch(`/api/store/file?${q({ id: projectId, path })}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bodyOf(bytes),
  }), path);
}

function pack(files: Array<{ path: string; bytes: Uint8Array }>): Uint8Array {
  const header = new TextEncoder().encode(JSON.stringify(files.map((f) => ({ path: f.path, size: f.bytes.byteLength }))));
  const total = 4 + header.byteLength + files.reduce((n, f) => n + f.bytes.byteLength, 0);
  const out = new Uint8Array(total);
  new DataView(out.buffer).setUint32(0, header.byteLength, true);
  out.set(header, 4);
  let off = 4 + header.byteLength;
  for (const f of files) { out.set(f.bytes, off); off += f.bytes.byteLength; }
  return out;
}

export async function putFilesBatch(projectId: string, files: Array<{ path: string; data: Blob | ArrayBuffer }>): Promise<void> {
  let batch: Array<{ path: string; bytes: Uint8Array }> = [];
  let size = 0;
  const flush = async () => {
    if (!batch.length) return;
    await ok(await fetch(`/api/store/files?${q({ id: projectId })}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bodyOf(pack(batch)),
    }), `${batch.length} file(s)`);
    batch = []; size = 0;
  };
  for (const f of files) {
    const bytes = await toBytes(f.data);
    if (size > 0 && size + bytes.byteLength > BATCH_BYTES) await flush();
    batch.push({ path: f.path, bytes });
    size += bytes.byteLength;
  }
  await flush();
}

export async function getFile(projectId: string, path: string): Promise<IDBFileRecord | undefined> {
  const r = await fetch(`/api/store/file?${q({ id: projectId, path })}`, { cache: 'no-store' });
  if (r.status === 404) return undefined;
  await ok(r, path);
  const buf = await r.arrayBuffer();
  const isText = (r.headers.get('X-Store-Type') || (TEXT_RE.test(path) ? 'text' : 'blob')) === 'text';
  return isText
    ? { id: `${projectId}:${path}`, projectId, path, type: 'text', data: new TextDecoder().decode(buf) }
    : { id: `${projectId}:${path}`, projectId, path, type: 'blob', data: buf };
}

export async function listFiles(projectId: string, prefix?: string): Promise<IDBFileRecord[]> {
  const params: Record<string, string> = { id: projectId };
  if (prefix) params.prefix = prefix;
  const r = await ok(await fetch(`/api/store/files?${q(params)}`, { cache: 'no-store' }), 'list files');
  const buf = await r.arrayBuffer();
  const view = new DataView(buf);
  const hlen = view.getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hlen))) as Array<{ path: string; type: 'text' | 'blob'; size: number }>;
  let off = 4 + hlen;
  const out: IDBFileRecord[] = [];
  for (const h of header) {
    const slice = buf.slice(off, off + h.size);
    off += h.size;
    out.push(h.type === 'text'
      ? { id: `${projectId}:${h.path}`, projectId, path: h.path, type: 'text', data: new TextDecoder().decode(slice) }
      : { id: `${projectId}:${h.path}`, projectId, path: h.path, type: 'blob', data: slice });
  }
  return out;
}

export async function deleteFile(projectId: string, path: string): Promise<void> {
  await ok(await fetch(`/api/store/file?${q({ id: projectId, path })}`, { method: 'DELETE' }), `delete ${path}`);
}
