'use strict';
// Starts the Next standalone server for the Windows build and makes shutdown predictable:
// - closing the console window (SIGHUP), Ctrl+C (SIGINT), Ctrl+Break (SIGBREAK) or SIGTERM stops the
//   server and exits; project files in the projects folder are written atomically (temp file + rename),
//   so stopping mid-save leaves the previous version of a file, never a half-written one;
// - a leftover CAPlayground server from this same folder still holding the port is stopped first;
//   a port held by any other program is left alone and reported.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

process.chdir(__dirname);
const PORT = Number(process.env.PORT || 3000);
const selfNode = path.join(__dirname, 'node.exe').toLowerCase();

function portOwners() {
  try {
    const ps = `Get-NetTCPConnection -State Listen -LocalPort ${PORT} -ErrorAction SilentlyContinue | ` +
      `Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { ` +
      `$p = Get-Process -Id $_ -ErrorAction SilentlyContinue; "$_|$($p.Path)" }`;
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true });
    return out.split(/\r?\n/).filter(Boolean).map((l) => {
      const i = l.indexOf('|');
      return { pid: Number(l.slice(0, i)), exe: l.slice(i + 1).trim().toLowerCase() };
    }).filter((o) => Number.isFinite(o.pid) && o.pid > 0 && o.pid !== process.pid);
  } catch {
    return []; // PowerShell unavailable: let the server report EADDRINUSE itself
  }
}

for (const o of portOwners()) {
  if (o.exe === selfNode) {
    console.log(`Stopping an earlier CAPlayground server still running (PID ${o.pid}).`);
    try { execFileSync('taskkill.exe', ['/PID', String(o.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch {}
  } else {
    console.error(`Port ${PORT} is in use by ${o.exe || `PID ${o.pid}`}. Close that program or set PORT to another value in CAPlayground.bat.`);
    process.exit(1);
  }
}

// Library folder for "Import from library folder": first non-comment line of library.txt.
const libFile = path.join(__dirname, 'library.txt');
if (!fs.existsSync(libFile)) {
  try {
    fs.writeFileSync(libFile, [
      '# Folder with your .tendies files (subfolders up to 4 levels are included).',
      '# Put one path on its own line, save, and restart CAPlayground. Lines starting with # are ignored.',
      'D:\\TendiesWallpaper',
      '',
    ].join('\r\n'));
  } catch {}
}
try {
  const line = fs.readFileSync(libFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  if (line) {
    process.env.TENDIES_DIR = line.replace(/^"(.*)"$/, '$1');
    const ok = fs.existsSync(process.env.TENDIES_DIR);
    console.log(`Library folder: ${process.env.TENDIES_DIR}${ok ? '' : '  (not found - edit library.txt)'}`);
  }
} catch {}

// Projects folder (projects.txt): every browser and device using this server saves projects there.
// Write "browser" instead of a path to keep projects in each browser's own storage as before.
const projFile = path.join(__dirname, 'projects.txt');
if (!fs.existsSync(projFile)) {
  const def = fs.existsSync('D:\\') ? 'D:\\CAPlayground Projects' : path.join(require('os').homedir(), 'Documents', 'CAPlayground Projects');
  try {
    fs.writeFileSync(projFile, [
      '# Folder where CAPlayground saves projects. Every browser and phone that opens this server uses it.',
      '# Put one path on its own line, save, and restart CAPlayground. Lines starting with # are ignored.',
      '# Write the word browser instead of a path to keep projects in each browser\'s own storage.',
      def,
      '',
    ].join('\r\n'));
  } catch {}
}
try {
  const line = fs.readFileSync(projFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  if (line && line.toLowerCase() !== 'browser') {
    process.env.PROJECTS_DIR = line.replace(/^"(.*)"$/, '$1');
    try { fs.mkdirSync(process.env.PROJECTS_DIR, { recursive: true }); } catch {}
    const ok = fs.existsSync(process.env.PROJECTS_DIR);
    console.log(`Projects folder: ${process.env.PROJECTS_DIR}${ok ? '' : '  (cannot be created - edit projects.txt)'}`);
  } else {
    console.log('Projects folder: off (projects stay in each browser)');
  }
} catch {}

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    console.log('\nStopping CAPlayground...');
    setTimeout(() => process.exit(0), 300); // Windows allows a few seconds after the window closes
  });
}

require('./server.js');
