// Runs CAPlayground's own import (unpackTendies + serializeCAML, as app/projects/page.tsx does) and export
// (buildFromTendiesSource, as ExportDialog does) on a .tendies, outside the browser.
// Usage: tsx roundtrip.ts IN.tendies OUT.tendies [layerName:opacity:value]
import { JSDOM } from 'jsdom';
import { readFileSync, writeFileSync } from 'node:fs';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const g = globalThis as any;
for (const k of ['window', 'document', 'DOMParser', 'XMLSerializer', 'Node', 'Element', 'navigator']) {
  if (!(k in g) || k === 'window' || k === 'document') {
    try { g[k] = k === 'window' ? dom.window : (dom.window as any)[k]; } catch { /* read-only global */ }
  }
}

async function main() {
  const [input, output, edit] = process.argv.slice(2);
  const { unpackTendies } = await import('../../lib/ca/ca-file');
  const { serializeCAML } = await import('../../lib/ca/serialize/serializeCAML');
  const { buildFromTendiesSource, extractRootStyle, needsStylePassthrough } = await import('../../lib/ca/tendies-source');

  const bytes = readFileSync(input);
  const blob = new Uint8Array(bytes) as unknown as Blob; // JSZip in Node reads bytes, not Blob
  const tendies = await unpackTendies(blob);
  if (!tendies.wallpaper || !tendies.source) throw new Error('expected a single-CA wallpaper with a source shell');

  const width = Math.round(tendies.project.width);
  const height = Math.round(tendies.project.height);
  const doc = tendies.wallpaper as any;
  const root = doc.root as any;
  const layers = Array.isArray(root.children) ? root.children : [root];

  if (edit) {
    const [name, key, value] = edit.split(':');
    const walk = (ls: any[]): any => {
      for (const l of ls) {
        if (l.name === name) return l;
        const hit = l.children && walk(l.children);
        if (hit) return hit;
      }
    };
    const target = walk(layers);
    if (!target) throw new Error(`edit target ${name} not found`);
    target[key] = Number(value);
  }

  const group = {
    id: 'test-Wallpaper', name: 'Root Layer', type: 'basic',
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

  const caFiles: Array<{ path: string; data: Uint8Array | string }> = [{ path: 'main.caml', data: caml }];
  for (const [filename, a] of Object.entries(doc.assets || {}) as any) {
    caFiles.push({ path: `assets/${filename}`, data: a.data instanceof Uint8Array ? a.data : new Uint8Array(await (a.data as Blob).arrayBuffer()) });
  }
  caFiles.push({ path: 'index.xml', data: '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n  <string>main.caml</string>\n</dict>\n</plist>' });

  const style = tendies.source.caml ? extractRootStyle(tendies.source.caml) : null;
  const meta = { version: 1 as const, caDir: tendies.source.caDir, ...(needsStylePassthrough(style) ? { preservedStyle: style } : {}) };
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const zip = await buildFromTendiesSource({ meta, data: ab }, caFiles);
  writeFileSync(output, await zip.generateAsync({ type: 'uint8array' }));
  console.log(`ok ${input} -> ${output} caDir=${meta.caDir} styleKept=${!!meta.preservedStyle}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
