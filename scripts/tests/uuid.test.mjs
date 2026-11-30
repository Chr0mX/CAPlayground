// Regression test for "crypto.randomUUID is not a function" on plain-HTTP LAN origins.
// Run: node --experimental-strip-types --test scripts/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { randomId, uuidV4FromBytes } from '../../apps/web/lib/uuid.ts';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function withCrypto(value, fn) {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value, configurable: true, writable: true });
  try { return fn(); } finally {
    if (desc) Object.defineProperty(globalThis, 'crypto', desc); else delete globalThis.crypto;
  }
}

test('secure context: uses crypto.randomUUID', () => {
  withCrypto({ randomUUID: () => 'from-randomUUID', getRandomValues: () => { throw new Error('unused'); } }, () => {
    assert.equal(randomId(), 'from-randomUUID');
  });
});

test('insecure context (no randomUUID): v4 ids from getRandomValues, never Math.random', () => {
  const realRandom = Math.random;
  Math.random = () => { throw new Error('Math.random must not be used'); };
  try {
    withCrypto({ getRandomValues: (a) => webcrypto.getRandomValues(a) }, () => {
      const seen = new Set();
      for (let i = 0; i < 20000; i++) {
        const id = randomId();
        assert.match(id, V4);
        seen.add(id);
      }
      assert.equal(seen.size, 20000);
    });
  } finally { Math.random = realRandom; }
});

test('no random source at all: throws instead of producing weak ids', () => {
  withCrypto(undefined, () => assert.throws(() => randomId(), /getRandomValues/));
  withCrypto({}, () => assert.throws(() => randomId(), /getRandomValues/));
});

test('uuidV4FromBytes sets version and variant bits and does not mutate input', () => {
  const zeros = new Uint8Array(16);
  assert.equal(uuidV4FromBytes(zeros), '00000000-0000-4000-8000-000000000000');
  assert.equal(uuidV4FromBytes(new Uint8Array(16).fill(0xff)), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  assert.deepEqual(zeros, new Uint8Array(16));
  assert.throws(() => uuidV4FromBytes(new Uint8Array(15)));
});
