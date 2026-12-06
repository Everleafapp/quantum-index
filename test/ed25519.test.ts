import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHash } from "node:crypto";
import { D, P, base58Decode, base58Encode, isOnCurve, isOnCurveAddress, isSquare, mod, pow, x2Of, yOf } from "../src/ed25519.ts";

function rawPublicKey(): Uint8Array {
  const { publicKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as { x: string };
  return new Uint8Array(Buffer.from(jwk.x, "base64url"));
}

test("d is the ed25519 constant", () => {
  assert.equal(D, 37095705934669439343138083508754565189542113879843219016388785533085940283555n);
});

test("every freshly generated ed25519 public key is on the curve", () => {
  for (let i = 0; i < 40; i++) assert.equal(isOnCurve(rawPublicKey()), true);
});

test("on-curve verdicts satisfy the curve equation; off-curve ones fail Euler's criterion", () => {
  // sqrt for p = 5 mod 8: candidate r = a^((p+3)/8), fixed up by sqrt(-1) when needed.
  const sqrtM1 = pow(2n, (P - 1n) / 4n);
  const sqrt = (a: bigint) => {
    let r = pow(a, (P + 3n) / 8n);
    if (mod(r * r) !== a) r = mod(r * sqrtM1);
    return r;
  };
  let on = 0;
  let off = 0;
  for (let i = 0; i < 200; i++) {
    const bytes = new Uint8Array(createHash("sha256").update(`point-${i}`).digest());
    const y = yOf(bytes);
    const x2 = x2Of(y);
    if (isOnCurve(bytes)) {
      on++;
      const x = sqrt(x2);
      assert.equal(mod(x * x), x2);
      assert.equal(mod(-x * x + y * y), mod(1n + D * x * x * y * y));
    } else {
      off++;
      assert.equal(pow(x2, (P - 1n) / 2n), P - 1n);
      assert.equal(isSquare(x2), false);
    }
  }
  // About half of random strings are points.
  assert.ok(on > 60 && off > 60, `${on} on, ${off} off`);
});

test("the all-zero address (the System Program id) is on the curve", () => {
  assert.equal(isOnCurveAddress("11111111111111111111111111111111"), true);
});

test("base58 round trip and malformed input", () => {
  const b = rawPublicKey();
  assert.deepEqual(base58Decode(base58Encode(b)), b);
  assert.deepEqual(base58Decode("11111111111111111111111111111111"), new Uint8Array(32));
  assert.equal(isOnCurveAddress("0OIl"), false);
  assert.equal(isOnCurveAddress("abc"), false);
});
