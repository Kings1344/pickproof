// JavaScript port of gno.land/p/<ns>/fairdraw. Byte-for-byte the same
// algorithm, so the browser can recompute a draw without trusting the realm.
// Cross-tested against the Go/Gno implementation (see test/fairdraw.test.mjs).

export const DOMAIN = "fairdraw/v1";
export const MAX_ENTRIES = 2000;

const enc = new TextEncoder();
const U64_MAX = (1n << 64n) - 1n;

async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

function concat(parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function u64be(v) {
  const b = new Uint8Array(8);
  let x = BigInt(v);
  for (let i = 7; i >= 0; i--) {
    b[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return b;
}

function readU64be(b, off) {
  let v = 0n;
  for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(b[off + i]);
  return v;
}

export function hex(bytes) {
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function unhex(s) {
  if (typeof s !== "string" || s.length % 2 !== 0 || /[^0-9a-f]/i.test(s)) throw new Error("bad hex");
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
}

// EntriesHash: SHA-256(domain || 0x00 || u64(n) || for each: u64(len) || bytes)
export async function entriesHash(entries) {
  const parts = [enc.encode(DOMAIN), new Uint8Array([0]), u64be(entries.length)];
  for (const e of entries) {
    const b = enc.encode(e);
    parts.push(u64be(b.length), b);
  }
  return sha256(concat(parts));
}

// Seed: SHA-256(domain || 0x00 || u64(len(id)) || id || entriesHash || randomness)
export async function seed(randomness, roundId, eh) {
  const id = enc.encode(roundId);
  return sha256(concat([enc.encode(DOMAIN), new Uint8Array([0]), u64be(id.length), id, eh, randomness]));
}

// Stream: block k = SHA-256(seed || u64(k)), read as four big-endian u64.
class Stream {
  constructor(seedBytes) {
    this.seed = seedBytes;
    this.counter = 0n;
    this.block = null;
    this.pos = 32;
  }
  async u64() {
    if (this.pos >= 32) {
      this.block = await sha256(concat([this.seed, u64be(this.counter)]));
      this.counter++;
      this.pos = 0;
    }
    const v = readU64be(this.block, this.pos);
    this.pos += 8;
    return v;
  }
  // Uniform in [0, n) with rejection sampling (no modulo bias).
  async below(n) {
    n = BigInt(n);
    if (n === 0n) throw new Error("below(0)");
    const threshold = (U64_MAX - n + 1n) % n; // 2^64 mod n
    for (;;) {
      const v = await this.u64();
      if (v >= threshold) return v % n;
    }
  }
}

// Fisher-Yates permutation of 0..n-1, last index first.
export async function order(seedBytes, n) {
  if (n < 0 || n > MAX_ENTRIES) throw new Error("entry count out of range");
  const idx = Array.from({ length: n }, (_, i) => i);
  const s = new Stream(seedBytes);
  for (let i = n - 1; i > 0; i--) {
    const j = Number(await s.below(i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}

export async function draw(randomness, roundId, entries, slots) {
  if (slots < 1) throw new Error("slots must be at least 1");
  const eh = await entriesHash(entries);
  const sd = await seed(randomness, roundId, eh);
  const perm = await order(sd, entries.length);
  const ordered = perm.map((p) => entries[p]);
  return {
    entriesHash: eh,
    seed: sd,
    ordered,
    winners: ordered.slice(0, Math.min(slots, ordered.length)),
    waitlist: ordered.slice(Math.min(slots, ordered.length)),
  };
}

// r/drand.Get: SHA-256(beacon || requesterAddress || ":" || requestId)
export async function deriveRequestRandomness(beaconBytes, requester, requestId) {
  return sha256(concat([beaconBytes, enc.encode(requester + ":" + requestId)]));
}

export { sha256 };
