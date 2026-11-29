// Runs CAPlayground's own import (unpackTendies + serializeCAML, as app/projects/page.tsx does) and export
// (buildFromTendiesSource, as ExportDialog does) on a .tendies, outside the browser.
// Usage: tsx roundtrip.ts IN.tendies OUT.tendies [layerName:key:value] [--expect-roles=background:A.ca,...]
import { JSDOM } from 'jsdom';
import { readFileSync, writeFileSync } from 'node:fs';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const g = globalThis as any;
for (const k of ['window', 'document', 'DOMParser', 'XMLSerializer', 'Node', 'Element', 'navigator']) {
  if (!(k in g) || k === 'window' || k === 'document') {
    try { g[k] = k === 'window' ? dom.window : (dom.window as any)[k]; } catch { /* read-only global */ }
  }
}

type Role = 'wallpaper' | 'background' | 'floating' | 'foreground';

async function main() {
  const args = process.argv.slice(2);
  const expectArg = args.find((a) => a.startsWith('--expect-roles='));
  const [input, output, edit] = args.filter((a) => !a.startsWith('--'));
  const { unpackTendies } = await import('../../lib/ca/ca-file');
  const { serializeCAML } = await import('../../lib/ca/serialize/serializeCAML');
  const { buildFromTendiesSource, extractRootStyle, needsStylePassthrough } = await import('../../lib/ca/tendies-source');

  const bytes = readFileSync(input);
  const tendies = await unpackTendies(new Uint8Array(bytes) as unknown as Blob); // JSZip in Node reads bytes
  if (!tendies.source) throw new Error('no source shell info');
  const dirs = tendies.source.caDirs;

  if (expectArg) {
    for (const pair of expectArg.split('=')[1].split(',')) {
      const [role, name] = pair.split(':');
      const dir = (dirs as any)[role] as string | undefined;
      if (!dir || !dir.endsWith(`/${name}/`)) throw new Error(`role ${role}: expected bundle ${name}, got ${dir}`);
    }
    if (tendies.source.rolesFrom !== 'plist') throw new Error(`roles came from ${tendies.source.rolesFrom}, expected plist`);
  }

  const width = Math.round(tendies.project.width);
  const height = Math.round(tendies.project.height);
  const rolesPresent = (['wallpaper', 'background', 'floating', 'foreground'] as Role[]).filter((r) => (tendies as any)[r]);

  if (edit) {
    const [name, key, value] = edit.split(':');
    const walk = (ls: any[]): any => {
      for (const l of ls) {
        if (l.name === name) return l;
        const hit = l.children && walk(l.children);
        if (hit) return hit;
      }
    };
    const target = rolesPresent.map((r) => walk([(tendies as any)[r].root])).find(Boolean);
    if (!target) throw new Error(`edit target ${name} not found`);
    target[key] = Number(value);
  }

  const index = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n  <string>main.caml</string>\n</dict>\n</plist>';
  const filesByRole: Partial<Record<Role, Array<{ path: string; data: Uint8Array | string }>>> = {};
  for (const role of rolesPresent) {
    const doc = (tendies as any)[role];
    const root = doc.root as any;
    const layers = Array.isArray(root.children) ? root.children : [root];
    if (role === 'foreground' && layers.length === 0) continue; // the app leaves an empty Foreground in the shell
    const group = {
      id: `test-${role}`, name: 'Root Layer', type: 'basic',
      position: { x: Math.round(width / 2), y: Math.round(height / 2) },
      size: { w: width, h: height },
      backgroundColor: root?.backgroundColor ?? '#e5e7eb',
      geometryFlipped: tendies.project.geometryFlipped,
      children: layers,
    } as any;
    const caml = serializeCAML(
      group,
      { id: 'test', name: 'test', width, height, background: root?.backgroundColor ?? '#e5e7eb', geometryFlipped: tendies.project.geometryFlipped } as any,
      doc.states, doc.stateOverrides, doc.stateTransitions, doc.wallpaperParallaxGroups,
    );
    const files: Array<{ path: string; data: Uint8Array | string }> = [{ path: 'main.caml', data: caml }, { path: 'index.xml', data: index }];
    for (const [filename, a] of Object.entries(doc.assets || {}) as any) {
      files.push({ path: `assets/${filename}`, data: a.data instanceof Uint8Array ? a.data : new Uint8Array(await (a.data as Blob).arrayBuffer()) });
    }
    filesByRole[role] = files;
  }

  const style = tendies.source.caml ? extractRootStyle(tendies.source.caml) : null;
  const meta = { version: 2 as const, caDirs: dirs, ...(dirs.wallpaper && needsStylePassthrough(style) ? { preservedStyle: style } : {}) };
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const zip = await buildFromTendiesSource({ meta, data: ab }, filesByRole);
  writeFileSync(output, await zip.generateAsync({ type: 'uint8array' }));
  console.log(`ok ${input} -> ${output} roles=${JSON.stringify(Object.fromEntries(Object.entries(dirs).map(([k, v]) => [k, v!.split('/').slice(-2, -1)[0]])))} from=${tendies.source.rolesFrom} styleKept=${!!meta.preservedStyle}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
