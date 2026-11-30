// End-to-end check of the browser client (apps/web/lib/disk-store.ts) against the server store
// (apps/web/lib/server/project-store.ts) over real HTTP. A tiny node:http server mirrors the routes in
// apps/web/app/api/store/* (same functions, same status codes), so the client's request formats and
// the binary bundle format are exercised in both directions without building Next.
// Run: node --experimental-strip-types --test scripts/tests/disk-store-client.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as store from '../../apps/web/lib/server/project-store.ts';

const root = mkdtempSync(path.join(tmpdir(), 'capclient-'));

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}
function json(res, status, obj) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = (n) => { const v = url.searchParams.get(n); if (v === null) throw new store.StoreError(400, `Missing ${n}`); return v; };
  try {
    if (url.pathname === '/api/store') return json(res, 200, { enabled: true, root });
    if (url.pathname === '/api/store/projects') return json(res, 200, await store.listProjects(root));
    if (url.pathname === '/api/store/project') {
      if (req.method === 'GET') { const m = await store.getProject(root, p('id')); return m ? json(res, 200, m) : json(res, 404, { error: 'Not found' }); }
      if (req.method === 'PUT') { await store.putProject(root, p('id'), JSON.parse((await body(req)).toString())); return json(res, 200, { ok: true }); }
      if (req.method === 'DELETE') { await store.deleteProject(root, p('id')); return json(res, 200, { ok: true }); }
    }
    if (url.pathname === '/api/store/file') {
      if (req.method === 'GET') {
        const f = await store.getFile(root, p('id'), p('path'));
        if (!f) return json(res, 404, { error: 'Not found' });
        res.writeHead(200, { 'X-Store-Type': f.type }); return res.end((await import('node:fs')).readFileSync(f.full));
      }
      if (req.method === 'PUT') { await store.putFile(root, p('id'), p('path'), await body(req)); return json(res, 200, { ok: true }); }
      if (req.method === 'DELETE') { await store.deleteFile(root, p('id'), p('path')); return json(res, 200, { ok: true }); }
    }
    if (url.pathname === '/api/store/files') {
      if (req.method === 'GET') { res.writeHead(200); return res.end(store.packFiles(await store.listFiles(root, p('id'), url.searchParams.get('prefix') || undefined))); }
      if (req.method === 'POST') { const id = p('id'); for (const f of store.unpackFiles(await body(req))) await store.putFile(root, id, f.path, f.data); return json(res, 200, { ok: true }); }
    }
    json(res, 404, { error: 'no route' });
  } catch (e) {
    json(res, e instanceof store.StoreError ? e.status : 500, { error: String(e.message) });
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const realFetch = globalThis.fetch;
globalThis.fetch = (u, init) => realFetch(typeof u === 'string' && u.startsWith('/') ? base + u : u, init);
globalThis.window = globalThis; // the client only probes in a browser
after(() => { server.close(); globalThis.fetch = realFetch; delete globalThis.window; });

const disk = await import('../../apps/web/lib/disk-store.ts');

test('probe reports the folder', async () => {
  assert.deepEqual(await disk.probeDiskStore(), { enabled: true, root, error: undefined });
});

test('create, write text and blobs, batch, read back, list, delete', async () => {
  const p = { id: '1796020000000', name: 'Rikka & Co', createdAt: '2026-11-30T01:00:00.000Z', width: 390, height: 844 };
  await disk.putProject(p);
  assert.deepEqual(await disk.getProject(p.id), p);
  assert.equal(await disk.getProject('nope'), undefined);

  const folder = `${p.name}.ca`;
  await disk.putFile(p.id, `${folder}/Floating.ca/main.caml`, '<caml>é</caml>');
  const png = new Uint8Array(3 * 1024 * 1024).map((_, i) => i % 251);
  const frames = Array.from({ length: 40 }, (_, i) => ({ path: `${folder}/Background.ca/assets/frame_${String(i).padStart(3, '0')}.jpg`, data: new Blob([png.subarray(0, 700_000 + i)]) }));
  await disk.putFilesBatch(p.id, [{ path: `${folder}/Floating.ca/assets/big.png`, data: png.buffer }, ...frames]); // > 24 MB: several POSTs

  const t = await disk.getFile(p.id, `${folder}/Floating.ca/main.caml`);
  assert.equal(t.type, 'text');
  assert.equal(t.data, '<caml>é</caml>');
  const b = await disk.getFile(p.id, `${folder}/Floating.ca/assets/big.png`);
  assert.equal(b.type, 'blob');
  assert.deepEqual(new Uint8Array(b.data), png);

  const all = await disk.listFiles(p.id);
  assert.equal(all.filter((f) => f.path.includes('/Background.ca/assets/frame_')).length, 40);
  assert.ok(all.every((f) => f.projectId === p.id && f.id === `${p.id}:${f.path}`));
  const f39 = all.find((f) => f.path.endsWith('frame_039.jpg'));
  assert.equal(f39.data.byteLength, 700_039);
  const floating = await disk.listFiles(p.id, `${folder}/Floating.ca/`);
  assert.deepEqual(floating.map((f) => f.path).sort(), [`${folder}/Floating.ca/assets/big.png`, `${folder}/Floating.ca/main.caml`]);

  assert.deepEqual((await disk.listProjects()).map((x) => x.id), [p.id]);
  await disk.deleteFile(p.id, `${folder}/Floating.ca/assets/big.png`);
  assert.equal(await disk.getFile(p.id, `${folder}/Floating.ca/assets/big.png`), undefined);
  await disk.deleteProject(p.id);
  assert.deepEqual(await disk.listProjects(), []);
  assert.equal(readdirSync(path.join(root, '.trash')).length, 1);
});

test('server errors surface as readable client errors', async () => {
  await disk.putProject({ id: 'p9', name: 'n', createdAt: '', width: 1, height: 1 });
  await assert.rejects(disk.putFile('p9', '../escape.txt', 'x'), /PC folder failed .*400 Invalid path segment/);
  assert.ok(!existsSync(path.join(root, 'escape.txt')));
});
