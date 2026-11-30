// Single source of UUIDs for the app. Do not call crypto.randomUUID() directly anywhere else.
// crypto.randomUUID only exists in secure contexts (https or localhost). Over plain-HTTP LAN
// addresses it is undefined, so fall back to an RFC 4122 v4 id built from crypto.getRandomValues,
// which browsers expose in every context, secure or not.
export function randomId(): string {
  const c: Crypto | undefined = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error('No cryptographic random source available (crypto.getRandomValues missing)');
  }
  return uuidV4FromBytes(c.getRandomValues(new Uint8Array(16)));
}

export function uuidV4FromBytes(bytes: Uint8Array): string {
  if (bytes.length !== 16) throw new Error('uuidV4FromBytes needs exactly 16 bytes');
  const b = Uint8Array.from(bytes);
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
