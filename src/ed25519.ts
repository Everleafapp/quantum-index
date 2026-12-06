/**
 * Is a 32-byte string a point on the ed25519 curve? A Solana address that is on the curve is a public key with a
 * private key behind it; a program-derived address (PDA) is chosen to be off the curve, so no key exists for it.
 *
 * Mirrors curve25519-dalek's CompressedEdwardsY::decompress (which Solana's is_on_curve uses): y is read mod p with
 * the top bit as the sign of x, and the point exists when (y^2 - 1) / (d*y^2 + 1) is a square mod p.
 */

export const P = 2n ** 255n - 19n;

export function mod(a: bigint, m = P): bigint {
  const r = a % m;
  return r < 0n ? r + m : r;
}

export function pow(b: bigint, e: bigint, m = P): bigint {
  let r = 1n;
  b = mod(b, m);
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}

export const inv = (a: bigint): bigint => pow(a, P - 2n);
export const D = mod(-121665n * inv(121666n));

/** Little-endian bytes to the y coordinate (mod p, sign bit dropped). */
export function yOf(bytes: Uint8Array): bigint {
  if (bytes.length !== 32) throw new Error("need 32 bytes");
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
  return mod(y);
}

/** x^2 for a given y on the curve -x^2 + y^2 = 1 + d x^2 y^2. */
export function x2Of(y: bigint): bigint {
  const y2 = mod(y * y);
  return mod((y2 - 1n) * inv(mod(D * y2 + 1n)));
}

export function isSquare(a: bigint): boolean {
  return a === 0n || pow(a, (P - 1n) / 2n) === 1n;
}

export function isOnCurve(bytes: Uint8Array): boolean {
  return isSquare(x2Of(yOf(bytes)));
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Base58 decode (Bitcoin alphabet), as Solana writes addresses. */
export function base58Decode(s: string): Uint8Array {
  let n = 0n;
  for (const ch of s) {
    const v = B58.indexOf(ch);
    if (v < 0) throw new Error("not base58");
    n = n * 58n + BigInt(v);
  }
  const out: number[] = [];
  while (n > 0n) {
    out.push(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const ch of s) {
    if (ch !== "1") break;
    out.push(0);
  }
  return Uint8Array.from(out.reverse());
}

export function base58Encode(b: Uint8Array): string {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = "";
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const x of b) {
    if (x !== 0) break;
    s = "1" + s;
  }
  return s;
}

/** True when a Solana address is on the curve (a key-controlled address); false for PDAs and malformed input. */
export function isOnCurveAddress(address: string): boolean {
  let b: Uint8Array;
  try {
    b = base58Decode(address);
  } catch {
    return false;
  }
  return b.length === 32 && isOnCurve(b);
}
