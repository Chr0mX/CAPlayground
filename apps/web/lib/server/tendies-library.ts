// Read-only access to a local folder of .tendies files, configured with TENDIES_DIR (the Windows
// launcher reads it from library.txt). Only *.tendies regular files inside that folder are served.
import { promises as fs } from 'fs';
import path from 'path';

export type LibraryEntry = { path: string; size: number; mtimeMs: number };

const MAX_DEPTH = 4;
const MAX_FILES = 5000;

export function libraryRoot(): string | null {
  const raw = (process.env.TENDIES_DIR || '').trim();
  return raw ? path.resolve(raw) : null;
}

export async function listLibrary(root: string): Promise<{ files: LibraryEntry[]; truncated: boolean }> {
  const files: LibraryEntry[] = [];
  let truncated = false;
  async function walk(dir: string, depth: number) {
    if (truncated) return;
    let entries: import('fs').Dirent[];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (files.length >= MAX_FILES) { truncated = true; return; }
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH && !e.name.startsWith('.')) await walk(full, depth + 1);
      } else if (e.isFile() && /\.tendies$/i.test(e.name)) {
        try {
          const st = await fs.stat(full);
          files.push({ path: path.relative(root, full).split(path.sep).join('/'), size: st.size, mtimeMs: Math.round(st.mtimeMs) });
        } catch {}
      }
    }
  }
  await walk(root, 0);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, truncated };
}

// Resolves a library-relative path; returns null for anything outside root or not a .tendies file.
export async function resolveLibraryFile(root: string, rel: string): Promise<{ full: string; size: number } | null> {
  if (!rel || rel.includes('\0') || path.isAbsolute(rel) || !/\.tendies$/i.test(rel)) return null;
  const full = path.resolve(root, rel);
  const relCheck = path.relative(root, full);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) return null;
  try {
    const real = await fs.realpath(full);
    const realRoot = await fs.realpath(root);
    const r2 = path.relative(realRoot, real);
    if (!r2 || r2.startsWith('..') || path.isAbsolute(r2)) return null; // symlink/junction pointing outside
    const st = await fs.stat(real);
    if (!st.isFile()) return null;
    return { full: real, size: st.size };
  } catch {
    return null;
  }
}
