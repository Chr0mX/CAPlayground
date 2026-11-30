// Works out which CA bundle in a .tendies is the Background, Floating, Foreground or single Wallpaper,
// from what Wallpaper.plist says rather than from folder names:
//   LayeredAnimation:  backgroundAnimationFileName / floatingAnimationFileName(Key) / foregroundAnimationFileName
//   ParameterizedCA:   assetFileName (one bundle holding BACKGROUND and FLOATING layers)
// The plist may be XML or binary. Folder names are only a fallback for packages without a usable plist.

import { isBinaryPlist, parseBinaryPlist, type PlistValue } from './bplist';

export type CARole = 'background' | 'floating' | 'foreground' | 'wallpaper';
export type RoleNames = Partial<Record<CARole, string>>;

const KEY_ROLES: Array<[RegExp, CARole]> = [
  [/^backgroundAnimationFileName(Key)?$/i, 'background'],
  [/^floatingAnimationFileName(Key)?$/i, 'floating'],
  [/^foregroundAnimationFileName(Key)?$/i, 'foreground'],
];

/** Parses an XML property list into plain values. Pure apart from DOMParser. */
export function parseXmlPlist(xml: string): PlistValue {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = Array.from(doc.documentElement?.children || []).find(Boolean) as Element | undefined;
  if (!root) throw new Error('empty plist');
  const conv = (el: Element): PlistValue => {
    switch (el.tagName) {
      case 'dict': {
        const out: { [k: string]: PlistValue } = {};
        const kids = Array.from(el.children);
        for (let i = 0; i + 1 < kids.length; i += 2) {
          if (kids[i].tagName !== 'key') throw new Error('bad dict');
          out[kids[i].textContent || ''] = conv(kids[i + 1]);
        }
        return out;
      }
      case 'array': return Array.from(el.children).map(conv);
      case 'string': return el.textContent || '';
      case 'integer': return Number(el.textContent);
      case 'real': return Number(el.textContent);
      case 'true': return true;
      case 'false': return false;
      default: return null;
    }
  };
  return conv(root);
}

export function parsePlistBytes(bytes: Uint8Array): PlistValue {
  if (isBinaryPlist(bytes)) return parseBinaryPlist(bytes);
  return parseXmlPlist(new TextDecoder().decode(bytes));
}

/** Bundle name per role, from a parsed Wallpaper.plist. Prefers the lockAndHome/default variant. Pure. */
export function rolesFromWallpaperPlist(plist: PlistValue): RoleNames {
  const out: RoleNames = {};
  const isDict = (v: PlistValue): v is { [k: string]: PlistValue } =>
    !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Uint8Array) && !(v instanceof Date) && !('UID' in (v as object) && Object.keys(v as object).length === 1);
  const visit = (v: PlistValue, depth: number) => {
    if (depth > 8) return;
    if (Array.isArray(v)) { v.forEach((x) => visit(x, depth + 1)); return; }
    if (!isDict(v)) return;
    for (const [k, val] of Object.entries(v)) {
      if (typeof val !== 'string' || !/\.ca$/i.test(val)) continue;
      for (const [re, role] of KEY_ROLES) if (re.test(k) && !out[role]) out[role] = val;
      if (k === 'assetFileName' && !out.wallpaper && v.type !== 'LayeredAnimation') out.wallpaper = val;
    }
    for (const val of Object.values(v)) visit(val, depth + 1);
  };
  const assets = isDict(plist) ? plist.assets : undefined;
  const preferred = isDict(assets) && isDict(assets.lockAndHome) ? assets.lockAndHome.default : undefined;
  if (preferred) visit(preferred, 0);
  visit(plist, 0);
  // a layered package names its parts; a stray assetFileName elsewhere must not turn it into a single CA
  if (out.background || out.floating || out.foreground) delete out.wallpaper;
  return out;
}

/** Maps bundle names to their directory inside the zip ("…/<name>.ca/"). Pure. */
export function resolveRoleDirs(paths: string[], names: RoleNames, near?: string): Partial<Record<CARole, string>> {
  const out: Partial<Record<CARole, string>> = {};
  const base = near ? near.slice(0, near.lastIndexOf('/') + 1).toLowerCase() : '';
  for (const [role, name] of Object.entries(names) as Array<[CARole, string]>) {
    const lname = name.toLowerCase();
    const candidates = new Set<string>();
    for (const p of paths) {
      const parts = p.split('/');
      const idx = parts.findIndex((seg) => seg.toLowerCase() === lname);
      if (idx >= 0 && idx < parts.length - 1) candidates.add(parts.slice(0, idx + 1).join('/') + '/');
    }
    const list = Array.from(candidates);
    // several wallpaper variants can carry equally named bundles: take the one next to this Wallpaper.plist
    const hit = list.find((d) => base && d.toLowerCase().startsWith(base)) || list[0];
    if (hit) out[role] = hit;
  }
  return out;
}
