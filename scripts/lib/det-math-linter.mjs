// scripts/lib/det-math-linter.mjs — the DET-MATH LAW (DESIGN-foundation.md invariant 6: cross-machine
// determinism = the replay / anti-cheat moat).
//
//   THE LAW: AUTHORITATIVE compute — the indicator kernels + the flux DAG, whose values are bit-identical
//   CROSS-MACHINE (replayed, graded, leaderboard-ranked) — must route every transcendental + entropy through
//   det-math's pinned libm-WASM, NEVER `Math.{sin,exp,log,pow,…}`, the `**` operator (implementation-approximated
//   for non-integer operands), or `Math.random`. V8 and JSC diverge ≥1 ULP on transcendentals, and random is
//   non-deterministic by definition; either silently breaks replay. The
//   kernels already comply (0 direct Math-transcendental today) — this guard keeps it true by construction, so
//   a future `Math.exp` in a kernel is a gate failure instead of a silent determinism break.
//
//   SCOPE — the det-math CONTRACT tiers ONLY: src/indicators/ + src/flux/. NOT display geometry
//   (chart-render price-scale / drawings / intro overlays, core/stats-core): invariant 6 exempts rendered
//   pixels ("per-machine tolerance, NOT cross-machine bit-identical"), so those legitimately use Math.* for
//   display coords. If a drawing's output ever becomes replay-authoritative, move that kernel to det-math.
//   NOT banned: Math.{min,max,round,floor,ceil,abs,sign,trunc,sqrt,fround} — IEEE-754 correctly-rounded or exact,
//   hence bit-identical cross-machine. (Math.hypot is NOT in this list — it is implementation-approximated like
//   pow, so it IS banned.)
import ts from 'typescript';

export const BANNED_MATH = new Set([
  // transcendentals — implementation-defined last-ULP across engines
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
  'exp', 'expm1', 'log', 'log2', 'log10', 'log1p', 'pow', 'cbrt',
  // hypot — NOT spec-correctly-rounded (unlike sqrt): engines use a scaling algorithm to dodge overflow/underflow,
  // so V8 vs JSC diverge in the last ULP (verified: hypot(π,e) ≠ sqrt(a²+b²)). Same class as pow, not sqrt.
  'hypot',
  // entropy — non-deterministic by definition; catastrophic in a replayed/graded kernel
  'random',
]);

// Is this repo-relative path an authoritative-compute module the det-math law applies to? (det-math itself +
// its AssemblyScript source are the sanctioned libm — excluded.)
export function isDetMathTarget(p) {
  if (!/\.(ts|mjs)$/.test(p) || /\.(test|spec)\.(ts|mjs)$/.test(p) || p.endsWith('.d.ts')) return false;
  if (p === 'src/indicators/lib/det-math.ts' || p === 'src/indicators/lib/det-transcend.ts') return false;
  if (p.includes('/golden/')) return false; // golden-oracle fixture GENERATORS: output is a committed fixture, never replay compute — one may legitimately use Math.random to synthesize inputs
  return p.startsWith('src/indicators/') || p.startsWith('src/flux/');
}

const GLOBAL_MATH_RECEIVERS = new Set(['globalThis', 'window', 'self', 'frames']);

// Is a global name (`Math` / `crypto`) REBOUND in this file (import / declaration / parameter / function / class of
// that name)? If so, a bare `<name>.x` may be the local, so we don't flag it (accept a miss — never a false
// positive). Rebinding a global in a kernel is out-of-convention; `globalThis.<name>` stays unambiguous regardless.
function nameIsShadowed(sf, name) {
  let shadowed = false;
  const is = (x) => x && ts.isIdentifier(x) && x.text === name;
  const walk = (n) => {
    if (shadowed) return;
    if ((ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n) || ts.isFunctionDeclaration(n) ||
         ts.isClassDeclaration(n) || ts.isImportClause(n) || ts.isImportSpecifier(n) || ts.isNamespaceImport(n)) && is(n.name)) shadowed = true;
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return shadowed;
}

// A node that resolves to the global `Math`: the bare identifier `Math` (when not shadowed in-file), or
// `globalThis|window|self|frames.Math`. A `const M = Math` ALIAS is NOT tracked — that lexical form, like the
// destructured `const {exp}=Math`, is an accepted gap (sound alias resolution needs real scope analysis; a
// name-based approximation either misses a real alias or false-flags an unrelated same-named local). The
// realistic bypass vectors — computed access and global receivers — are covered.
function isMathReceiver(node, mathShadowed) {
  if (ts.isIdentifier(node)) return node.text === 'Math' && !mathShadowed;
  return ts.isPropertyAccessExpression(node) && node.name.text === 'Math' &&
    ts.isIdentifier(node.expression) && GLOBAL_MATH_RECEIVERS.has(node.expression.text);
}

const literalKey = (n) => (n && ts.isStringLiteralLike(n)) ? n.text : undefined; // 'exp' | `exp`
const isIntLiteral = (n) => n && ts.isNumericLiteral(n) && /^\d+$/.test(n.text);  // 2, 52 — TS normalizes 0x10/2e3/2.0/1_000

// A `**` whose result is bit-identical cross-engine: a BigInt-LITERAL base (arbitrary-precision integer —
// always exact; JS THROWS TypeError on a mixed BigInt**Number, so a `10n ** x` either computes exactly or
// throws — it can never silently round, whatever `x` is: `10n ** BigInt(n)` is as deterministic as
// `10n ** 3n`), or integer Number literals whose COMPUTED power is a SAFE integer (< 2^53 → exactly
// representable, so correctly-rounded to itself). `2 ** 52` ok; `3 ** 40` / `10 ** 23` overflow 2^53 and
// round → engine-divergent, banned like Math.pow. (R3: the earlier "both integer literals" test was
// unsound for products ≥ 2^53; R4: the earlier both-BigInt-LITERALS test over-flagged `10n ** BigInt(n)` —
// exactness needs only the BASE pinned BigInt, the language guarantees the rest.)
const isExactPow = (l, r) => ts.isBigIntLiteral(l) ||
  (isIntLiteral(l) && isIntLiteral(r) && Number.isSafeInteger(Number(l.text) ** Number(r.text)));

// Non-Math ENTROPY — same replay-breaking hazard as the banned `Math.random`: web-crypto `crypto.getRandomValues` /
// `crypto.randomUUID` on a `crypto` receiver (global, or globalThis/window/self.crypto). `crypto.subtle.digest` is
// deterministic → NOT here. (Node-crypto imported bare, `import{randomBytes}`, is a narrower currently-unused gap —
// no crypto entropy exists in any authoritative kernel today.)
const BANNED_ENTROPY = new Set(['getRandomValues', 'randomUUID']);
const isCryptoReceiver = (node, cryptoShadowed) => (ts.isIdentifier(node) && node.text === 'crypto' && !cryptoShadowed) ||
  (ts.isPropertyAccessExpression(node) && node.name.text === 'crypto' && ts.isIdentifier(node.expression) && GLOBAL_MATH_RECEIVERS.has(node.expression.text));

/** Find banned transcendental + entropy reads:
 *   Math.exp(…) · Math['exp'](…) (computed literal) · globalThis/window/self/frames.Math.exp(…) · the `**` AND
 *   `**=` operators (spec-"implementation-approximated" for non-integer / ≥2^53-overflowing operands — the design
 *   bans "ni `**`" — `**` allowed only for integer/BigInt literals with a bit-exact result e.g. `2 ** 52`; `**=`
 *   always banned, its LHS is a variable) · and web-crypto entropy `crypto.getRandomValues`/`randomUUID` (both the
 *   Math and crypto receivers are shadow-guarded — a rebound local of that name is not flagged). Accepted lexical
 *   gaps (need real scope analysis): `const M = Math; M.exp`, `const {exp} = Math; exp`, a dynamic computed key
 *   `Math[k]`. OUT of det-math's remit (a separate "no-wall-clock"
 *   invariant, not a Math/entropy bypass): time sources `Date.now()`/`new Date()`/`performance.now()` in a kernel.
 *   Returns [{name, line}] (1-based line). */
export function findMathTranscendentals(src) {
  const sf = ts.createSourceFile('_detmath.ts', src, ts.ScriptTarget.Latest, /* setParentNodes */ true, ts.ScriptKind.TS);
  const mathShadowed = nameIsShadowed(sf, 'Math'), cryptoShadowed = nameIsShadowed(sf, 'crypto');
  const hits = [];
  const push = (n, name) => { const { line } = sf.getLineAndCharacterOfPosition(n.getStart(sf)); hits.push({ name, line: line + 1 }); };
  const visit = (n) => {
    if (ts.isPropertyAccessExpression(n) && isMathReceiver(n.expression, mathShadowed) && BANNED_MATH.has(n.name.text)) push(n, n.name.text);
    else if (ts.isPropertyAccessExpression(n) && isCryptoReceiver(n.expression, cryptoShadowed) && BANNED_ENTROPY.has(n.name.text)) push(n, n.name.text);
    else if (ts.isElementAccessExpression(n) && isMathReceiver(n.expression, mathShadowed)) {
      const key = literalKey(n.argumentExpression);
      if (key && BANNED_MATH.has(key)) push(n, key);
    } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskToken && !isExactPow(n.left, n.right)) push(n, '**');
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskEqualsToken) push(n, '**='); // x **= n ≡ x = x ** n — variable base, never exact → always ban
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return hits;
}
