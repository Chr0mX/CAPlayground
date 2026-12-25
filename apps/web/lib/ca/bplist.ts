/**
 * The strings in a binary property list ("bplist00"), the form iOS writes wallpaper settings in. An XML parser
 * cannot read it. Only the strings are needed here (the names of the .ca packages), so the tree is not rebuilt:
 * the file's offset table lists every object, and each string is read where it lies.
 */
export function bplistStrings(data: Uint8Array): string[] {
  if (!isBinaryPlist(data) || data.length < 40) return [];
  const read = (at: number, size: number): number => {
    let value = 0;
    for (let i = 0; i < size; i++) value = value * 256 + (data[at + i] ?? 0);
    return value;
  };
  // Trailer (last 32 bytes): [6] size of an offset, [8..15] number of objects, [24..31] where the offset table starts.
  const trailer = data.length - 32;
  const offsetSize = data[trailer + 6];
  const count = read(trailer + 8, 8);
  const table = read(trailer + 24, 8);
  if (!offsetSize || table + count * offsetSize > trailer) return [];

  const out: string[] = [];
  for (let n = 0; n < count; n++) {
    let at = read(table + n * offsetSize, offsetSize);
    if (at >= trailer) continue;
    const type = data[at] >> 4;
    if (type !== 0x5 && type !== 0x6) continue; // 5: ASCII, 6: UTF-16
    let length = data[at] & 0x0f;
    at += 1;
    if (length === 0x0f) {
      // A longer string: the length follows as an integer object.
      const size = 1 << (data[at] & 0x0f);
      length = read(at + 1, size);
      at += 1 + size;
    }
    const bytes = type === 0x5 ? length : length * 2;
    if (at + bytes > trailer) continue;
    out.push(new TextDecoder(type === 0x5 ? 'utf-8' : 'utf-16be').decode(data.subarray(at, at + bytes)));
  }
  return out;
}

export function isBinaryPlist(data: Uint8Array): boolean {
  return new TextDecoder().decode(data.subarray(0, 8)) === 'bplist00';
}
