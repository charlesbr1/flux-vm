# HANDOFF — def precedence at bare calls (flux-def-precedence)

**State: SEALED 2-CLEAN — implementation + exhaustive tests done, gates green, two
consecutive CLEAN Opus reviews on byte-identical product code.**

Branch `flux-def-precedence` (worktree `~/worktrees/flux-def-precedence`), based on
`origin/wyckoff-game-draft` @ `301d8f860`. Plan: `docs/PLAN-def-precedence.md` (D1-D13).

## What changed

- `src/flux/lang/infer.ts` — dispatch(): `this.defs` consulted BEFORE `BUILTINS` at bare
  calls (and generic UFCS falling through to dispatch). Closed exceptions: D2
  `KERNEL_FORM_NAMES` (new export: scan/stateful/window/fold/map/loop) and D4 count-1-arg.
  Dead post-BUILTINS def lookup removed (loud over silent).
- `src/flux/lang/dag.ts` — call(): def-inline block relocated from after KERNELS to right
  after the `series` interception, gated `!nsRecv` (D5); defs guards added on bare
  toDecimal/toFloat (D10), is_na/is_some (D10), CONTAINER_VERBS bare calls (D8:
  `callee.kind === 'Member' || !defs.has`).
- `src/flux/lang/def-precedence.test.mjs` — NEW, 27 tests: 4 executed divergence
  witnesses, targeted matrix (forms, keywords, count-arity, qualified, ctors, container,
  canvas, arity errors, recursion, defaults/labels), TOTALITY enumerations (every
  BUILTIN_SURFACE_NAMES bare+UFCS def-wins, exceptions == the 4 HO forms in the table;
  every CANVAS_BUILTINS; C5 = TABLE_VERBS ∪ VEC_STD ∪ CONTAINER_VERBS), seeded twin-fuzz
  (24 programs, α-rename oracle, 3-engine byte-id), sealed-UFCS probes, F userCalls
  presentation witness.

## Traps (learned on the way)

- `scan`/`stateful` are NOT in BUILTINS (early keywords like nz/series) — the totality
  enumeration's exception set is the 4 HO forms only, with a pin that scan/stateful stay
  out of the table.
- `@ tf("1h")` parses as a clock TOKEN (`ref` operand) — a def homonym never affects the
  `@` position (identical unsup with/without def). Value-position `tf(...)` follows def
  precedence.
- `input(...)` is a grammar production (InputExpr): a declared `def input` is unreachable.
- Dag `calleeNameOf` returns the FIELD for Member calls → the relocated def-inline MUST
  exclude `nsRecv` or `math.sqrt` + `def sqrt` would inline the def (infer keeps ns).
- Twin-fuzz diagnostics must be compared position-free (q-prefix shifts from/to) and
  name-normalized.
- userCall ignores extra positional args (pre-existing, both stages agree) — pinned in
  B9 (def count(a) called with 2 args applies the def), out of scope to change.

## Gates (all green at each commit)

`npm run test:flux` → 2358 tests, 0 fail (6 pre-existing slow-gate skips) ·
`npx tsc --noEmit` clean · `npm run lint:layers` clean.

## Seal log

- review 1 (Opus, read-only worktree, mutants on scratchpad copies): **CLEAN**.
  10 mutants — all named guards killed by the dedicated suite; the PRE-EXISTING
  TABLE_VERBS guard (M-D7) was only killed by the table-* suites → addressed by C5
  (test-only commit `6819f1ea6`; product md5 pins unchanged). ~28 kill-vectors, 0
  divergence. Confirmed prod gate: indicator.ts returns on infer errors BEFORE
  lowerToDag, so infer-reject/dag-would-differ asymmetries are unobservable.
- review 2 (Opus, independent full re-hunt on the final state): **CLEAN**.
  Mirror enumeration of ALL by-name interceptions at both stages — no positional hole.
  8 own mutants: M3 (drop 'scan' from KERNEL_FORM_NAMES) proven EQUIVALENT by
  fingerprint (scan is early-intercepted at both stages; entry kept as oracle +
  anti-drift sentinel); M5 (drop `userCalls.add`) survives this file but is KILLED by
  indicator.test.mjs E1b/#7 (presentation opNames stamp — real, covered elsewhere in
  test:flux). Angles all CLEAN: optimizer O0≡O3 name-agnostic post-inline; pack
  write→open→verify→rebuild deterministic round-trip under homonym defs; editor
  consumers of BUILTIN_SURFACE_NAMES are display/lint-only; maxLen follows the def
  BODY's real kernels (def sma(a,b)=ema(a,5) + sma(close,200) → maxLen 5); live≡batch
  from bar 0 (defs have no warm-up); C5 regex parser reads the full sets (sentinels on
  LAST elements).
- Product-code md5 under BOTH reviews: infer.ts `5c9d3a91b9fe9d21b0074cb20b3416b3`,
  dag.ts `2bf39d6679a29694503ad13f9f1633f3`. Test at seal: `29d7a1c2345d46c4ebe6194bdf4c354f`.

### Review-2 style notes — ALL APPLIED post-seal (deferred-audit sweep)

The three out-of-verdict notes were applied after the seal. Nature of the delta,
verifiable in one diff: (1) C5 per-chunk sink-count assert (test-only) ; (2) new test F
— `derivePackPresentation` witness making the relocated block's `userCalls.add`
self-covered in this file (def rsi/cci homonyms never inherit builtin refLines 30/50/70
/ ±100 ; non-homonym def keeps its body's kernel conventions, rule 4) ; (3) dag.ts
userCalls comment reworded (COMMENT-ONLY — the old text claimed a def name is never an
OP_META key, false under def-precedence; it is the userCalls set that protects).
Product BEHAVIOR is byte-identical to the sealed state — no executable line of infer.ts
or dag.ts changed (comment block only) ; full gates re-run green (test:flux 2386/0,
tsc, layers). Post-notes pins: infer.ts `5c9d3a91b9fe9d21b0074cb20b3416b3` (unchanged),
dag.ts `e0ac4b1957aedfb9d9c10346bcf66846` (comment-only delta from sealed `2bf39d66…`), test `6780f6100c5016236566a4f04feda504` (adds C5 assert + test F).

## Post-seal

Merged `origin/wyckoff-game-draft` into the branch (additive resolution), full gates
re-run post-merge, branch + `wyckoff-game-draft` pushed. No merge to `main`, no deploy
(owner's call).

## Follow-up slice — flux-def-arity (D14/D15): SEALED 2-CLEAN

Owner-ratified follow-up (branch `flux-def-arity`): **D14 strict def arity** (call-side:
unknown label / repeated label / positional surplus / orphan positional; decl-side:
duplicated parameter names — binding model unchanged, only non-consumption errors) at
both stages (infer userCall + mirror unsup at the dag def-inline), and **D15 forced-dag
belts** (bare `scan` arity ≠ 2, bare 1-arg `count` → named unsup; Member/UFCS routes
untouched). Tests: def-precedence G1-G6 + H1-H2, B9 replaced BY DESIGN, table-groupby
S5 §7d witness updated (direct def error listing ITS params + positive conforming pin).

Seal log:
- review 1: CLEAN — completeness proof of the non-consumption family, 16 mutants
  (13 killed, 3 coverage-equivalent), 13 kill-vectors. Its notes were APPLIED
  (D14-décl + the two coverage pins) → streak reset.
- review 2 (fresh state): CLEAN — independent completeness re-proof, pre-fix vs
  post-fix executed comparison, D15 overlap analysis (scan is the ONLY kernel form in
  VEC_STD; count the only vec-occupancy builtin → class closed), 13 mutants
  (10 killed, 3 proven equivalent), 80+ kill-vectors.
- review 3 (same state): CLEAN — 300 seeded fuzz programs (triple oracle: independent
  arity oracle ⟺ infer decision, byte-id 3 engines + α-twin on accepts, clean 2-stage
  reject otherwise), adversarial pass on the equivalent mutants (non-equivalence proven
  unconstructible: D14 spans are UX-only — editor quick-fixes only consume
  ErrUnbound/ErrField spans, squiggle clamps), editor span probe (11 programs, all
  spans valid and token-precise), single-call-site proof (userCall infer:3698-only,
  def-inline dag:8538-only; draw.ts classify paths are cosmetic-only).
- Seal pins (identical under reviews 2 AND 3): infer.ts
  `211adc0cfcdec492b5003c61c140bb1b`, dag.ts `de55110449f7ac1ae6f27b6ff069f18c`,
  def-precedence.test.mjs `28646c5902f2b4aa9e4e158853d5791c`, table-groupby.test.mjs
  `c59166978c7871ddfce867586120633d`.
- Gates at seal: test:flux 2397/0 fail · tsc clean · lint:layers clean.

Style notes from reviews 2-3, NOT applied (cosmetic; pins preserved; owner's call):
- badLabel message on an already-rejected duplicated-params def lists the duplicate
  (« paramètres : a, a »).
- D14 spans are asserted nowhere (message text only) — an assert in G1/G3/G5 would
  freeze them; low value (spans proven token-precise and structurally derived).
- A malformed never-called def is infer-rejected (decl pass) but not seen by a forced
  dag (never inlined — dead code); belt semantics, documented, unobservable in prod.

Known adjacent pre-existing hole, OUT of this slice's scope (owner to decide a future
slice): **applySig (builtins) swallows unknown labels** — `sma(close, zz: 9)` compiles
with zero diagnostics. Same family as D14's badLabel but on the central builtin
signature template (133 builtins + namespaces).

## Slice 3 — flux-arg-labels (D16 label gate + D17 sigs-never-lie): implementation DONE, seal pending

D16: labeled arguments only where consumed (entry gate both stages, LABEL_POLICED_NS
for the CALCUL pillar, helpers on def-winning container routes; the bollinger
`mult: 3` position-slip witness). D17: mechanical sig⇔lowering inventory; registry
defaults wired at the dag (ema/sma/wma 20, smma 7, dema/tema 9, hma 16, rsi 14,
cci 20, bollinger/bbw/bbPctB 20 — L2 proves 12 minimal≡explicit twins byte-id);
no-SSOT periods now required at infer (stdev/change/highest/lowest/sum/avg); vwap
phantom anchor removed (sig+doc). Executable invariant: test L (closed bidirectional
UNLOWERED list). Golden-lock + corpus golden + M-doc updated per their own protocols.

Owner backlog surfaced by D17 (explicit, no longer silent):
- 11 typed-but-unlowered builtins (avg, barssince, count(2-arg kernel), cumSince,
  falling, rising, in_session, norm, pivot_high, pivot_low, valuewhen) + str — each
  needs a kernel/lowering decision (implement or deprecate).
- anchored-vwap (the removed SIGNAL anchor) if wanted someday.
- defaults for stdev/change/highest/lowest/sum if the owner wants optionality there
  (would need ratified canonical values first).

Post-review-1 (DIRTY, F1 opt/mat label-swallow + F2 vacuous L2) both fixed; review 2
CLEAN. Self-hunt after review 2 found D17bis: maxLen ignored the wired period defaults
(`plot ema(close)` declared maxLen 0 in the manifest while the lowering runs a 20-window
— the pack loader-gate nMax ≥ maxLen under-estimated). Fixed: PERIOD_DEFAULTS moved to
infer.ts (single SSOT, dag imports it), applySig counts the default into maxLen when the
period arg is absent, test L3 pins maxLen(minimal) ≡ maxLen(explicit) ≡ registry value
for every entry.

**Inherited hole surfaced (NOT this campaign's regression — owner backlog D18):** the
PRE-EXISTING lowering defaults hard-coded per composition (mfi 14, atr 14, williamsR,
chopZone 34, aroon 25, fiftyTwoWeek 365(!), macd 12/26/9, kdj, ichimoku 9/26/52,
stochRsi, alma, fisher, eom, chaikinOscillator, klingerOscillator, connorsRsi, kama,
hammingMa, mcginleyDynamic, superTrend, parabolicSar…) have the SAME maxLen hole
(`plot mfi()` → maxLen 0 today, window 14; fiftyTwoWeek → 365). Fixing them = migrating
each hard-coded default into PERIOD_DEFAULTS-style shared tables (multi-arg for
macd/kdj/ichimoku) + the same L2/L3-style enumeration — a full slice of its own
(D18 candidate), untouched here to keep this seal's surface reviewable.

Gates at this state: test:flux green (0 fail; count grows with the suite — review-7
NOTE-1: no exact-count pins in prose) · tsc clean · lint:layers clean.

### Slice 3 seal log — SEALED 2-CLEAN (reviews 6 AND 7 CLEAN on identical pins)

Seven sequential Opus reviews; every DIRTY caught a real MED bug, each fixed
immediately with kill-vector tests, streak reset each time:
- R1 DIRTY: F1 opt/mat swallowed labels (executed silent SLIP: gradDesc lr:/maxIter:
  reordered gave different results, both accepted) + F2 vacuous L2 (N=6 < warm-up →
  NaN≡NaN; ema→21 survived the whole suite). Fixed: policedLabels name-at-position
  (OPT/MAT_ARG_NAMES exported, dag mirror) ; L2 48 bars + finite-last-bar guard +
  direct registry assert.
- R2 CLEAN. Self-hunt then found D17bis: maxLen ignored wired defaults (ema(close) →
  manifest maxLen 0 vs real window 20; pack loader-gate under-estimated). Fixed:
  PERIOD_DEFAULTS single SSOT in infer.ts (dag imports), applySig tracks the default,
  test L3. Streak reset.
- R3 CLEAN (validated down to the real pack manifest + loader-gate; latent unreachable
  note: default not nMax-bounded — no target < 10 000 exists).
- R4 DIRTY: F1-r4 — the D16 gate's nsQual DUPLICATED the namespace classification
  without shadowing guards → `Map = close` + `Map.g(b: 5)` (UFCS of a def) falsely
  rejected at infer while the dag accepted: valid program dead in prod. Fixed:
  nsReceiverLive(name, env) extracted as THE single classification (routing + gate),
  geomStd belt, K7 pin, direct registry lookup.
- R5 DIRTY: F-r5 — the dag's 5 container-ctor interceptions (Tree.node/unfold,
  Deque.of, Set.of, Map.of, X.empty) carried the variant guard but MISSED the env
  guard → for the 9 REAL ctor fields, `def empty(a,b)` + `Map = close` +
  `Map.empty(b: 5)` type-checked then died at lowering. Fixed: `!env.has(receiver)`
  on the 5 interceptions (mirror of nsRecv/nsReceiverLive); K6 hardened to 14
  (ns, field) pairs incl. all 9 real ctor fields + D5 control (LIVE ctor still wins
  over a def homonym) + meas control; K8 (geomStd belt + variant-ctor of a table-verb).
- R6 CLEAN (full ctor matrix via sourceToDag, 24k+ seeded fuzz programs with triple
  oracle, the 5 guards mutated one by one).
- R7 CLEAN (as-built doc line-check, 200-bar live≡wasm≡batch incl. replay, budget/cost,
  message-space uniqueness, 3-slice cartesian program).
Recurring root cause across F1-r4/F-r5: a classification DUPLICATED instead of shared —
the fixes each extracted ONE source of truth (nsReceiverLive, PERIOD_DEFAULTS,
OPT/MAT_ARG_NAMES).

Seal pins (identical under R6 AND R7): infer.ts `e14f6b6005c482e1079ec955795fbb07`,
dag.ts `b5b909f0be1acdf1519a8a233c52ce81`, def-precedence.test.mjs
`817da23a1f75ff61b8dd772068f64243`, infer.test.mjs `855e0967701e3061fe528e04c1343fad`,
doc-data.ts `93b127c0520be5102ead324cb61e24dd`, 23-app.diag.json
`33641b91eb3758962c5ce67fb01e8e27`.

Review 6-7 style notes, NOT applied (cosmetic; owner's call):
- K8's geom vector could use valid points ({x,y} records) so the belt is the sole
  possible reject; K8 already has teeth (kills the belt-neutralizing mutant).
- econStd/layoutStd could carry an explicit policedLabelsStd belt like geomStd for a
  precise forced-dag message (both are proven safe today — infer gates, poison cascade).
- M8-r6 equivalence documented: the geom belt's early-return is UX-only (the unsup
  side-effect rejects regardless).

Owner backlog consolidated (surfaced by this campaign, all documented above):
D18 inherited maxLen holes (mfi/atr/fiftyTwoWeek 365…), D17 UNLOWERED builtins
(count-2-arg/avg/… — clean compile failures, reachable bare), opt.* under-arity THROW
at forced-dag (pre-existing, prod-unreachable), anchored-vwap, optional defaults for
stdev/change/highest/lowest/sum (needs ratified canonical values).

**Push pending: the git server (ancien serveur Git) filesystem went READ-ONLY mid-campaign (BTRFS
corruption, 14k+ csum errors — owner notified with dmesg evidence; no server-side
repair attempted). All work is committed locally on `flux-arg-labels`; safety bundle
at ~/backups/. Merge into wyckoff-game-draft prepared locally; push both refs once the
server is restored.**
