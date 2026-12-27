'use strict';
// Run CAPlayground from a git checkout (e.g. after Pull in GitHub Desktop) without GitHub Actions.
// Installs dependencies only when package-lock.json changed, rebuilds only when the commit changed,
// then serves via server.mjs over HTTPS on 0.0.0.0:3443 with a certificate made on first start (see
// apps/web/server-tls.mjs); port 3000 only redirects there. No browser is opened. Closing the window stops everything.
// Auth settings (Supabase keys, TRUST_PROXY, ...) come from apps/web/.env.local; see apps/web/AUTH.md.
const { spawn, spawnSync, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const repo = path.resolve(__dirname, '..', '..');

// Settings: caplayground.env (committed, safe defaults) and caplayground.local.env (private, git-ignored: secrets and
// per-PC overrides, wins over the first). Real environment variables win over both. Loaded before anything reads PORT.
const cfgFile = path.join(repo, 'caplayground.env');
const cfg = require('./../load-config.cjs').loadConfig();

// Node version: Next needs 18.18+; local accounts (the default) use node:sqlite, which needs 22.13+.
{
  const [maj, min] = process.versions.node.split('.').map(Number);
  const supabase = process.env.AUTH_STORAGE === 'supabase' || (process.env.AUTH_STORAGE !== 'local' && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (maj < 18 || (maj === 18 && min < 18) || (!supabase && (maj < 22 || (maj === 22 && min < 13)))) {
    console.error(`Node.js ${process.versions.node} is too old. Install the current LTS (22.13 or newer) from https://nodejs.org and run this again.`);
    process.exit(1);
  }
}
const web = path.join(repo, 'apps', 'web');
const PORT = Number(process.env.PORT || 3000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 3443; // the same fallback as server.mjs
const isWin = process.platform === 'win32';

function sh(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: web, stdio: 'inherit', shell: isWin });
  return r.status === 0;
}

function gitCommit() {
  try {
    const gitDir = path.join(repo, '.git');
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref: ')) return head;
    const ref = head.slice(5);
    const loose = path.join(gitDir, ref);
    if (fs.existsSync(loose)) return fs.readFileSync(loose, 'utf8').trim();
    const packed = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8');
    const line = packed.split(/\r?\n/).find((l) => l.endsWith(' ' + ref));
    return line ? line.split(' ')[0] : 'unknown';
  } catch { return 'unknown'; }
}

function readStamp(p) { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return ''; } }

// 1. Dependencies
const lockHash = crypto.createHash('sha1').update(fs.readFileSync(path.join(web, 'package-lock.json'))).digest('hex');
const lockStamp = path.join(web, 'node_modules', '.cap-lock-hash');
if (readStamp(lockStamp) !== lockHash) {
  console.log('Installing dependencies (package-lock.json changed)...');
  if (!sh('npm', ['ci', '--no-audit', '--no-fund'])) { console.error('npm ci failed.'); process.exit(1); }
  fs.writeFileSync(lockStamp, lockHash);
}

// 2. Build when the commit changed (uncommitted edits: delete apps\web\.next to force a rebuild)
// NEXT_PUBLIC_* values are compiled into the browser bundle, so changing them in caplayground.env needs a rebuild.
const pubHash = crypto.createHash('sha1').update(Object.keys(process.env).filter((k) => k.startsWith('NEXT_PUBLIC_')).sort().map((k) => k + '=' + process.env[k]).join('\n')).digest('hex').slice(0, 8);
const commit = gitCommit() + ':' + pubHash;
const buildStamp = path.join(web, '.next', '.cap-build-commit');
if (readStamp(buildStamp) !== commit || !fs.existsSync(path.join(web, '.next', 'BUILD_ID'))) {
  console.log(`Building ${commit.slice(0, 7)}... (first run after a pull takes a minute or two)`);
  let ok = sh('npm', ['run', 'build']);
  if (!ok) { console.log('Build failed, retrying once (Google Fonts download can be flaky)...'); ok = sh('npm', ['run', 'build']); }
  if (!ok) { console.error('Build failed. See the errors above.'); process.exit(1); }
  fs.writeFileSync(buildStamp, commit);
}

const env = { ...process.env, PORT: String(PORT), HOST: process.env.HOST || '0.0.0.0' };
// On Windows this starts a server for the person at this PC, who then need not sign in (apps/web/lib/auth/config.ts).
// Linux and macOS installs are often servers behind a proxy, so nothing is assumed there.
if (isWin) env.CAP_DESKTOP ||= 'true';
// Data root for server-side storage, one tidy folder:
//   <root>\projects\<project id>   projects, shared by every account
//   <root>\imports                   .tendies library (read-only; drop files here)
//   <root>\user imports              .tendies / .ca / .zip files imported through the editor
// Root = CAPLAYGROUND_DIR, else the first line of caplayground.txt (repo root, not committed, created on first run
// with <repo>\projects-data; delete the file to reset it to that default;
// the word "browser" there keeps projects in browser storage instead).
const rootFile = path.join(repo, 'caplayground.txt'); // older way of setting the folder; still honoured
if (!env.CAPLAYGROUND_DIR && !env.PROJECTS_DIR) {
  const rootLine = readStamp(rootFile).split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  env.CAPLAYGROUND_DIR = rootLine ? rootLine.replace(/^"(.*)"$/, '$1') : path.join(repo, 'projects-data');
}
const browserOnly = String(env.CAPLAYGROUND_DIR || '').toLowerCase() === 'browser';
if (browserOnly) delete env.CAPLAYGROUND_DIR;
// Older locations whose projects are moved into <root>\projects once: projects.txt (older launcher) and ./projects-data.
const legacy = [];
try {
  const pl = readStamp(path.join(repo, 'projects.txt')).split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  if (pl && pl.toLowerCase() !== 'browser') legacy.push(pl.replace(/^"(.*)"$/, '$1'));
} catch {}
legacy.push(path.join(repo, 'projects-data'));
// The earlier default root, in case a previous run already moved projects there.
if (isWin) legacy.push('D:\\caplayground\\projects');
if (legacy.length) env.CAP_LEGACY_PROJECTS_DIRS = legacy.join(path.delimiter);
const dataRoot = env.CAPLAYGROUND_DIR || (env.PROJECTS_DIR ? path.dirname(env.PROJECTS_DIR) : '');
// Accounts (local database) always need a folder, even when projects stay in the browser.
if (!env.AUTH_DB_PATH) env.AUTH_DB_PATH = path.join(dataRoot || path.join(repo, 'projects-data'), 'auth.sqlite');
if (dataRoot) {
  for (const d of ['projects', 'imports', 'user imports']) { try { fs.mkdirSync(path.join(dataRoot, d), { recursive: true }); } catch {} }
}

// 4. Free the port if an earlier run of this checkout is still holding it; never touch other programs.
if (isWin) {
  try {
    const ps = `Get-NetTCPConnection -State Listen -LocalPort ${PORT},${HTTPS_PORT} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ` +
      `ForEach-Object { $c = (Get-CimInstance Win32_Process -Filter "ProcessId=$_" -ErrorAction SilentlyContinue).CommandLine; "$_|$c" }`;
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true });
    for (const l of out.split(/\r?\n/).filter(Boolean)) {
      const i = l.indexOf('|'); const pid = Number(l.slice(0, i)); const cmd = l.slice(i + 1).toLowerCase();
      if (!pid || pid === process.pid) continue;
      if (cmd.includes(web.toLowerCase())) {
        console.log(`Stopping an earlier CAPlayground server from this folder (PID ${pid}).`);
        try { execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
      } else {
        console.error(`Port ${PORT} or ${HTTPS_PORT} is used by another program (PID ${pid}). Close it or set PORT / HTTPS_PORT before starting.`);
        process.exit(1);
      }
    }
  } catch {}
}

// 5. Serve with server.mjs (not `next start`): it records the real socket peer that the localhost
//    auth bypass and client-IP logging depend on. The absolute path lets step 4 recognise this server.
const child = spawn(process.execPath, [path.join(web, 'server.mjs')], { cwd: web, env, stdio: 'inherit' });

const lan = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
console.log(`\nCAPlayground on this PC:  https://127.0.0.1:${HTTPS_PORT}`);
for (const ip of lan) console.log(`On your network:          https://${ip}:${HTTPS_PORT}`);
console.log(`Settings:                 ${cfgFile}  (private overrides: caplayground.local.env)`);
console.log(`Accounts:                 ${(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY && env.AUTH_STORAGE !== 'local') ? 'Supabase' : 'local database (' + env.AUTH_DB_PATH + ')'}`);
console.log(`Data folder:              ${dataRoot ? dataRoot + '  (projects, imports, user imports)' : 'off (projects stay in each browser)'}`);
console.log('First run on a new database: use "Get Started" to create the admin. Close this window or press Ctrl+C to stop.\n');

let stopping = false;
function stop() {
  if (stopping) return; stopping = true;
  console.log('\nStopping CAPlayground...');
  if (isWin && child.pid) { try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} }
  else child.kill('SIGTERM');
  setTimeout(() => process.exit(0), 300);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, stop);
child.on('exit', (code) => { if (!stopping) process.exit(code ?? 0); });
