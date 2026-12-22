'use strict';
// Reads caplayground.local.env (private, git-ignored: secrets and per-PC overrides) and then caplayground.env (committed,
// safe defaults), both in the repo root: KEY=VALUE per line, # starts a comment, optional "quotes" around the value.
// Values are taken literally (no escape processing), so Windows paths like D:\GitHub\CAPlayground work as written.
// Variables that are already set in the real environment win over the file.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'caplayground.env');
const LOCAL_FILE = path.join(ROOT, 'caplayground.local.env');

function parse(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = line.slice(eq + 1).trim();
    if (/^".*"$/.test(val) || /^'.*'$/.test(val)) val = val.slice(1, -1);
    else val = val.replace(/\s+#.*$/, ''); // trailing "  # comment"
    if (val !== '') out[key] = val; // KEY= (empty) means "not set"
  }
  return out;
}

// The first file to set a variable wins: real environment > caplayground.local.env > caplayground.env.
function loadConfig(files = [LOCAL_FILE, FILE]) {
  const applied = [];
  const found = [];
  for (const file of files) {
    let values;
    try { values = parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
    found.push(file);
    for (const [k, v] of Object.entries(values)) {
      if (process.env[k] === undefined || process.env[k] === '') { process.env[k] = v; applied.push(k); }
    }
  }
  return { file: found.join(', '), found: found.length > 0, applied };
}

module.exports = { loadConfig, parse, FILE, LOCAL_FILE };
