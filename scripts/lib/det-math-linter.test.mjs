// scripts/lib/det-math-linter.test.mjs — hermetic tests for the det-math law (runs in `npm run check`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findMathTranscendentals, isDetMathTarget } from './det-math-linter.mjs';

const names = (s) => new Set(findMathTranscendentals(s).map((h) => h.name));

test('findMathTranscendentals flags Math.<transcendental> + random + hypot, not the IEEE-exact ops', () => {
  assert.ok(names('const y = Math.exp(x);').has('exp'));
  assert.ok(names('return Math.log10(v) + Math.pow(a, b);').has('log10'));
  assert.ok(names('const r = Math.random();').has('random'), 'entropy is non-deterministic');
  assert.ok(names('const a = Math.cbrt(x);').has('cbrt'));
  assert.ok(names('const h = Math.hypot(a, b);').has('hypot'), 'hypot uses a scaling algorithm → NOT spec-correctly-rounded like sqrt → engine-divergent');
  // IEEE-754 exact / correctly-rounded → bit-identical cross-machine → NOT banned. (sqrt IS correctly-rounded; hypot is NOT.)
  for (const ok of ['Math.min(a,b)', 'Math.max(a,b)', 'Math.round(x)', 'Math.floor(x)', 'Math.abs(x)', 'Math.sqrt(x)', 'Math.sign(x)', 'Math.fround(x)'])
    assert.equal(findMathTranscendentals(ok).length, 0, `${ok} must NOT flag`);
});

test('findMathTranscendentals does not false-match a non-Math member or a destructured local', () => {
  assert.ok(!names('detMath.exp(x);').has('exp'), 'the det-math wrapper is not Math');
  assert.ok(!names('obj.log(x);').has('log'), 'a .log member of another object');
  assert.ok(!names('const { exp } = detMath; exp(x);').has('exp'), 'a non-Math destructured exp');
});

test('findMathTranscendentals catches computed access, global-receiver Math, and the ** operator (H1/R2 — closed bypasses)', () => {
  assert.ok(names('const y = Math["exp"](x);').has('exp'), 'computed member access');
  assert.ok(names('const y = Math[`log`](x);').has('log'), 'computed via template literal');
  assert.ok(names('const y = globalThis.Math.pow(a, b);').has('pow'), 'globalThis.Math');
  assert.ok(names('const y = self.Math.log10(x);').has('log10'), 'self.Math');
  assert.ok(names('const y = a ** b;').has('**'), '** with variable operands ≡ pow (implementation-approximated)');
  assert.ok(names('const y = Math.E ** x;').has('**'), 'Math.E ** x ≡ exp');
  assert.ok(names('const y = base ** 0.5;').has('**'), '** with a non-integer exponent');
  // clean — must NOT introduce false positives:
  assert.equal(findMathTranscendentals('const y = 2 ** 52;').length, 0, 'both operands integer literals → IEEE-exact (the live TWO52 pattern)');
  assert.equal(findMathTranscendentals('foo["exp"](x); bar.exp(y);').length, 0, "another object's computed/member exp");
  assert.equal(findMathTranscendentals('obj.Math.exp(x);').length, 0, 'a .Math property of a non-global object is not the global Math');
});

test('** allowlist is determinism-sound: bans ≥2^53 overflow, allows safe-int + BigInt (R3)', () => {
  assert.ok(names('const y = 3 ** 40;').has('**'), '3 ** 40 overflows 2^53 → rounds → engine-divergent');
  assert.ok(names('const y = 10 ** 23;').has('**'), '10 ** 23 rounds');
  assert.equal(findMathTranscendentals('const y = 2 ** 52;').length, 0, '2 ** 52 < 2^53 → exactly representable');
  assert.equal(findMathTranscendentals('const y = 3 ** 2;').length, 0, '3 ** 2 = 9, safe integer');
  assert.equal(findMathTranscendentals('const y = 2n ** 52n;').length, 0, 'BigInt ** = arbitrary-precision integer, always exact');
  assert.equal(findMathTranscendentals('const y = 3n ** 40n;').length, 0, 'BigInt ** never rounds → not a false positive');
  // R4: a BigInt-LITERAL base alone suffices — JS throws TypeError on mixed BigInt**Number, so
  // `10n ** x` computes exactly or throws, never silently rounds (the decimal.ts pow10 pattern).
  assert.equal(findMathTranscendentals('const y = 10n ** BigInt(n);').length, 0, 'BigInt-literal base with a computed BigInt exponent → exact-or-throw');
  assert.ok(names('const y = x ** 10n;').has('**'), 'a VARIABLE base stays banned — only the pinned-BigInt base carries the guarantee');
  assert.ok(names('acc **= n;').has('**='), 'compound **= is x = x ** n (variable base) → always banned (R4)');
  assert.ok(names('x **= 2;').has('**='), '**= even with an integer RHS: the LHS is a variable base, not exact');
});

test('bans web-crypto entropy (crypto.getRandomValues / randomUUID), not deterministic crypto.subtle (R3)', () => {
  assert.ok(names('crypto.getRandomValues(buf);').has('getRandomValues'), 'entropy — same hazard as Math.random');
  assert.ok(names('const id = crypto.randomUUID();').has('randomUUID'));
  assert.ok(names('globalThis.crypto.getRandomValues(b);').has('getRandomValues'), 'globalThis.crypto');
  assert.equal(findMathTranscendentals('crypto.subtle.digest("SHA-256", b);').length, 0, 'SHA-256 is deterministic → not entropy');
  assert.equal(findMathTranscendentals('foo.getRandomValues(b);').length, 0, 'getRandomValues on a non-crypto receiver');
  assert.equal(findMathTranscendentals('const crypto = seededRng; crypto.randomUUID();').length, 0, 'a local rebinding `crypto` → not the global (shadow-guarded like Math, R4)');
  assert.equal(findMathTranscendentals('function f(crypto) { return crypto.getRandomValues(b); }').length, 0, '`crypto` as a parameter → shadowed');
});

test('findMathTranscendentals: `const M = Math` alias is an accepted gap, and a shadowed/rebound Math is not a false positive (R2)', () => {
  assert.equal(findMathTranscendentals('const M = Math; M.sin(x);').length, 0, 'const M = Math; M.sin — accepted lexical gap (sound alias resolution needs scope analysis)');
  assert.equal(findMathTranscendentals('import { detLib as Math } from "./d"; Math.exp(x);').length, 0, 'Math imported as a local → not the global (no false positive)');
  assert.equal(findMathTranscendentals('function f(Math) { return Math.sin(x); }').length, 0, 'Math as a parameter → shadowed, not the global');
});

test('isDetMathTarget scopes to indicators + flux, excludes det-math + display tiers + golden generators + tests', () => {
  assert.ok(isDetMathTarget('src/indicators/lib/oscillators.ts'));
  assert.ok(isDetMathTarget('src/flux/lang/dag.ts'));
  assert.ok(!isDetMathTarget('src/indicators/lib/det-math.ts'), 'det-math itself is the sanctioned libm');
  assert.ok(!isDetMathTarget('src/indicators/lib/det-transcend.ts'), 'the AssemblyScript source');
  assert.ok(!isDetMathTarget('src/indicators/golden/oracle/gen-inputs.mjs'), 'golden-oracle fixture generator — output is a committed fixture, never replay compute (F3)');
  assert.ok(!isDetMathTarget('src/chart-render/price-scale.ts'), 'display geometry — invariant-6-exempt');
  assert.ok(!isDetMathTarget('src/core/stats-core.ts'), 'display/selfgrade — out of the authoritative scope');
  assert.ok(!isDetMathTarget('src/flux/lang/dag.test.mjs'), 'a test file');
});
