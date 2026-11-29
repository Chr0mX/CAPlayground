'use strict';
// Starts the Next standalone server for the Windows build and makes shutdown predictable:
// - closing the console window (SIGHUP), Ctrl+C (SIGINT), Ctrl+Break (SIGBREAK) or SIGTERM stops the
//   server and exits; no server-side state exists (projects live in the browser), so nothing is lost;
// - a leftover CAPlayground server from this same folder still holding the port is stopped first;
//   a port held by any other program is left alone and reported.
const { execFileSync } = require('child_process');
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
