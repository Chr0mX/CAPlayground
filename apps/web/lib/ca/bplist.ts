// Minimal read-only parser for Apple binary property lists ("bplist00"), enough to read Wallpaper.plist.
// Supports null/bool, int, real, date, data, ASCII and UTF-16 strings, UID, array, set and dict.
// Bounds-checked: malformed input throws instead of reading out of range.

export type PlistValue =
  | null | boolean | number | bigint | string | Uint8Array | Date
  | { UID: number } | PlistValue[] | { [key: string]: PlistValue };

export function isBinaryPlist(bytes: Uint8Array): boolean {
  return bytes.length >= 40 && String.fromCharCode(...bytes.subarray(0, 6)) === 'bplist';
}

export function parseBinaryPlist(bytes: Uint8Array): PlistValue {
  if (!isBinaryPlist(bytes)) throw new Error('not a binary plist');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const t = bytes.length - 32;
  const offsetSize = bytes[t + 6];
  const refSize = bytes[t + 7];
  const numObjects = readUInt(t + 8, 8);
  const topObject = readUInt(t + 16, 8);
  const tableOffset = readUInt(t + 24, 8);
  if (offsetSize < 1 || offsetSize > 8 || refSize < 1 || refSize > 8) throw new Error('bad trailer');
  if (numObjects <= 0 || numObjects > 1_000_000 || topObject >= numObjects) throw new Error('bad object count');
  if (tableOffset + numObjects * offsetSize > t) throw new Error('offset table out of range');

  const depthLimit = 64;
  return parseObject(topObject, 0);

  function readUInt(pos: number, size: number): number {
    if (pos < 0 || pos + size > bytes.length) throw new Error('read out of range');
    let v = 0;
    for (let i = 0; i < size; i++) v = v * 256 + bytes[pos + i];
    if (!Number.isSafeInteger(v)) throw new Error('integer too large');
    return v;
  }

  function objectOffset(ref: number): number {
    if (ref < 0 || ref >= numObjects) throw new Error('object ref out of range');
    const off = readUInt(tableOffset + ref * offsetSize, offsetSize);
    if (off >= t) throw new Error('object offset out of range');
    return off;
  }

  function lengthAt(pos: number, info: number): { len: number; start: number } {
    if (info !== 0xf) return { len: info, start: pos + 1 };
    const marker = bytes[pos + 1];
    if ((marker & 0xf0) !== 0x10) throw new Error('bad length marker');
    const size = 1 << (marker & 0x0f);
    return { len: readUInt(pos + 2, size), start: pos + 2 + size };
  }

  function parseObject(ref: number, depth: number): PlistValue {
    if (depth > depthLimit) throw new Error('plist nested too deeply');
    const pos = objectOffset(ref);
    const marker = bytes[pos];
    const type = marker >> 4;
    const info = marker & 0x0f;
    switch (type) {
      case 0x0:
        if (info === 0x0) return null;
        if (info === 0x8) return false;
        if (info === 0x9) return true;
        throw new Error(`unsupported simple marker 0x${marker.toString(16)}`);
      case 0x1: {
        const size = 1 << info;
        if (pos + 1 + size > bytes.length) throw new Error('int out of range');
        if (size === 8) return view.getBigInt64(pos + 1);
        if (size === 16) return view.getBigInt64(pos + 9);
        return readUInt(pos + 1, size);
      }
      case 0x2: {
        const size = 1 << info;
        if (pos + 1 + size > bytes.length) throw new Error('real out of range');
        return size === 4 ? view.getFloat32(pos + 1) : view.getFloat64(pos + 1);
      }
      case 0x3:
        if (pos + 9 > bytes.length) throw new Error('date out of range');
        return new Date(Date.UTC(2001, 0, 1) + view.getFloat64(pos + 1) * 1000);
      case 0x4: {
        const { len, start } = lengthAt(pos, info);
        if (start + len > bytes.length) throw new Error('data out of range');
        return bytes.slice(start, start + len);
      }
      case 0x5: {
        const { len, start } = lengthAt(pos, info);
        if (start + len > bytes.length) throw new Error('string out of range');
        let s = '';
        for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[start + i]);
        return s;
      }
      case 0x6: {
        const { len, start } = lengthAt(pos, info);
        if (start + len * 2 > bytes.length) throw new Error('string out of range');
        let s = '';
        for (let i = 0; i < len; i++) s += String.fromCharCode(view.getUint16(start + i * 2));
        return s;
      }
      case 0x8:
        return { UID: readUInt(pos + 1, info + 1) };
      case 0xa:
      case 0xc: {
        const { len, start } = lengthAt(pos, info);
        const out: PlistValue[] = [];
        for (let i = 0; i < len; i++) out.push(parseObject(readUInt(start + i * refSize, refSize), depth + 1));
        return out;
      }
      case 0xd: {
        const { len, start } = lengthAt(pos, info);
        const out: { [key: string]: PlistValue } = {};
        for (let i = 0; i < len; i++) {
          const k = parseObject(readUInt(start + i * refSize, refSize), depth + 1);
          if (typeof k !== 'string') throw new Error('non-string dict key');
          out[k] = parseObject(readUInt(start + (len + i) * refSize, refSize), depth + 1);
        }
        return out;
      }
      default:
        throw new Error(`unsupported marker 0x${marker.toString(16)}`);
    }
  }
}
