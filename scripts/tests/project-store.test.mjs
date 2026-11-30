// Tests for the PC-folder project store (apps/web/lib/server/project-store.ts).
// Run: node --experimental-strip-types --test scripts/tests/project-store.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as store from '../../apps/web/lib/server/project-store.ts';

const fresh = () => mkdtempSync(path.join(tmpdir(), 'capstore-'));
const meta = (id, name = 'My Wall') => ({ id, name, createdAt: '2026-11-30T00:00:00.000Z', width: 390, height: 844 });

test('project round trip with OPFS-compatible layout', async () => {
  const root = fresh();
  assert.deepEqual(await store.checkStore(root), { ok: true });
  await store.putProject(root, '1796014343021', meta('1796014343021'));
  await store.putFile(root, '1796014343021', 'My Wall.ca/Floating.ca/main.caml', Buffer.from('<caml/>'));
  await store.putFile(root, '1796014343021', 'My Wall.ca/Floating.ca/assets/a b.png', Buffer.from([1, 2, 3]));
  await store.putFile(root, '1796014343021', '__source__/library.json', Buffer.from('{"path":"x"}'));
  // stored without the "<name>.ca/" prefix, like OPFS
  assert.ok(existsSync(path.join(root, '1796014343021', 'Floating.ca', 'main.caml')));
  assert.ok(existsSync(path.join(root, '1796014343021', 'Floating.ca', 'assets', 'a b.png')));
  assert.deepEqual(await store.listProjects(root), [meta('1796014343021')]);
  const all = await store.listFiles(root, '1796014343021');
  const byPath = Object.fromEntries(all.map((f) => [f.path, f]));
  assert.equal(byPath['My Wall.ca/Floating.ca/main.caml'].type, 'text');
  assert.equal(byPath['My Wall.ca/Floating.ca/assets/a b.png'].type, 'blob');
  assert.deepEqual([...byPath['My Wall.ca/Floating.ca/assets/a b.png'].data], [1, 2, 3]);
  const floatOnly = await store.listFiles(root, '1796014343021', 'My Wall.ca/Floating.ca/');
  assert.equal(floatOnly.length, 2);
  const f = await store.getFile(root, '1796014343021', 'My Wall.ca/Floating.ca/main.caml');
  assert.equal(readFileSync(f.full, 'utf8'), '<caml/>');
  assert.equal(await store.getFile(root, '1796014343021', 'My Wall.ca/missing.png'), null);
  await store.deleteFile(root, '1796014343021', 'My Wall.ca/Floating.ca/assets/a b.png');
  assert.ok(!existsSync(path.join(root, '1796014343021', 'Floating.ca', 'assets', 'a b.png')));
});

test('rename keeps files reachable (paths do not depend on the name)', async () => {
  const root = fresh();
  await store.putProject(root, 'p1', meta('p1', 'Old'));
  await store.putFile(root, 'p1', 'Old.ca/Floating.ca/main.caml', Buffer.from('x'));
  await store.putProject(root, 'p1', meta('p1', 'New'));
  const files = await store.listFiles(root, 'p1');
  assert.ok(files.some((f) => f.path === 'New.ca/Floating.ca/main.caml'));
});

test('delete moves the project to .trash instead of removing it', async () => {
  const root = fresh();
  await store.putProject(root, 'p2', meta('p2'));
  await store.putFile(root, 'p2', 'My Wall.ca/x.txt', Buffer.from('keep'));
  await store.deleteProject(root, 'p2');
  assert.ok(!existsSync(path.join(root, 'p2')));
  const trashed = readdirSync(path.join(root, '.trash'));
  assert.equal(trashed.length, 1);
  assert.equal(readFileSync(path.join(root, '.trash', trashed[0], 'x.txt'), 'utf8'), 'keep');
  assert.deepEqual(await store.listProjects(root), []);
});

test('rejects ids and paths that could leave the folder or confuse Windows', async () => {
  const root = fresh();
  await store.putProject(root, 'p3', meta('p3'));
  for (const id of ['..', '.trash', 'a/b', 'a\\b', '', 'x'.repeat(200)]) {
    await assert.rejects(store.putProject(root, id, meta(id)), (e) => e instanceof store.StoreError);
  }
  for (const p of ['../evil.txt', 'My Wall.ca/../../evil.txt', '/etc/passwd', 'C:/x', 'a\\b', 'dir./x', 'x ', 'CON', 'nul.txt', 'a\u0000b', 'q?.png']) {
    await assert.rejects(store.putFile(root, 'p3', p, Buffer.from('x')), (e) => e instanceof store.StoreError, p);
  }
  await assert.rejects(store.putFile(root, 'p3', 'meta.json', Buffer.from('{}')), /meta.json/);
  await assert.rejects(store.putProject(root, 'p3', { ...meta('other') }), /metadata/);
  assert.ok(!existsSync(path.join(path.dirname(root), 'evil.txt')));
});

test('symlink inside the folder pointing outside is refused', async (t) => {
  const root = fresh();
  const outside = fresh();
  await store.putProject(root, 'p4', meta('p4'));
  try { symlinkSync(outside, path.join(root, 'p4', 'link'), 'dir'); } catch { t.skip('symlinks not permitted here'); return; }
  await assert.rejects(store.putFile(root, 'p4', 'link/x.txt', Buffer.from('x')), /escapes/);
  assert.equal(readdirSync(outside).length, 0);
});

test('atomic write leaves no temp files and interrupted temp files are ignored', async () => {
  const root = fresh();
  await store.putProject(root, 'p5', meta('p5'));
  await store.putFile(root, 'p5', 'My Wall.ca/a.txt', Buffer.from('v1'));
  await store.putFile(root, 'p5', 'My Wall.ca/a.txt', Buffer.from('v2'));
  assert.deepEqual(readdirSync(path.join(root, 'p5')).sort(), ['a.txt', 'meta.json']);
  writeFileSync(path.join(root, 'p5', 'b.txt.tmp-123-abcd'), 'partial');
  const files = await store.listFiles(root, 'p5');
  assert.deepEqual(files.map((f) => f.path).sort(), ['My Wall.ca/a.txt', 'My Wall.ca/meta.json']);
  assert.equal(files.find((f) => f.path === 'My Wall.ca/a.txt').data.toString(), 'v2');
});

test('folders without a valid meta.json are not listed as projects', async () => {
  const root = fresh();
  mkdirSync(path.join(root, 'half-copied'));
  writeFileSync(path.join(root, 'half-copied', 'x.txt'), 'x');
  mkdirSync(path.join(root, 'bad-meta'));
  writeFileSync(path.join(root, 'bad-meta', 'meta.json'), '{not json');
  assert.deepEqual(await store.listProjects(root), []);
});

test('pack/unpack round trip and malformed bundles are rejected', () => {
  const files = [
    { path: 'a.ca/x.caml', type: 'text', data: Buffer.from('<x/>') },
    { path: 'a.ca/assets/y.png', type: 'blob', data: Buffer.from([0, 255, 7]) },
    { path: 'a.ca/empty', type: 'blob', data: Buffer.alloc(0) },
  ];
  const back = store.unpackFiles(store.packFiles(files));
  assert.deepEqual(back.map((f) => [f.path, [...f.data]]), files.map((f) => [f.path, [...f.data]]));
  const good = store.packFiles(files);
  assert.throws(() => store.unpackFiles(Buffer.alloc(2)), /Bad bundle/);
  assert.throws(() => store.unpackFiles(good.subarray(0, good.length - 1)), /Bad bundle entry|mismatch/);
  assert.throws(() => store.unpackFiles(Buffer.concat([good, Buffer.from([1])])), /mismatch/);
  const lie = Buffer.from(good); lie.writeUInt32LE(0xffffff, 0);
  assert.throws(() => store.unpackFiles(lie), /header/);
});

test('unwritable folder is reported, not thrown', async () => {
  const root = fresh();
  const fileInTheWay = path.join(root, 'file');
  writeFileSync(fileInTheWay, 'x');
  const r = await store.checkStore(path.join(fileInTheWay, 'sub'));
  assert.equal(r.ok, false);
  assert.match(r.error, /E(NOTDIR|EXIST|NOENT)/);
});
