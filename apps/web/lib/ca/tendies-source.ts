// Keeps the original .tendies "shell" of an imported single-CA wallpaper so that export can put the edited
// CA back into it instead of into CAPlayground's own template. This preserves what tendies_kit.package()
// (iceorange-dev/tendies-wallpaper-skill) writes for iOS 27: the "<id>.Clownfish_Gyro.ca" bundle name (depth
// is only enabled when the path contains "Clownfish"), the binary Wallpaper.plist (ParameterizedCA,
// productTypes, requiresLandscapeScaling), the rendering-configuration archives and the hidden
// configurableOptions plist. It also keeps an iPhone Duo `<wallpapers>` style block, which the editor
// does not model, and writes it back on export.

// Storage is imported lazily so the pure helpers can run outside the browser (tests).

export const TENDIES_SOURCE_BLOB = '__source__/original.tendies';
export const TENDIES_SOURCE_META = '__source__/source.json';

export type TendiesSourceMeta = {
  version: 1;
  caDir: string; // path of the CA bundle inside the original zip, ending in "/"
  preservedStyle?: string; // original root <style> block, kept only when the editor cannot model it
};

/** Returns the root layer's own <style>…</style> block, or null. Pure. */
export function extractRootStyle(caml: string): string | null {
  const root = /<caml[^>]*>\s*<([A-Za-z]+)\b[^>]*>/.exec(caml);
  if (!root) return null;
  const from = root.index + root[0].length;
  const open = caml.indexOf('<style', from);
  if (open < 0) return null;
  // the root's style must come before its <sublayers>
  const sub = caml.indexOf('<sublayers', from);
  if (sub >= 0 && sub < open) return null;
  const close = caml.indexOf('</style>', open);
  if (close < 0) return null;
  return caml.slice(open, close + '</style>'.length);
}

/** True when the style uses a schema the editor drops on import (iPhone Duo per-screen `<wallpapers>`). Pure. */
export function needsStylePassthrough(style: string | null): style is string {
  return !!style && /<wallpapers\b/.test(style);
}

/** Replaces (or inserts) the root layer's <style> block. Pure. */
export function replaceRootStyle(caml: string, style: string): string {
  const existing = extractRootStyle(caml);
  if (existing) return caml.replace(existing, style);
  const root = /<caml[^>]*>\s*<([A-Za-z]+)\b[^>]*?(\/?)>/.exec(caml);
  if (!root || root[2] === '/') return caml;
  const at = root.index + root[0].length;
  return caml.slice(0, at) + '\n    ' + style + caml.slice(at);
}

export async function saveTendiesSource(
  projectId: string,
  original: Blob,
  caDir: string,
  originalCaml?: string,
): Promise<void> {
  const { putBlobFile, putTextFile } = await import('@/lib/storage');
  const style = originalCaml ? extractRootStyle(originalCaml) : null;
  const meta: TendiesSourceMeta = {
    version: 1,
    caDir,
    ...(needsStylePassthrough(style) ? { preservedStyle: style } : {}),
  };
  await putBlobFile(projectId, TENDIES_SOURCE_BLOB, original);
  await putTextFile(projectId, TENDIES_SOURCE_META, JSON.stringify(meta));
}

export async function loadTendiesSource(
  projectId: string,
): Promise<{ meta: TendiesSourceMeta; data: ArrayBuffer } | null> {
  const { getFile } = await import('@/lib/storage');
  const m = await getFile(projectId, TENDIES_SOURCE_META);
  const b = await getFile(projectId, TENDIES_SOURCE_BLOB);
  if (!m || !b) return null;
  try {
    const meta = JSON.parse(String(m.data)) as TendiesSourceMeta;
    if (meta?.version !== 1 || typeof meta.caDir !== 'string' || !meta.caDir.endsWith('/')) return null;
    const raw = b.data as any;
    const data: ArrayBuffer = raw instanceof Blob ? await raw.arrayBuffer() : (raw as ArrayBuffer);
    if (!data || data.byteLength === 0) return null;
    return { meta, data };
  } catch {
    return null;
  }
}

/**
 * Builds the export zip from the original shell: every original entry outside the CA bundle is copied
 * byte for byte, the bundle's contents are replaced by `caFiles` (paths relative to the bundle).
 */
export async function buildFromTendiesSource(
  source: { meta: TendiesSourceMeta; data: ArrayBuffer },
  caFiles: Array<{ path: string; data: Uint8Array | string }>,
): Promise<import('jszip')> {
  const JSZip = (await import('jszip')).default;
  const original = await JSZip.loadAsync(source.data);
  const out = new JSZip();
  const caDirLower = source.meta.caDir.toLowerCase();
  for (const [p, entry] of Object.entries(original.files)) {
    const norm = p.replace(/\\/g, '/');
    if (norm.toLowerCase().startsWith(caDirLower)) continue;
    if (entry.dir) out.folder(norm.replace(/\/$/, ''));
    else out.file(norm, await entry.async('uint8array'));
  }
  out.folder(source.meta.caDir.replace(/\/$/, ''));
  for (const f of caFiles) {
    let data = f.data;
    if (source.meta.preservedStyle && /(^|\/)main\.caml$/i.test(f.path)) {
      const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
      data = replaceRootStyle(text, source.meta.preservedStyle);
    }
    out.file(`${source.meta.caDir}${f.path}`, data);
  }
  return out;
}
