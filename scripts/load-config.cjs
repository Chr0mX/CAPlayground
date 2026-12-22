'use strict';
// Reads caplayground.env (repo root): KEY=VALUE per line, # starts a comment, optional "quotes" around the value.
// Values are taken literally (no escape processing), so Windows paths like D:\GitHub\CAPlayground work as written.
// Variables that are already set in the real environment win over the file.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'caplayground.env');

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

function loadConfig(file = FILE) {
  let values = {};
  try { values = parse(fs.readFileSync(file, 'utf8')); } catch { return { file, found: false, applied: [] }; }
  const applied = [];
  for (const [k, v] of Object.entries(values)) {
    if (process.env[k] === undefined || process.env[k] === '') { process.env[k] = v; applied.push(k); }
  }
  return { file, found: true, applied };
}

module.exports = { loadConfig, parse, FILE };
