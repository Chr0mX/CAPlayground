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

export type CARoleKey = 'wallpaper' | 'background' | 'floating' | 'foreground';

export type TendiesSourceMeta = {
  version: 2;
  caDirs: Partial<Record<CARoleKey, string>>; // bundle paths inside the original zip, each ending in "/"
  preservedStyle?: string; // single-CA root <style> block, kept only when the editor cannot model it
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
  caDirs: Partial<Record<CARoleKey, string>>,
  originalCaml?: string,
): Promise<void> {
  const { putBlobFile, putTextFile } = await import('@/lib/storage');
  const style = originalCaml ? extractRootStyle(originalCaml) : null;
  const meta: TendiesSourceMeta = {
    version: 2,
    caDirs,
    ...(caDirs.wallpaper && needsStylePassthrough(style) ? { preservedStyle: style } : {}),
  };
  await putBlobFile(projectId, TENDIES_SOURCE_BLOB, original);
  await putTextFile(projectId, TENDIES_SOURCE_META, JSON.stringify(meta));
}

/** Accepts the v1 layout ({caDir}) written by the first version of this feature. Pure. */
export function normalizeSourceMeta(raw: any): TendiesSourceMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const ok = (d: unknown): d is string => typeof d === 'string' && d.endsWith('/');
  if (raw.version === 1 && ok(raw.caDir)) {
    return { version: 2, caDirs: { wallpaper: raw.caDir }, ...(raw.preservedStyle ? { preservedStyle: raw.preservedStyle } : {}) };
  }
  if (raw.version === 2 && raw.caDirs && typeof raw.caDirs === 'object') {
    const caDirs: Partial<Record<CARoleKey, string>> = {};
    for (const k of ['wallpaper', 'background', 'floating', 'foreground'] as const) if (ok(raw.caDirs[k])) caDirs[k] = raw.caDirs[k];
    if (!Object.keys(caDirs).length) return null;
    return { version: 2, caDirs, ...(typeof raw.preservedStyle === 'string' ? { preservedStyle: raw.preservedStyle } : {}) };
  }
  return null;
}

export async function loadTendiesSource(
  projectId: string,
): Promise<{ meta: TendiesSourceMeta; data: ArrayBuffer } | null> {
  const { getFile } = await import('@/lib/storage');
  const m = await getFile(projectId, TENDIES_SOURCE_META);
  const b = await getFile(projectId, TENDIES_SOURCE_BLOB);
  if (!m || !b) return null;
  try {
    const meta = normalizeSourceMeta(JSON.parse(String(m.data)));
    if (!meta) return null;
    const raw = b.data as any;
    const data: ArrayBuffer = raw instanceof Blob ? await raw.arrayBuffer() : (raw as ArrayBuffer);
    if (!data || data.byteLength === 0) return null;
    return { meta, data };
  } catch {
    return null;
  }
}

type CAFile = { path: string; data: Uint8Array | string };

/**
 * Builds the export zip from the original shell. Entries outside the CA bundles are copied byte for byte.
 * A bundle whose role has edited files gets exactly those files; a bundle the project has no files for
 * (a role the editor did not load) is copied unchanged rather than emptied.
 */
export async function buildFromTendiesSource(
  source: { meta: TendiesSourceMeta; data: ArrayBuffer },
  filesByRole: Partial<Record<CARoleKey, CAFile[]>>,
): Promise<import('jszip')> {
  const JSZip = (await import('jszip')).default;
  const original = await JSZip.loadAsync(source.data);
  const out = new JSZip();
  const replaced = (Object.entries(source.meta.caDirs) as Array<[CARoleKey, string]>)
    .filter(([role]) => (filesByRole[role]?.length ?? 0) > 0);
  if (!replaced.length) throw new Error('no edited CA files to export');
  const replacedLower = replaced.map(([, dir]) => dir.toLowerCase());
  for (const [p, entry] of Object.entries(original.files)) {
    const norm = p.replace(/\\/g, '/');
    if (replacedLower.some((d) => norm.toLowerCase().startsWith(d))) continue;
    if (entry.dir) out.folder(norm.replace(/\/$/, ''));
    else out.file(norm, await entry.async('uint8array'));
  }
  for (const [role, dir] of replaced) {
    out.folder(dir.replace(/\/$/, ''));
    for (const f of filesByRole[role]!) {
      let data = f.data;
      if (role === 'wallpaper' && source.meta.preservedStyle && /(^|\/)main\.caml$/i.test(f.path)) {
        const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
        data = replaceRootStyle(text, source.meta.preservedStyle);
      }
      out.file(`${dir}${f.path}`, data);
    }
  }
  return out;
}
