/**
 * A new layer or project id. `crypto.randomUUID` exists only over HTTPS and on localhost, so a page opened by its
 * network address has to make one another way.
 */
export function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
