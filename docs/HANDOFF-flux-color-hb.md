# HANDOFF — #14b H-b: the generalist colour lot (WCAG + compositing). SHIPPED, sealed, NOT pushed.

**For a fresh session.** Spec = `docs/DESIGN-flux-color.md` §9 H (amended by this tranche).
Tranche design + decision log = `scratchpad/Hb-design.md`. Opening audit (proof-by-execution of
every step A→H) = `scratchpad/AUDIT-flux-color-A-H.md`.

Branch `color-hb`, cut from `73b41ab47`. **Four commits, local only — pushing needs an explicit
owner GO** (`fetch → rebase → RE-GATE ON THE REBASED BASE → FF push, explicit refspec
`HEAD:wyckoff-game-draft`, never forced).

## What shipped

`color.relLuminance` · `color.contrast` · `color.over` · `color.multiply` · `color.screen` ·
`color.overlay` — a **new `color.*` namespace**, six members, const-folded when their arguments
are constant and lowered to a **sub-graph of existing ops** otherwise.

**0 new dag op · 0 new WASM emit site · no manifest/def field** ⇒ existing packs stay
byte-identical by construction, and gate I7 (interp ≡ WASM) holds for free, as it does for `mix`.

## The three decisions, and why they are not preferences

1. **Namespace, not flat builtins.** Flat, three frontal collisions: `screen` as an ident is
   already `[ErrFirewall]` (a presentation signal — the same name would have carried two
   contradictory meanings), `over` is a contextual grammar keyword (`OverClause`,
   `flux.grammar:141`), and `contrast`/`over` are legal user `def` names today. `color.f(…)`
   **already parses** (`MemberExpr`, `flux.grammar:232`) ⇒ **the frozen grammar is never
   reopened**. Pinned by test.
2. **One law for the four compositing members** — the W3C form, straight alpha, in **sRGB**
   (CSS/canvas convention and the host GPU blend; `mix` remains the only perceptual operator,
   in OKLab). `over` is that law at blend `normal`, and two opaques degenerate to exactly
   `B(Cb,Cs)`. Both are *tested*, so the coherence is structural rather than editorial.
3. **`color` gets the `tree`-style shadow guard** on both sides (infer `nsReceiverLive` + dag
   `nsRecv`): it is a natural binding name, so a bound `color` reverts to a plain receiver.

## One pre-existing bug closed on the way

The **bare-member** path (`infer.ts`, `case 'Member'`) guarded on user TYPES but not on the ENV
binding, so `let tree = { a: 5 } in tree.a` answered *"tree.a is a function — it is missing its
arguments"* on a perfectly valid field access, while the CALL path already yielded the name.
Both paths now share `nsReceiverLive`. The unconditional-precedence lowercase namespaces
(`math`/`vec`/`stat`/`fmt`/`time`/`decimal`) are **unchanged** — verified by test.

## What the mutation catalog says, and what it refused to say

Cluster `HB-*`: **26 mutants, 26 killed, 0 invalid**, each carrying decision mordue on **both
stages** (TS const-fold twin *and* dag sub-graph) — a divergence between the two would otherwise
pass green. Scope = `src/flux/lang/color-hb.test.mjs` (`T_HB`).

Three mutants were **refused as EQUIVALENT** rather than dressed up. Each is consigned at its
site, in code:
- linearization threshold `0.04045 → 0.03928` (sRGB vs WCAG): no integer `k` with
  `10.016 < k ≤ 10.31`, so indistinguishable on any 8-bit input;
- `contrast`'s cross-ternaries → `Math.max`/`Math.min`: in **JS** `Math.max` *propagates* NaN —
  it is the **flux** `math:max` op that absorbs it (A8), which is why the sub-graph does need the
  ternary form. Two mutation rounds surfaced this and corrected the comment;
- removing `composite`'s `αo ≤ 0` guard **on the TS side only**: `0/0` → NaN, which `packRGBA`
  re-masks to 0 via `& 255`. The dag *does* need the guard (its `pack` is arithmetic). The
  catalogued mutant therefore pins the **decision** (transparent, not `na`), not the guard.

Also new and wired into `npm run check`: **`scripts/check-mutant-anchors.mjs`** — the static
anchor-integrity predicate (each `find` unique in its target, each `replace` actually mutates,
ids unique). 923 mutants in **0.15 s**, versus the ~3 h of the executed catalog. It is what
proves no co-lane desynchronised an anchor; its four failure classes were exercised on purpose.

## Gates on the final state

`typecheck` 0 · `test:flux` **2907 / 2901 pass / 0 fail** / 6 skipped · the 9 lints green ·
`mutate --only=HB-` 26/26 killed 0-invalid · the touched targets re-run green (infer 69/69,
dag 21/21 excluding the pre-existing documented `DG-guard4` gap, color-value 5/5) ·
`check-flux-docs` CLEAN · pack round-trip deterministic and byte-identical to interp on
`color.*` programmes.

Sealed **2-CLEAN per volet** on the final unchanged state. Adversarial angles that actually
paid: an **independent derivation** (premultiplied-alpha source-over — 2304 cases, 0 byte
difference), **associativity** of `over` (≤ 1 LSB, the 8-bit rounding of each stage), the
**De Morgan duality** `screen ≡ ¬multiply(¬,¬)` (it pairs two separately-written members),
exhaustive 8-bit sweeps (65 536 alpha pairs — no out-of-range channel, no non-finite), and
**cross-process** bit determinism.

## Next, on owner GO

- **H-a (1) OKLCH is unblocked** — the det-math gate stated in §9 does not exist any more:
  `atan2`/`sin`/`cos` are present *and* proven bit-exact end-to-end, `cbrt` is realised odd via
  `pow` (in production inside `mix` since step C), `asin`/`acos` are not needed. Cost: an
  `oklchOps` builder over `oklabOps` (~30 lines of sub-graph, 0 new op), 4 namespace entries,
  const-fold twins, goldens + mutants — the exact shape of step C.
- **H-a (2) palettes stays frozen** until `viz.*` exists (post-v1 pillar API). Its real gate was
  never det-math. §9/§10 have been corrected accordingly.
## Volet 5 — the WCAG thresholds as pane guides, and qualified op-meta keys (SHIPPED)

An earlier draft of this handoff claimed the blocker was *"`opMeta` keys on the called builtin
name, so it would collide with a user `def contrast`"*. **That was wrong**, and the design round
caught it by execution: `userCalls` (`dag.ts`) already excludes *every* def call from the stamp —
`def contrast(a,b)` + `plot contrast(…)` yields `opNames: null`, and that was the explicit point
of rule #7. It is recorded here because the false claim is what a next session would have
inherited.

The real defect: **`opNames` stamped the FIELD of a namespace-qualified call**, so `OP_META`'s
key space was flat while the language's name space no longer is.

| call | stamp (before) | what the bare name denotes | verdict |
|---|---|---|---|
| `math.round(x)` | `round` | the SAME op (flat `TOP_MATH` prelude, CSE-shared) | harmless |
| `vec.count(v)` | `count` | a **different** builtin (`count([1,2,3])` = `[ErrArg]`) | **ambiguous** |
| `color.contrast(a,b)` | `contrast` | **nothing** (`[ErrUnbound]`) | **names a ghost** |

So `OP_META.contrast` could not have been written correctly: the key does not name the operation,
and any future `⟨ns⟩.contrast` would have inherited it silently.

**Fix — the stamp is now the name that DENOTES the operation**: qualified `ns.f` for a namespace
member, unchanged everywhere else (bare builtin, UFCS `close.ema(20)` → `ema`, record-call field
→ the record, no stamp for defs). The namespace-receiver predicate is now a **single shared
method** (`nsReceiverName`) used by both `call()` and the stamp, so the shadow guard travels into
the stamp by construction rather than by copy — a bound `color`/`tree`/`Map` is not a namespace
for either. Lookup is **exact, with no bare fallback**: a fallback would re-open exactly the
`vec.count` ambiguity. Failure mode is therefore "meta absent" (kind default), never "meta wrong".

**Inert for every existing programme, and provably so**: `opNames` has a single consumer
(`opMetaOf`) and does **not** travel into the pack — `derivePackPresentation` carries only the
*derived* presentation. So a requalified stamp changes pack bytes only if some namespace member's
bare field name is an `OP_META` key, and none is. That property is now a **test**
(`H-b.5 MIROIR`), so it cannot expire in silence: adding `OP_META.count` while `vec.count` exists
turns it red and forces the decision.

Shipped with it: `OP_META['color.contrast'] = { refLines: [3, 4.5, 7] }` — AA large / non-text
(1.4.11), AA text (1.4.3), AAA text (1.4.6). Plotting `color.contrast(up, neutral)` now *shows*
the three accessibility thresholds as pane guides. No `claim` flag: it only bites on a `fixed`
scale and the `num` kind is auto — an inert flag is not written. `color.relLuminance` gets no
meta: there is no conventional threshold on a relative luminance, and inventing 0.5 would be
folklore.

Design round: `scratchpad/Hb5-opmeta-design.md`. Consigned out of scope: `unit.*` / `meas.*` are
intercepted before `nsRecv` and are not requalified (inert today — no `OP_META` key is a unit
name); the predicate is ready if one ever earns meta.
