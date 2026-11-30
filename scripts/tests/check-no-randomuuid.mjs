// Fails if a built client bundle calls crypto.randomUUID() directly. Such calls throw
// "crypto.randomUUID is not a function" when the app is opened over plain HTTP on a LAN IP.
// UUIDs must go through randomId() in apps/web/lib/uuid.ts, whose guarded call compiles to a
// local alias (e.g. `c.randomUUID()`), not to `crypto.randomUUID(`.
// Usage: node scripts/tests/check-no-randomuuid.mjs <path to .next/static>
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) { console.error('usage: check-no-randomuuid.mjs <.next/static dir>'); process.exit(2); }

const files = [];
(function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p);
  }
})(root);

let bad = 0;
for (const f of files) {
  const t = readFileSync(f, 'utf8');
  let i = -1;
  while ((i = t.indexOf('crypto.randomUUID(', i + 1)) >= 0) {
    bad++;
    console.error(`${f}: ...${t.slice(Math.max(0, i - 80), i + 40)}...`);
  }
}
if (files.length === 0) { console.error(`no .js files under ${root}`); process.exit(2); }
console.log(`scanned ${files.length} files, direct crypto.randomUUID() calls: ${bad}`);
process.exit(bad ? 1 : 0);
