# HANDOFF — Flux P1 as-built (types spine): derived decisions & review trail

> Traceability home for the P1 implementation (`flux/lang/`): every deliberate, ADDITIVE
> deviation or precision derived while implementing the frozen spec (`DESIGN-flux-lang.md`
> §3.2/§4.1/§4.2), plus the review-loop trail. The spec stays clean (no changelog language
> there); THIS file carries the why. Freeze untouched — everything below is additive.

## Derived decisions (each forced by implementation, documented at the code site too)

1. **`quantity`-erasure is F64/machine-only** (`kinds.ts` leq/join). Forced by LUB
   uniqueness: if `decimal price ≤ quantity`, `quantity` would upper-bound the `[ErrRepr]`
   pairs whose join the spec freezes at `⊤` («l'arête tags ≠ est énumérée, l'unicité LUB/GLB
   tient», §3.2.2). Proven by the exhaustive law suite (kinds.test.mjs).
2. **An exact P¹ result of ×/÷ is the `price` POINT** (`kinds.ts` dimResult). Forced by the
   frozen A2 line `pv÷volume→price`; `level÷ratio` keeps `level` (returns its operand, never
   routes through dimResult).
3. **The machine/calendar tag lives on VECTORS only** (`kinds.ts` addClass). Forced by A10:
   `t+period` and `t+duration` are both legal `pt(T)+vec(T)→pt(T)`; only `duration⊕period`
   (vector⊕vector) is `[ErrRepr]`. An instant result carries the canonical tag.
4. **`input` is never const** (`infer.ts` [Input]): its value is runtime-adjustable, so
   `cv` stays unset; only a declared range sets `cvMax` (§3.2.4c allocates the range hi).
   **Memory CAPACITY params** (window/vec.fill/vec.range/loop — spec `0<N≤N_max`) demand a
   bound; **kernel LENGTH params** (ma/osc lens) are registry params, an unbounded input is
   fine (≤ N_max when known).
5. **`stdev = δ(α)`** (dispersion carries the difference dimension: price→level per the
   catalog's volatility line; osc→centred envelope) — keeps `zscore(rsi)` sound (`ratio`).
6. **`scan` accumulator ρ = join(seed, body)** via the branch-join channels (the Model
   fixpoint of §3.2.9 C is the general case; one pass converges).
7. **`%` modulo — U4 entériné “gardé”, règle dérivée du substrat affine** : opérandes de
   MÊME dimension exigés (sinon `[ErrDim]`), résultat = **δ(gauche)** (un reste est un
   déplacement : `price % level → level`, spine → num-role) ; `lit % lit → lit`. Aucun
   kernel ne l'utilise ; la règle est la lecture minimale cohérente avec `±`.
8. **U3 entériné : `RATE → dim T⁻¹`** (num·T⁻¹ par loi de groupe). `PX` reste `num` — le
   tag d'espace `@px` arrive avec le plan CANVAS (P3), où l'espace écran existe.
9. **`presentable(lit) = true`** : hors de la liste gelée §3.2.3 mais forcé par le
   lit-polymorphisme (`lit ≤safe` tout scalaire traçable) — `plot 42` trace la constante.
10. **Prose spec corrigée `Na` → `na`** (3×, §3.2.3 [Match] / §3.2.5 / §4.6.4 assert) : la
    grammaire gelée §4.1.2 réserve `na` minuscule ; `Na` majuscule est un IDENT (binding).
    Correction d'orthographe interne, zéro mécanisme.

## P1 scope lines (documented, additive — NOT omissions)

- Asset tags (A9/§8.5) land with `series()` support (mono-asset default: the ± / cmp tag
  gates are vacuous today).
- ~~CANVAS/TRANSITION/APP statements type their embedded expressions permissively (full plane
  checking = P3 / plan APP).~~ **SUPERSÉDÉ (P3-T1, 2026-07-15, `b19ce2fab`)** : le plan CANVAS
  est désormais ENTIÈREMENT vérifié — schémas de props clos par primitive (`canvas.ts`, source
  unique typage⇄lowering), règle kind→axe des coordonnées + espaces + ancre `±Npx` const (§4.5),
  générateurs canvas-only (le pare-feu §3.2.5 a sa pleine surface dans les DEUX sens : générateur
  lu en ANALYSE = `[ErrFirewall]` au site ; sink d'ANALYSE sous un événement de présentation =
  `[ErrFirewall]`), budgets de scène const-foldés `[ErrSceneBudget]` (display §7.3), chemins
  tween/set `self.*`. `repeat` est une compréhension POLY-PLAN (le ruban 8-EMA §15 met des
  `plot` sous repeat — T2 les dé-roule). TRANSITION (morph/focus/replay → P4) et APP (post-v1)
  restent permissifs, comme prévu.
- Causality beyond `[Delay]` (scan cycles, `@`-resample legality) and the A13 liveness plan
  need the DAG IR → P2 lowering.
- `[WarnBoundsØ]`/`[WarnNaNChain]` need meet-site/NaN-flow analysis → with maybe-na (below).
- `[ErrLen]` (§223 taxonomy) has NO live emission site — INTENTIONAL, not a gap. Its trigger ([Window]
  « longueurs DÉCLARÉES incompatibles ») is subsumed by capacity widening (`vec[k] ≤safe vec[N]`, §193
  « le plus court s'élargit vers le plus grand ») ⇒ effectively unreachable. Vestigial/reserved code; it
  would re-activate only under a future strict-length mode that restricts widening. Certif #13 (2026-07-15):
  `grep ErrLen src/flux` = 0 code hits, doc-only — verified, not to be "fixed" by forcing an unreachable path.
- Diagnostic `docLink` (§17) waits for the first doc pages (P6 continuous discipline).

## Review loop (user directive: passes until perfect; target 2 consecutive CLEAN)

| Pass | Verdict | Fixed in |
|---|---|---|
| 1 | 9 findings (0 blocking, 4 important) — plot double-diag, WarnAffine at normalized forms, nz bypassing ErrRepr/WarnBranchDim, variant leq/meet missing (+POP families), cmpOrd signal special-case, cap 0<N, delay const-nat, α-lit widening, lit-decimal laundering | `214c4588` |
| self | na-shortcut confined to arithmetic (`close==na` kinds signal) + UFCS test | `bab538c0` |
| 2 | 7 findings (1 important) — HO combinators read the wrong vals index (map/fold/loop/scan), topK keyFn, WarnAffine once-per-root, `2·high` bypassing [Affine], ⊥ at sinks/α, cvMax through +/× | `a61b3115` |
| 3 | 3 findings + 1 nit — unary Neg not negating osc bounds (metamorphic −x ≡ 0−x), WarnLit/WarnTop missing, maxNodes budget unwired + lowering totality, 0−pt λ sign | `cb55e4b4` |
| 4 | 2 findings (1 important) — unary Neg never VALIDATES its operand (reject side of −x≡0−x), cap gates value not KIND | `8f18116d` (batch: + %=δ(left), RATE→T⁻¹, maybeNa+[Match], U7/U8 firewall (canvasDepth), DefStmt.doc, unescape, DEC sci, FUZZ F1) |
| 5 | 3 findings (1 important) — maybeNa mis-threaded through na-remedies (nz/?? get 'rhs' mode; [At] carries provenance), poison dropped by applySig, over-broad unescape | `4eeb89d5` |
| 6 | 1 finding (important) — `plot … as z` phantom alias (golden-BLESSED for 5 passes; oracle hardened: per-file diagnostic goldens) | `63d4b723` |
| 7 | 2 findings — `[At]` drops `poison` (sole unguarded eliminator; its cascade artifact was GOLDEN-BLESSED in diag/05 — the pass-6 lesson recurring), foreign nullary ctor arm silently accepted (asymmetric with the payload path) | `3f5323ad` |
| 8 | 3 findings (1 high) — the FULL flag-threading MATRIX (25 synthExpr cases × 5 Synth attrs) swept the recurring class: record eliminators (Proj/destructure/With) dropped `maybeNa` (unsound: match accepted without na-arm on slotmap-projected variants), scalar-delay ignored a poisoned index, ListLit joined poisoned elements (its cascade artifact was golden-blessed in diag/23 — third recurrence). Class CLOSED by construction + 2 boundaries adjudicated deliberate (below) | `810fefa1` |
| 9 | 1 finding (high) — fold/loop/vec.fold drop `maybeNa` on a VARIANT result (applySig's return path was OUTSIDE the pass-8 matrix scope, which covered synthExpr cases only; scan was already sound via joinBranches — the asymmetry revealed it). Coverage audit: 10/10 prior fixes have biting tests (one proven by real regression); 1 soft assert hardened | `b62d3153` |
| 10 | 1 finding (high) — maybeNa dropped when carried THROUGH a record (introducer-side dual of passes 8/9: RecordLit field values, With new-field values, applySig record results; the vec path was already rescued by [Index]'s conservative re-add). Fixed with the ADJUDICATED whole-record over-approximation (below). The na-provenance triangle is now closed on all sides: sources (5/7) → eliminators (8) → HO returns (9) → introducers (10) | `64c9d6f2` |
| 11 | 1 finding (low) — applySig's param CHECKS emitted the error but discarded the poison: an α-family with a valid-but-wrong-kind arg (or bad arity/cap) returned a NON-poisoned ⊤ that re-diagnosed downstream (misleading WarnTop, cascading ErrPlot, 3-message chains). Completes the pass-5 anti-cascade intent (only the already-poison subcase was covered). Triangle held under 8 deep composition probes; diagnostics UX judged 11/12 excellent, 0 misleading (quick-fix added to the cap>N_max message) | `5df6659b` |
| 12 | 1 finding (low) — duplicate labels not enforced (frozen [RecordLit]/[VariantDecl] « étiquettes distinctes ») with one actively-misleading case: `variant P {C(price)|C(level)}` overwrote ctor C, wrongly rejecting a valid `C(close)`. Enforced at all 5 label sites (named/inline variant+record decls, RecordLit, With), FIRST-WINS after the single root diagnostic. Determinism: byte-identical across 3 processes × 11 programs; reorder/comment/CRLF/unicode inert. Diagnostics/summary API notes for P2 recorded below | `600991c1` |
| 13 | **CLEAN (1/2)** — well-formedness class swept exhaustively (13 named-construct cases: all benign/deterministic/sound notes, none violates a frozen rule — enforcing beyond the 5 frozen label sites would invent spec); 10 realistic strategies type EXACTLY as hand-computed (the one "divergence" was the reviewer's own wrong prediction, conforming to the frozen affine substrate); free sweep 10/10. One honest OUT-OF-SCOPE P0 note: Tier-1 keyword as member FIELD (`x = P.on`) left the line TERM-pending, swallowing the next statement — fixed immediately (fix-now rule) in tokens.ts (`.`-guard before the PENDING_WORDS verdict), P1 scope untouched | fix P0: `0a966bb5` |
| 14 | **CLEAN (2/2) — LOOP CLOSED, P1 DONE.** 36-keyword-as-field matrix: swallow bug fully closed; 54 probes over the 5 most complex mechanisms (α-join, joinBranches×flags, C33 alias subst, match exhaustivity, firewall call-site plane) all hand-verified; suite audit: no non-biting assertion among the 94; determinism ×3 byte-identical. One divergence disclosed and adjudicated BENIGN (below) | — |

Recurrent transcription gotchas (for future steps): keyword leaves & comments ARE Lezer tree
nodes (never slice source positionally — landmarks + comment-masked gapScan); TS strip-only
forbids parameter properties and value-imports of types; external tokenizers must OWN their
newline consumption (`newlineSkip`); string contents count as line-significant for the
newline pending-rule.

## U7/U8 — host-refs table, FROZEN (the spec labels this a P0 deliverable, §4.1.5)

| ref | kind | plane |
|---|---|---|
| `close open high low hl2 hlc3 ohlc4` | `price` | ANALYSE (sources, [Src]) |
| `volume` | `volume` | ANALYSE |
| `time` | `time` | ANALYSE |
| `bar.i` | `barindex` | ANALYSE (ordinal position) |
| `up` / `down` | `color` | présentation (consommés par color/mark) |
| `bar.isLast` / `chart.lastBar` | `signal` / `barindex` | **CANVAS-only, FIREWALLED** — lus depuis l'ANALYSE ⇒ `[ErrFirewall]` (§3.2.5 ; E1 escape-hatch) |
| `self.opacity` (et famille `self.*`) | `num` | **CANVAS-only, FIREWALLED** (propriétés de la primitive hôte) |
| `pane`, `screen`, `hover` | — | **présentation non-déterministe, FIREWALLED** (§3.2.5) |

Implementation: ANALYSE-plane refs live in `HOST_REFS`; the firewalled rows land as a
`HOST_REFS_CANVAS` table whose ANALYSE-side read raises `[ErrFirewall]` — the channel's
first real trigger (post-pass-4 batch).

## P0 deferred items (surfaced 2026-07-02, all scheduled in the post-pass-4 batch)

1. pre-generated parser artifact (grammar build costs 27-70 s/test process; keep the
   0-conflict gate alive: CI rebuilds from source and asserts artifact freshness);
2. `DefStmt.doc` attachment (DocComment is a skipped node, never attached — doc-as-data
   §10.5 needs it);
3. parser FUZZ suite (F1 gate: total parser — accept-one-tree or reject-clean; seeded RNG);
4. interpolation fragment unescaping (`\{`/`\}` cross the lowering escaped);
5. DEC scale for sci-notation literals (`1.5e3d` → scale 0 today).

## Spec-internal tensions — FIXED in prose (same class as `Na`→`na`: examples vs the
## spec's own frozen normative; zero mechanism changed)

- §4.4 `m = macd(close); plot m - ema(m,9)` → projects the line (`m.macd`), macd being a
  RECORD per the frozen §4.2 (+ the two §10 inlay-hint examples showing `macd ⟦level⟧`).
- §4.4 `time + months(3)` → `time + time.months(3)` (A10 places the period ctors at `time.*`).
- `Na` → `na` (3×, commit be364999).

## Deliberate Synth-flag boundaries (pass-8 matrix adjudication — flags are NOT in Kind)

- **poison into structural fields** (RecordLit/ctorCall): a poisoned payload becomes a plain-⊤
  field — poisoning the whole record would poison valid SIBLINGS and break the typable cone
  (§3.2.9 F). `m = {a: unknownIdent, b: close}` keeps `m.b` usable; `m.a` re-diagnoses once.
- **[WarnAffine] coverage** stops at non-transparent boundaries (if-branches, call-args,
  record fields, list elems): the KIND stays correct (`quantity`) everywhere — only the
  warning's reach is bounded. Let/[At] carry the Σλ; the rest absorb it.

- **whole-record `maybeNa` (pass-10)**: a record built from (or updated with) a maybe-na
  field value is flagged AS A WHOLE — projecting a SAFE sibling field then also demands the
  na-arm (over-demand, cheap to satisfy, zero unsoundness). Per-field provenance would put
  flags into `Kind` (violates this section's principle) or grow a parallel Synth map; the
  PRECISE per-field na-flow lands with the P2 DAG analysis (same scope line as
  WarnNaNChain). Encoded in the pass-10 regression test.

## P2 API notes (pass-12 audit of the checker's output surface — extensions, NOT P1 gaps)

- `InferResult = { diagnostics, summary }`; `topBinds` is private. P2's DAG lowering will
  want per-bind kinds surfaced (a structured `Map<string, Kind>` or per-node annotation).
- `summary` is a golden-oriented string surface (lossy: non-plot sinks carry no kind,
  multi-sink lines collapse, destructures show the whole record). P2 defines its own
  structured node→kind map when the DAG IR lands; do NOT grow the string format.

- **bare inverted-point warning seam (pass-14, adjudicated benign)**: `-close` and
  `0 - close` stay `price` (frozen [Add] lit±x→x) while `(-1) * close` degrades to
  `quantity`+WarnAffine (frozen [Affine] point-scaling) — the emergent seam of two frozen
  rules. All three spellings carry λ=−1 and COMPOSE identically (`−close+open → level`
  proven for each); discrepancy is warning-only on a bare inverted point, never unsound.

## P0 dedicated loop (#9, post-#8 — same rigor as P1; CLOSED 2026-07-02)

| Pass | Verdict | Fixed in |
|---|---|---|
| 1 | 1 finding (low) — the machine-check « continuators = complement of ⋃FIRST(item) » over the 9 list contexts found its one leak: `.`+digit classed continuator while `.5` is a NUMBER item-head (`x⏎.5` fused into a broken MemberExpr). EBNF ~90 productions faithful; #8 language identical (15 mixed + 8 hostile rejects); freshness gate proven honest; rejects 6/6 | `8ceddf90` |
| 2 | 1 finding (low) — ATOMIC strings (+clock-operand/labels) not unescaped while interp frags were (P1 pass-5) — `"\{"` carried `\{`; a literal `{` can only be written escaped. One `unescapeStr` helper, 3 sites. Strings/interp (3-level nesting), CapRef canShift, recovery 20+8000 fuzz, statelessness: all CLEAN | `ce33de50` |
| 3 | **CLEAN (1/2)** — C1-C35 exercised one by one (35/35 normative choice; C10 `x@(y)`→ref adjudicated sound-and-lenient), lowering of all ~60 AST forms with EXACT spans, §4.5 gate checked textually (only round-trip-via-formatter deferred — §10.1 editor deliverable). Defense-in-depth applied: corpus 32 blesses the Arrow node (was the one unblessed shape) | `aecd0919` |
| 4 | **CLEAN (2/2) — P0 LOOP CLOSED.** Tokenizer ×4 cross-interactions (TERM×strings×comments×parens, composite munch, interp×depth, CapRef), suite audit (55 parser tests all bite; 2 dead cosmetic lines removed after), 17 000 token-mutation fuzz (3 fresh seeds): 0 throw, accepted cases → well-formed ASTs (spans in-bounds). Tier-0 keyword-as-field errors clean WITHOUT swallowing (pass-13 guard generalizes) | — |

## P2 step-1 review loop (DAG IR, dag.ts — same protocol)

| Pass | Verdict | Fixed in |
|---|---|---|
| 1 | 5 findings (2 high) — def inlining ignored argument LABELS (sub(b:10,a:3) bound positionally → wrong graph); CSE fused DISTINCT input() UI knobs (input carries per-occurrence identity → NEVER hash-consed); const CSE key via JSON.stringify collapsed NaN/±Inf/−0 (na silently became +Inf — bit-exact key now); math min/max/clamp tagged propagate vs frozen A8 absorb; dead out-of-tranche code nulled the DAG (const-if now folds BEFORE lowering branches; unsupported entries of never-consumed failed binds dropped). +2 obs: real post-inlining budget now exercised (AST proxy passes, DAG rejects); prog.lowerOverflow honored | `1aaa3b7d` |
| 2 | 3 findings (1 high) — A13 memory plan read state cells through PRE-DCE array with POST-DCE ids (any dead bind shifted allocations — SMA-200 got 3 cells; the sibling `hi` path read correctly, asymmetry was the tell); failed RE-bind left the stale value in env (out-of-tranche vec silently traced the old ema, sink stamped vec-on-ema-data); assert sink dropped its spec-mandated failure message + silently ignored `at` (now unsupported, never silent). +Contract notes acted: const kernel LEN validated integer 0<n≤N_max (fractional stateCells = malformed allocation); sink-root nodes now carry their kind; knob identity = NODE ID not span (def-inlined inputs share spans — D2 must key by id); folded-branch sink kind = pre-fold join (P3 note) | `688a2116` |
| 3 | **CLEAN (1/2)** — memplan independently recomputed over 35 programs (valueSlots == exact peak-of-live, 0 live-pair slot clash), determinism ×3 in-process + ×2 fresh-process (sha256), totality (1200 chained defs → clean ErrTotal). Arity divergence ADJUDICATED: dag's minArgs:2 is spec-correct (§10.1 l.970 length REQUIRED; infer's opt:true lax but frozen) — LOAD-BEARING CONTRACT: the caller MUST gate on infer.diagnostics before consuming the DAG (lowerToDag is not an arity oracle). Dep-order contracts frozen for step-2: select=[cond,then,else], nz=[x,dflt], macd/cum empty paramDeps = interpreter supplies registry defaults | — |
| 4 | 2 findings (1 high) — DELAY DEPTH UNBOUNDED: `close[999999999]` accepted with an 8 GB ring and 0 diagnostics (§3.2.7 violated; the ONLY unbounded buffer — input-hi and kernel-len were gated; missed by every prior pass incl. P1's [Delay]) → bounded at the ROOT (infer [Delay] n ≤ N_MAX → ErrTotal) + defensive DAG mirror; destructure failed-bind over-rejected vs ident parity → failedBinds extended to field names (consume ONE → causes surface once). Weak test hardened: totality test now structurally validates non-null dags (the recurring doesNotThrow lesson). WASM-lowerability notes recorded (cmp/min-max/logic na-semantics all carried by naClass; f64.min/max natively NaN-propagate ⇒ absorbing wrappers at step 3-4; % = fmod-det). Fuzz 720 cases: 0 throw, all structural invariants held | `2e47d448` |
| 5 | 1 finding (high) — EXPONENTIAL def-inlining OOMed the COMPILER (2^depth nodes/cse built BEFORE the post-DCE budget; depth-22 = fatal OOM exit 134 on an infer-accepted program — falsifies pass-4 'only unbounded buffer'). Fixed: construction ceiling in node() (MAX_NODES×64 → RangeError → existing net → clean ErrTotal). Aggregate stateCells = step-2/3 contract note (bounded by maxNodes×N_max, conforms to frozen bound). Buffer table: every other source bounded. Idempotence 6 all-star programs byte-identical | `7412e6c2` |
| 7 | **CLEAN (2/2) — STEP 4 CLOSED.** All 3 pass-6 adjudications re-proven by execution (heterogeneous lossless byte-checked; paneScale matrix; a11y find≡[0] — no plottable none-first sink constructible); as-built commits 5/5 real; baselines all exact; 40 fresh fuzz 0-divergence + 40 garbage 0-throw; macd≡native independently confirmed. 1 cosmetic disclosure fixed POST-closure with the 2 hardening witnesses: mixed-osc thresholds no longer leak into an overlay def's description (1-word gate) |
| 6 | **CLEAN (1/2)** — 2800 fuzz cases (4 generators) 0 defect, every fix has a biting test, A13 independently re-verified. 2 non-blocking disclosures FIXED same-day (`3230e449`): input RANGE validated at the infer ROOT (§3.2.4c — inverted range / default-out-of-range = ErrArg; was a silent A13 under-allocation path) + DAG belt max(def,hi); dep-order contracts PINNED by distinct-operand assertions (a then↔else swap now fails the suite) | `3230e449` |
| 7 | **CLEAN (2/2) — STEP 1 CLOSED.** Hardenings counter-verified (spans, undefined paths, cvMax inert), 300-case input-targeted fuzz (infer error ⟺ malformed 150/150; cells==max(hi,def) invariant), root validation protects ALL consumers. LOW pre-existing disclosure (fractional hi → fractional cells) fixed at closure (ceil). Interpreter (step 2) builds on pinned contracts | — |

## P2 step-2 review loop (interpreter, interp.ts + interp-live.ts — same protocol)

| Pass | Verdict | Fixed in |
|---|---|---|
| 1 | 5 findings (1 maj) — hole predicate was NaN-only vs the natives' !isFinite (±Inf carried FOREVER through ema/sma while natives recover; rsi was the one faithful port, proving the drift unintended; ROOT of the live≢batch-on-Inf divergence); kSma/kSum lacked the native rollingSum RE-ANCHOR (ported exactly, batch + live steppers — anchor every `period` bars, chronological recompute); live proj was positional (a/b/c) → by FIELD NAME (robust to future record kernels); CROSS-FILE: bollinger field spelling `basis` vs the FROZEN §4.2 `{upper,middle,lower}` (infer was right — dag/interp renamed) + `mult` was dead (infer sig lacked the 3rd arg → added optional; dag freeParams exempts multipliers from the integer-length check; mult=2.5 live≡batch proven) | `de6e2519` |
| 2 | **CLEAN (1/2)** — kSma batch ≡ native rollingSum/period BYTE-EXACT over 10k bars at 1e9 magnitude (the re-anchor port is bit-perfect); live anchor cadence in lockstep through holes/boundaries (5+ probes); 90 program×hostile-dataset combos byte-identical; fixes proven BITING by mutation (hole-predicate reveal poisons ema@10; naive sum drifts on 9318/9950 values). Spec-hygiene note FIXED same-day: A8 prose said highest/lowest absorb — precised to the native I6 convention (window reducers propagate, `highest(na)=na`; pointwise max/min/nz absorb) | — |
| 3 | **CLEAN (2/2) — STEP 2 CLOSED** (600 fuzz, sha256 cross-process, mutation-adequacy, tolerance-margin ×250-7M proven) | — |

## P2 step-3 review loop (det-math full set + sink-f32 + I6 gate — same protocol)

| Pass | Verdict | Fixed in |
|---|---|---|
| 1 | 1 finding (low, root) — kStdev fresh 2-pass diverged from the native SLIDING shift-origin at SLIDE indices (P∈{2,3}, pathological magnitudes): the slid rounding IS part of the observable recurrence → exact rollingMeanVar port (batch + live stepper c/S/Q + anchor cadence). Hardened gate (P∈{2,3,5}×3 mags) + queued batch (macd anti-vacancy floor, fuzz-only micro-tests, change≡momentum oracle, live collect policy 'sinks'/'all'/'none' A13) | `064e81ce` |
| 2 | 2 findings (low, test artifacts) — the named regression test did NOT fail pre-fix code (slide-cancellation witness vector [985985752.52…,1e9,999999850.10…] added, proven biting); "oracle retrouvé" over-claimed (momentum propagates ±Inf where change holes BY DESIGN — claim qualified finite+na + Inf assertion). Code re-proven byte-exact: 6720/6720 fuzz, live 50k bars 0 drift, collect memory 0.1/2/348 MB | `8f7859cd` |
| 3 | 1 finding (low, precious) — the canonical-na test was a VACANT guard in pure JS (V8 always fabricates 0x7FF8; removing canonStore changed nothing observable) → 0xFFF8 injection at the SOURCE, canonStore does the canonicalizing. Step-4 notes applied same-day: sink KINDS traverse RunResult/DisplaySink (§3.2.6 presentation driver) + literal sink-type union survives | `0d50870f` |
| 4 | 2 findings (low) — MUTATION FINALE: 5/6 killer mutations killed by the real suite; the survivor = the stdev vv<0 clamp (vacant guard, reachable witness vv=−1.36e-20 → NaN without it, native clamps too) → SELF-VALIDATING witness added (the test proves its own data reaches vv<0 pre-clamp); as-built trail was stale → this table. Double-stream/reuse/collect-none all CLEAN; commits' claims verified accurate | `38c952e0` |

### Step-4 review loop (chart — the visible MVP; kept current per-pass this time)

| Pass | Verdict → fix |
|---|---|
| 1 | 4 findings (1 MED) — markers shape 'cross' UNRENDERABLE (markersPath knows dot/triangle-* only → d='' → ALL marks invisible; my test asserted the def, not the render = false confidence) → dot + browser render witness that then bit TWICE (empty d, then CSS specificity: generic path[class^=flux-] (0,2,1) beats .flux-signal (0,2,0)); colorBars → DECLARED skip (dead markers def otherwise); A5 claim mechanism added (conventional bounds → auto + guides); cssClass choices documented `3dd355a2` |
| 2 | 2 LOW — lone-def label polluted by skipped sinks (« MyInd · plot 0 ») → bare label post-loop; usesTime branch unwitnessed → time/time=1 + timeAt:null→na. + 2 owner-audit findings same commit: FLOAT KNOB CORRUPTED (step:1 hardcoded → clampParam ROUNDS 0.5→1, defaults included) → adaptive step 0.01 (fclamp path); a11y D2 descriptor (the 4th member of task #13) was missing → Presentation.a11y per kind + def.description with final thresholds `68c2f4f3` |
| 7 | **CLEAN (2/2) — STEP 4 CLOSED.** All 3 pass-6 adjudications re-proven by execution (heterogeneous lossless byte-checked; paneScale matrix; a11y find≡[0] — no plottable none-first sink constructible); as-built commits 5/5 real; baselines all exact; 40 fresh fuzz 0-divergence + 40 garbage 0-throw; macd≡native independently confirmed. 1 cosmetic disclosure fixed POST-closure with the 2 hardening witnesses: mixed-osc thresholds no longer leak into an overlay def's description (1-word gate) |
| 6 | **CLEAN (1/2)** — pass-5 counter-verified (dedup load-bearing both witnesses); exhaustion CONFIRMED: 3 fresh mutations all proven non-defects BY EXECUTION (mode=drawable[0] on heterogeneous composed plot = cosmetic + verified lossless; paneScaleOf default auto-minmax = correct for ratio/volume/barspan; a11y cols.find = proven-equivalent, no plottable sink has a none-mode first column); fuzz 30/30 incl. natural dup-name hit, I6 byte through composition, 0 divergence. 2 optional hardening witnesses noted for POST-closure (M1 heterogeneous mode, M2 ratio paneScale) |
| 5 | 1 LOW — compound-plot SILENT SERIES LOSS: two same-named projections (bb(20).upper, bb(50).upper) resolved the same out{} key → 2nd overwrote 1st (BB20 lost, BB50 drawn twice; fill 20.upper..50.upper degenerated to zero-width band.upper===band.lower). DAG computed both correctly — loss was at the name-keyed layer only → dedup #index ('upper','upper#1'), byte witnesses BB20≡native present + BB50 distinct + band non-degenerate `108ee8ee`. Pass-4 counter-verification + 3/3 fresh mutations killed + 30 fuzz 0-divergence all CONFIRMED |
| 4 | 1 LOW + 1 NIT (both TEST retouches — prod code declared « CLEAN sous toute exécution » : 27 byte-checks vs native 0-divergence, totality on 20 garbage inputs, all 5 pass-3 guards load-bearing) — the Number.isInteger(o.def) term of isInt was unpinned (mutant: input(1.5, 1..3) default corrupted 1.5→2) → float-default-in-int-bounds witness; my pass-3 pipe() gate DUPLICATED an existing parse+gate in interp.test → dedup. 2 equivalent mutants PROVEN (opMetaOf proj-unwrap: no record field carries opMeta; time-fill 0: dim-T unreachable as plottable except via dimension-cancelling ops → NaN both fills) `9a9c0632` |
| 3 | 2 LOW — the stated error contract was under-delivered: parsed.errors NEVER consulted (a syntactically invalid script "succeeded" with 0 defs) + res.unsupported DROPPED (cci → ok:false with EMPTY diagnostics) → ErrParse gate at entry + named ErrUnsupported (partial rejects WITH cause — step-1 contract: consumed unsupported ⇒ null dag for the whole script); bare-label rewrite clobbered an authored `as` alias → loneAlias spared. THE GATE'S BONUS: it instantly exposed that `let x = 1` as a STATEMENT is not valid Flux (top-level binding is bare `x = 1`; let exists only as let..in EXPRESSION) — GLR recovery repaired it so well our own tests had written invalid syntax since step 1; sources fixed + pipe() harnesses now gate parse + reject-corpus 46-let-statement consecrates it at P0 level `92e08bb7` |

**Step-4 deliberate boundaries** (named blockers, no debt): authored plot-block overrides + color plane +
colorBars data-complete = task #14 (owner-sequenced AFTER step-5 WASM — I7 gate then validates color programs
for free); GPU bar-coloring/cross-glyph/area/width = DESIGN-display.md §12 « Flux presentation bindings »;
multi-sink knob duplication (script-panel UI later); INDICATOR_IDS picker snapshot (needs the author UI);
**a multi-sink script re-runs the WHOLE DAG once per def** (each def's compute calls runFor
independently — N defs = N identical runDag per recompute; a shared-run cache is a post-MVP
optimization, correctness is untouched since compute is pure); **flux defs run BATCH-only in the chart engine** (runDag per compute — same path as the ~70 non-LIVE_OF native
types; the step-2 live O(1) engine (makeLive steppers, LIVE≡BATCH byte-proven) is NOT wired into a 'recursive'
engine descriptor — a post-MVP optimization, citizen-parity holds without it); setVisible non-public = a
pre-existing chart API boundary; inThread = routing hint (sync-fallback renders regardless — pass-2 elucidated).

### Step-3 passes 5-18 (closure catch-up — each fix committed with full detail)

| Pass | Verdict → fix |
|---|---|
| 5 | 1 LOW — live stdev clamp = dual vacant guard → mirror witness `23ffa929` |
| 6 | 2 LOW — anchor-cadence-over-holes + live canon unbitten → witnesses `177c99b6` |
| 7 | 3 LOW + 1 note — min-A8, round ties-even (0 coverage!), canon advance-side, rsi flat→50 → 4 witnesses `9057ae91` |
| 8 | 2 LOW — select-na (both engines), delay warm-up live → witnesses + cross-arch note `21511799` |
| 9 | 2 LOW — Kleene false∧na, 6 unaries unpinned (prior probe was itself wrong) + cum/hi/lo holes → `bf04e3be` |
| 10 | 1 LOW + 2 nits — input lo-clamp, cross-at-equality, round(−0.3) → `f445a3dc` ; « veine des défauts de code ÉPUISÉE » |
| 11 | 1 LOW — rsi live hole-resume (only carry kernel unwitnessed live) → `5fdfa544` |
| 12 | 3 LOW — seed-window hole (falsified own prediction!), ±Inf ×5 live kernels, doji live → `a5a5dc60` |
| 13 | 2 LOW — Kleene PROPAGATE arms, rsi monotone→100 → `1feabb2c` |
| 14 | **CLEAN** + disclosure requalified fix-now: round(−0)=+0 vs f64.nearest → CODE fix ×2 engines `986c2020`+`ec1edb45` (streak reset by owner rigor) |
| 15 | 1 LOW — the −0 witness was batch-only (claim said ×2 engines) → live mirror `4979f225` |
| 16 | 1 LOW — live ties-to-even unpinned (−0 branch only) → tie witness `094ca25d` |
| 17 | **CLEAN (1/2)** — all round branches bite on the real engine; exhaustion confirmed; 120 fuzz 0 div |
| 18 | **CLEAN (2/2) — STEP 3 CLOSED.** wma f32-absorption proven TIGHT (f64 orders genuinely differ, −3.6e-12, yet f32-byte-equal); 1490 assertions/770 I6 byte-checks fresh seeds; cross-process sha256; ports hand-retraced |

## P2 step-5 — WASM backend (Binaryen) + I7 gate : derived decisions

Toolchain: **binaryen re-pinned 116-nightly → 130.0.0** (owner directive). The step-0 spike
was RE-PROVEN under 130 before building on it (emission-determinism ×2 process; 14/14
kernel×corpus one digest across node default/Liftoff/TurboFan/wasm-jitless + deno), and the
current arm64+b130 output digests equal the ARCHIVED x64-Rosetta+b116 evidence 11/11 —
value-output is invariant across {arch} × {toolchain version}. API break absorbed:
`i64.const` takes a single bigint in 130; `setMemory` must precede any load/store emission.

1. **Compilation unit = (dag, RESOLVED params, bar capacity)** — inputs are resolved at
   compile (exact `inputVal` clamp mirror); a knob change ⇒ recompile + re-gate.
   Consequences: fully static state layout, exact `Memory min=max` (Q1: the cap IS the
   allocation), and I7 validates THE bytes AND instance that serve (no validated≠served
   gap). Param-derived scalars (α, 1−α, denominators) are computed once in the emitter
   with the same f64 ops as the interpreter's constructors.
2. **One per-bar body** `$step(i,t,o,h,l,c,v)` shared by `run(n)` (batch loop over bar
   columns) and `advance(bar)` (live O(1), direct params) — LIVE≡BATCH by construction;
   the remaining seam (argument sourcing) is itself under the gate (batch pass + live pass).
3. **Kernels = the canonical STEPPER form** (interp-live's, byte-≡ batch proven at step 2),
   one shared WASM function per kind, per-site constants. Ring positions are DERIVED from
   the bar counter (slot k = k mod p), never stored.
4. **canonical-na at OBSERVABLE boundaries only**: per-bar values live in wasm LOCALS where
   NaN payloads float free — no op in the set observes a payload (only x≠x tests and
   arithmetic); 0x7FF8… is forced at every sink-column write (bit-exact canonStore twin)
   and at snapshot serialization (§7.2 storage/serialization boundaries). The interpreter
   canonicalizes every node column because ALL its columns are exposed; wasm exposes sinks.
5. **A13 = the allocation map** (step 5a): `stateCellsOf(op, len)` exported from dag.ts is
   the single source consumed by both memPlan and the wasm layout. Counts reconciled to the
   REAL persisted stepper cells (ema 3, sma/sum n+3, stdev n+5, rsi n+6 — includes the
   changes-ring pushCount, macd 9, bollinger 2n+8; delay n+1 and cross 2 unchanged).
   Ring positions/`seen` derived from the bar counter are NOT cells. valueSlots stays the
   interpreter/live-JS per-bar bound — wasm registers per-bar values in locals (the frame),
   linear memory = state + I/O columns.
6. **Determinism surface pinned** (EVOLVED by owner directive 2026-07-03 — optimization is
   MANDATORY, DESIGN-flux-wasm-runtime §3): pinned pipeline `O3 + shrink 0 +
   setFastMath(false)` explicit + `setFeatures(MVP)` + re-validate, global binaryen state
   re-set at every emission; safe WITHOUT trust — the I7 gate revalidates every optimized
   artifact per compile (§7.1 literal) and an explicit O0≡O3 suite leg byte-compares the
   optimized module against the unoptimized reference (plus size-reduction assert;
   `_noOptimize` = test-only flag). NaN constants via `i64.const`+`reinterpret` (a NaN
   marshaled through binaryen's JS API has no guaranteed bits); imports and kernel
   functions emitted in a fixed canonical order; `round` = native `f64.nearest` (the 2^52
   JS twin stays interpreter-side); `min`/`max` = the EXACT A8 selection chain (never
   `f64.min/max`: NaN-propagating AND min(−0,+0)=−0 diverges from the oracle's `a<b?a:b`);
   `%` = host `fmod` import (JS `%` is IEEE-exact — an exact op like `+`, not a
   transcendental; same fn as the dag's const-fold).
7. **I7 gate inside compileDagWasm** (blocking, MULTI-CORPUS): (a) the MAIN deterministic
   hostile corpus, adaptive to the longest resolved kernel — head A2 (seed interruption
   with progress: hole at run=1 then run=2), A3 all-column-pegged FLAT seed window
   (maxLen+2 ⇒ rsiVal arm-50 emitted at seed at any period), A4 strictly-monotone pegged
   ramp (arm-100), walk, lace holes, ±Inf, flat, monotone, x.5 ties, −0, 1e±9 magnitudes,
   RAW 0xFFF8/payload NaNs bit-injected, quasi-constant spiked zone M (stdev vv<0 clamp
   observable at any period) — byte-compared batch THEN live; (b) the MIXED-SEED short
   corpus (maxLen+32, unequal-amplitude zigzag ⇒ every seed window has g ≠ l, max ≥ 1e-15
   — seed gain/loss split and pushCount observable); (c) real data when provided.
   run() re-seeds per call: flat-seed and mixed-seed coverage coexist by MULTI-RUN, never
   by compromise on one stream. Divergence ⇒ `{ok:false}` — the interpreter keeps serving.
   Gate cost ≈ 5-30 ms per compile at typical lengths (optimize included).
8. **Errors mirror the interpreter verbatim** where both reject (unrouted math fn = same
   message; instantiation-length checks shared via exported `N_MAX_RUNTIME`).

### Step-5 design decision — WASM LIVE mode & the chart 'recursive' descriptor

The module's export surface IS engine-core's REC shape, delivered and PROVEN in this step:
`make ≡ compile(per-params)+reset` · `advance(bar) ≡ one O(1) step` · `snapshot/restore ≡
state-region memcpy` (canonical-na'd serialization; bar counter is a state cell, NO mutable
wasm globals — a checkpoint is ONE memcpy) · `stateWidth` declared · checkpoint PORTABILITY
across instances of the same bytes proven by test (the exact coldCompute/values replay
pattern), plus `run(k)→advance` continuation.

Exact mapping for the future wiring (mechanical, one additive seam):
- `descFor` gains `if (def.live) return def.live` (engine-core, 1 line);
- flux def.live = `REC(sinkSeriesNames, cfg => compiledModule(cfg), (sp, st, b, i) =>
  sp.advance({time: b.cols.timeAt?.(i) ?? NaN, open: b.cols.open[i], high: b.high[i],
  low: b.low[i], close: b.closeF32[i], volume: b.volume?.[i] ?? NaN}))`;
- Stepper contract: `stateWidth = mod.stateWidth`, `snapshot → mod.snapshot()`,
  `restore → mod.restore`, `isWarm → true` (exact-state checkpoints are resume-exact
  unconditionally — unlike native carry-only steppers, the FULL state travels).

**NOT wired in this step — and the blockers were RESOLVED BY OWNER DECISION (2026-07-03,
same day):** browser compilation IS the path (editor UI, lazy-fetched compiler — binaryen
130 measured at 2.57 MB gzip), packs ship as secured compiled archives. The full
integration architecture is designed in **docs/DESIGN-flux-wasm-runtime.md** (browser
compiler worker + IndexedDB cache + def.live REC wiring with per-instance batch fallback
`make(cfg) → cache ?? null`; `.fluxpack` deterministic-zip format + param-RUNTIME emission
mode E2 + security model — import/export allowlists, Worker+watchdog isolation for
untrusted packs, verifiable packs via local rebuild-from-IR; §7.4 rebuild gate harness).
Implementation = étapes 6 (browser + def.live) and 7 (.fluxpack + rebuild), sequenced
after this step closes. interp-live is NOT wired as a REC backend (throwaway serialization
surface) — settled in the design doc §1.3.

## P2 step-8 — binaryen compiles IN THE BROWSER (build pass + worker TLA fix, CLOSED 2-CLEAN)

The étape-6 "compile from the browser" premise had an undiscovered gap (surfaced at the
étape-1-7 merge): the npm `binaryen` 130 package is node-first — `if(process.versions.node){
await import('node:module')}` + top-level await — so it did NOT bundle for the browser
(esbuild es2020, no externals), and the browser-compile worker had NEVER actually run binaryen
(masked by graceful degradation: the worker failed silently, the interpreter served). Étape 8
closes it — binaryen IS browser-capable (the node branch is DEAD when `globalThis.process` is
undefined); the failure was purely esbuild config.

1. **Dedicated esbuild pass (`1aed370b`, build.mjs)**: `TIER_A_WORKERS_BROWSER` = a Pass A2 for
   the flux-compiler-worker with `target: esnext` (allows the TLA) + `platform: browser` +
   `external: node:module/fs/path/url/crypto` (binaryen's node branch — dead in the browser —
   left as unresolved dynamic imports, never called). Separate from the shared es2020 worker
   pass. WORKER_IMPORTERS += flux-service (new-URL rewrite); PRECACHE_EXCLUDED_WORKERS +=
   flux-compiler-worker (13.6 MB / 2.5 MB gz — excluded from the offline shell by its hashed
   output). Build stays green (62 precached).
2. **Worker TLA fix (`1aed370b`)**: binaryen's top-level await SUSPENDED the worker module, so a
   message posted DURING loading was LOST (`self.onmessage` sat after the imports) — the worker
   "never responded". Split: flux-compiler-worker.ts is now a THIN WRAPPER that registers
   onmessage SYNCHRONOUSLY + BUFFERS, then dynamic-imports the impl (binaryen's TLA runs there,
   after the handler is live) and drains the buffer. handleCompile + types moved to
   flux-compile-impl.ts (node imports it directly — the 3 tests call it). **Lesson: a worker with
   a top-level-await dependency must register its handler BEFORE the heavy import (dynamic import
   + buffer), or the first message is lost.**

**Proof (flux-browser-compile.spec)**: the BUNDLED worker, spawned in a real chromium, compiles
`plot rsi(close, input(14,2..100))` → ok:true, 1055 wasm bytes, gate I7 liveChecked (2009 bars
batch+live, interp≡wasm byte-for-byte), instantiates as WebAssembly.Module, imports ⊆ detmath;
a math.log script compiles too; WITHOUT a delay (the buffer works). Confirmed the TLA-message-
loss hypothesis first (an 8s pre-delay made it pass; the buffer removes the need).

**Baselines step-8 (impl, post pass-1)**: 276 node + browser 1/1 (compile) + E1 6/6 + tsc
main/worker 0 + layer-law 416 (the split added flux-compile-impl.ts) + build green. **NAMED
follow-up (non-blocking)**: the full service→worker→chart-
upgrade path in a real page isn't E2E'd against `_dist` (the dev server can't serve unbundled
binaryen; needs a _dist-serving harness) — the worker-level compile IS proven; the wasm upgrade
is a perf optimization over the always-correct interpreter.

### Step-8 review loop (browser binaryen + worker TLA — same protocol, 2 CLEAN)

| Pass | Verdict | Fixed in |
|---|---|---|
| 3 | **CLEAN (2/2) — STEP 8 CLOSED.** Confirmation pass, independent harnesses: (a) the BUNDLED worker compiles in-browser (rsi → ok:true, wasm bytes, gate.liveChecked batch+live interp≡wasm, instantiates, imports⊆detmath; a math.log script too); (b) the `.catch` degrades to transient (H1: buffered+future+forged msgs all transient, buffer drained, 0 unhandled rejection) + E1 6/6 zero-console-error; (c) the workerTransport timeout (H2: late-replying mock → whenIdle resolves in 42ms, late reply no-op, no double-settle, dispose purges timers). Code FROZEN since pass-2 (git diff = docs only). AS-BUILT AUDITED: `1aed370b` (build pass + refactor) + `32f797d6` (fix pass-1) exist, summaries ≡ diffs, the 2 cosmetics explicitly disclosed; sub-deliverables present in current code; worker byte-identical cross-build, excluded from sw.js, the 4 es2020 workers intact. | — |
| 2 | **CLEAN (candidate 1/2).** Pass-1 contre-verified: the worker `.catch` TRIPLE-proven (byte-identical /tmp harness with a throwing impl → buffered+future msgs get transient, 0 unhandled rejection; REAL dev-server test → the exact `{ok:false, transient:true}` degradation, 0 console-error, no hang; E1 6/6 with the afterEach zero-console-error contract the HIGH regression violated); the per-request timeout (mute worker → transient after reqTimeoutMs, whenIdle resolves, late reply = no-op, no double-settle); timeout↔idle-terminate (armIdle re-arms → mute worker idle-terminated, no timer leak — cleared at settle/onerror/dispose). Split surface: worker `_dist` self-contained (impl inlined, only residual external = the DEAD `import("node:module")`, no missing chunk); 2nd worker respawns fresh; NO binaryen leak into the chart bundle (the type-only re-export erases). Determinism: 2 builds → byte-identical worker; excluded from precache. Suite adequacy: mute-worker + buffer both bite. ONE disclosure adjudicated BENIGN (not a finding): a sync-throwing `new Worker` (CSP block) leaves the per-request timer+pending armed until self-heal at reqTimeoutMs — but pre-step-8 (no timer) that pending entry leaked PERMANENTLY; step-8 made it SELF-HEALING (+ kickCompile's step-7 try/catch already catches the transport rejection → transient). Zero correctness/leak impact, interp serves. | — |
| 1 | 2 findings (1 HIGH regression + 1 MED totality) + 2 cosmetic — the TLA/buffer refactor itself proven SOLID (sync handler before TLA, FIFO buffer once-each, load-bearing, deterministic build, handleCompile relocation byte-identical); the findings are the side-effect of the worker's CHANGED FAILURE MODE. (HIGH) the impl dynamic-import (unresolvable in the dev server: @lezer/binaryen unmapped in the worker realm) rejected WITHOUT a `.catch` → unhandled rejection captured as a console error → REGRESSED the E1 panel test (asserts zero console errors); pre-step-8 the worker failed to LOAD silently. (MED) the same failure = silent HANG (onerror doesn't fire, buffer never drained) and workerTransport had NO timeout → eternal pending service promises. Common root fix: a `.catch` that drains the buffer + responds TRANSIENT (silent degradation as before, interp serves) + a per-request timeout in workerTransport (90s default, `workerReqTimeoutMs` test hook). Witnesses: E1 6/6 (regression fixed), a node mute-Worker test (whenIdle resolves via timeout, no hang, interp serves). | `32f797d6` |

## P2 step-7 — .fluxpack distribution format + param-runtime emission + rebuild gate (CLOSED, 2-CLEAN)

Implements DESIGN-flux-wasm-runtime §2. Owner design clarifications settled mid-flight (icon =
sanitized SVG; STORED compression rationale; licensed/encrypted packs §2.7 = format hooks
only; `src/main.flux` optional; IR-AND-wasm rationale = the verify oracle).

1. **Param-RUNTIME emission (7a `470826a2`)**: `emitDagWasm({mode:'runtime'})` — ONE module
   serves all knobs without a compiler. Knobs live in a PARAM BLOCK of memory (one f64 per
   input node, after the header); state allocated at the DECLARED BOUND (hi, or N_MAX for
   unbounded — Memory stays min=max at the ceiling, Q1); `reset()` clamps cells lo/hi IN
   PLACE (exact `inputVal` mirror) then writes init cells at RUNTIME-p offsets (rings sized
   at bound, aux/anchored float with p ≤ bound); `$step` reads params from memory and
   derives scalars inline with the SAME f64 ops as the constructors — period clamped [1,bound]
   for modulo trap-safety (NaN→1; a no-op byte-identical for valid knobs). The EDITOR keeps
   const mode (default) — BYTE-IDENTICAL (accessors route: const → constants; determinism/
   O0≡O3/goldens 27/27 intact). wasm-run: ParamCell (serializable), setParams/paramInputIds,
   defaults at attach, forged-meta guard. Firewall (wasm-runtime.test, 8): SWEEP
   runtime+setParams(K) ≡ const(K) ≡ interp(K) byte-for-byte over 11 kernel families × ~4
   values on hostile data; live≡batch; clamp=inputVal; Memory min=max at bound; unbounded=
   N_MAX; totality; float value-knob.
2. **Deterministic ZIP + JCS manifest (7b `6cd1fb1f`)**: `flux/pack/zip.ts` — STORED/sorted/
   epoch-0 writer + CRC-32; reader is UNTRUSTED-total ({ok:false} never throw/hang), STORED-
   only (decompression bombs impossible by construction), path-allowlisted (no traversal/
   abs/dup/NUL, NFC), no extra/comment, CRC-verified, size caps. `flux/pack/manifest.ts` —
   JCS (RFC 8785; keys sorted, −0→0, non-finite rejected) + FluxManifest (⊕ wasmHash/
   compiler/pinnedRoutines/memory-Q1 + params/presentation-D2/capabilities-default-deny/
   distribution) + validateManifest (own-property only, no proto pollution) + parseManifest
   REQUIRES already-canonical bytes (anti-injection). Tests (pack.test, 15) incl. fuzz.
3. **Pack compiler + secure loader (7c `4404b446`)**: `compileDagWasmPack` — emits ONE
   runtime module + GATES the whole param sweep (buildParamSweep: per-knob {def,lo,hi,2
   samples}, int rounded / float raw, cartesian capped 32) batch+live+mixed byte-for-byte vs
   interp per combo; out-of-domain combos skipped; corpus capped (RUNTIME_CORPUS_CEIL 2048)
   for unbounded knobs (state stays at full bound). `flux/pack/loader.ts` — checkModuleSafety
   BEFORE instantiate: memory section PARSED FROM BYTES (min=max Q1 + manifest match + policy
   cap 8192 pages); `new WebAssembly.Module` COMPILES without INSTANTIATING ⇒ import allowlist
   (⊆ detmath) + export allowlist ({memory,run,advance,reset}) via the static API; TOTAL.
   Tests (loader.test, 5): sweep gate bites, safety rejects growable/foreign-import/evil-
   export/pages-mismatch/junk, loadPackModule ≡ interp.
4. **Writer + reader + rebuild gate (7d `5fc209b7`+`ea97cfda`)**: `flux/pack/writer.ts` (node)
   — buildFluxPack assembles {manifest.json, module/analysis.wasm, module/meta.json,
   +ir/dag.json +src/main.flux if open}; DETERMINISTIC (same source+toolchain ⇒ same bytes);
   detMath pinned = sha256(DETMATH_ID). `openFluxPack` (browser, async crypto.subtle) — the
   full CONSUMER path: hardened unzip → JCS manifest → SEALED wasmHash verified → pinned
   det-math verified (drift refused) → meta.pages match → safety gauntlet → attach. TOTAL.
   `indicator.derivePackPresentation` (single-source D2 output travels). `scripts/flux-pack.mjs`
   CLI (build --seal). `flux/pack/rebuild.test.mjs` — THE rebuild gate: CLI builds TWICE in
   SEPARATE PROCESSES → byte-identical ≡ golden packHash (review-gated `af46fe97…`). Tests
   (writer.test 4 + rebuild 1): determinism, round-trip ≡ interp, consumer bites (tampered
   wasm/det-drift/missing/non-canonical), open-vs-closed.

**Baselines step-7 (at close, 2-CLEAN passes 6-7)**: 275 node (wasm-runtime 8 + pack 33
[zip/manifest 17 + loader 8 + writer 8] + existing) + tsc main/worker/codex 0 + layer-law
415 + rebuild byte-identical golden `af46fe97…` (cross-process) + full `npm run check`.

**NAMED-DEFERRED (real blockers, no debt)**: licensed/encrypted packs §2.7 = FORMAT HOOKS
graved, key server + AES envelope = marketplace infra (like ed25519 signing); Worker+watchdog
EXECUTION isolation for untrusted packs = engine integration (packs run in the indicators
worker — wiring is post-merge, the loader safety-gauntlet is the pre-instantiate half done);
a dedicated named loader-fuzz harness (fuzz coverage exists in pack.test; the §2.5 "harness
(F)" formalization is additive); the editor UI for pack export/import (a panel affordance,
post-merge). None block the format/gate — the pack is buildable, sealable, loadable, and
consumer-verifiable today.

**7e — verifyPack (§2.4 consumer translation-validation, `c9fc4454`)**: the payoff of
shipping IR, added at the deferred-audit ("mis de côté, traitable directement"). `verifyPack`
(loader.ts, browser-safe, NO binaryen) = openFluxPack (safety+seal) THEN interp(ir/dag.json)
vs the wasm module byte-for-byte on a hostile corpus × knob sweep; divergence = the pack LIES
→ reject; no-IR (closed) = verifiable:false. TOTAL (forged IR that throws runDag or yields a
malformed sink structure = clean reject). Tests (+4): honest open verifies, closed=
verifiable:false, a LYING pack (ema-IR swapped into an rsi pack, SEAL INTACT — openFluxPack
passes) is UNMASKED, forged IR = clean reject. Baselines now 272 node.

### Step-7 review loop (.fluxpack format + rebuild gate — same protocol, 2 CLEAN)

| Pass | Verdict | Fixed in |
|---|---|---|
| 7 | **CLEAN (2/2) — STEP 7 CLOSED** (7 passes, ~9 findings purged). Confirmation pass, independent means/seeds: both classes hold (DoS 10 forged subtypes O(1)-rejected <2ms each; verifyPack 7 lie-facets all unmasked; 0 over-reject on 8 honest indicators); the zip.ts comment fix PROVEN inert (200000 entries old≡new, hardened reader unchanged, golden holds); code frozen since pass-6 except the comment+docs. AS-BUILT TABLE AUDITED: 16 commits exist, summaries ≡ diffs, 3 deep samples (section allowlist / Σ colOffsets / shape+names+label parity — the live loader.ts carries all facets). Fresh-seed differential (0x3ED17EA5): 20 scripts × full pack (build→open→run+verifyPack) vs interp = 72100 byte comparisons, 0 divergence, 20/20 verifiable; CLI cross-process reproduced golden `af46fe97…` byte-identical; totality 15000 hostile calls 0 uncontrolled throw. Reviewer's fixture bugs (not code) surfaced and corrected; no manufactured nit. | — |
| 6 | **CLEAN (candidate 1/2).** Both tracked classes RE-confirmed closed by timed execution: (A) DoS — 9 unbounded-allocation vectors all O(1) rejected (IR nodes/sinks 5M, meta ΣcolOffsets/sinks/paramCells 5M, capacity 1e9 + empty sinks 57µs no-throw, manifest params 5M), capacity↔layout bound holds AND never over-rejects (6 indicators × 4 capacities, legit capacity=capacityMax always accepted); (B) verifyPack shape parity — a lie on EVERY facet (columns superset, kind plot↔mark, label, truncated/substituted names, VALUE, sink count) all rejected, 10 honest indicators all verifiable:true (0 over-reject). Suite adequacy 5/5 guards load-bearing (degraded copy → adversarial input passes). Broad sweep OTHER classes: totality 4000 fuzz iters 0 throw; fresh-seed differential 52626 byte comparisons 0 divergence 25/25 verifiable; master firewall re-sampled 10832 byte-exact. One disclosure adjudicated BENIGN (non-integer value to an int-period knob: interp rejects, wasm clamps defensively — unreachable via any honest path [gate/verify/UI all round to int], safe both sides, the integer domain is fully verified equal); reviewer refused to manufacture a nit. Only inter-pass change before pass-7: a behavior-inert zip.ts EOCD comment fix (`5f5d23a2`). | — |
| 5 | 2 findings (both LOW, DoS class stays CLOSE, neither sandbox) — the bounded-on-a-count pattern's last two residues in the NEW untrusted surface: (1) verifyPack's names loop iterated `j < oracle.names.length` (IR-count only) — the pass-4 columns bug one facet further; a truncated-names IR (names len 1, deps len 3, matching values) passed verifiable:true while the wasm labels signal/hist the audit IR doesn't name; fixed with `on.length !== cn.length`. (2) validateMeta had NO autonomous capacity↔layout bound (capacity used only in the per-colOffset check) ⇒ a forged self-consistent sealed pack with EMPTY sinks + inflated capacity passed openFluxPack, then run()'s bitCopy(barBase+k*capacity*8) threw a RangeError — violating "run() returns RunError, never throws"; fixed with `barBase + 6*capacity*8 ≤ totalBytes`. Reviewer: master firewall CLEAN (294000 fresh-seed byte comparisons, 0 divergence), all 5 security guards bite (degraded-copy adequacy), golden rebuild holds, VALUE parity (the §2.4 core) complete — no column value ever escapes verifyPack. | `7c154b69` |
| 4 | DoS class CONFIRMED CLOSE (reviewer enumerated every untrusted alloc/CPU dimension, all O(1)/O(≤cap) bounded by timed execution — no 4th multiplier) + 1 finding HORS-DoS (MED, the new-angle Mission B target): verifyPack's compare bounded the column loop on the IR's column count and never asserted `cand.columns.length === oracle.columns.length` ⇒ a wasm sink that's a SUPERSET of the IR sink (IR = value-matching prefix) had its extra columns NEVER compared → verifyPack certified a lying pack (wasm=macd 3-col, IR=1-col prefix → PASS, but the consumer renders 3 series the audit IR doesn't declare). MED not HIGH: the sandbox is unaffected (extra columns are pure f64) — it defeats the forward-looking honesty tier (§2.4), not the security foundation. Fixed: full sink-shape parity (columns.length + kind `s`) before the value loop. Reviewer confirmed no over-reject (9 varied indicators + a real 50-sink pack build→open→verify clean; caps reject in µs). | `2d146a67` |
| 3 | 1 finding (SECURITY/HIGH) + 1 LOW sibling — the DoS class's THIRD residual multiplier (after multi-memory pass-1, node-count pass-2): validateMeta capped sinks.length/paramCells.length but NOT the nested `colOffsets` per sink; readSinks allocates a fresh Float64Array PER colOffset ⇒ a forged meta.json (NOT hash-sealed — only wasmHash seals the wasm, so openFluxPack's gauntlet never inspected it) repeating one valid offset ~17M times = ~320 GB OOM on the consumer path (interpreter twin of pass-2, one order worse). Fixed: validateMeta bounds the SUM of colOffsets across sinks ≤1024 (per-sink alone insufficient: 1024×1024=1M ⇒ multi-GB; the sum = sinkColumnCount = uniqueDeps ≤ MAX_NODES) — O(1) reject before the O(n) alloc. + LOW sibling: dag-validate bounds dag.sinks.length ≤ MAX_NODES (runDag references, no fresh alloc — milder). SYSTEMATIC EXHAUSTION: grepped every `new Float64Array`/`.map` over untrusted meta — all now bounded (paramCells ≤1024, ΣcolOffsets ≤1024, corpus ≤2560, sweep ≤24, runDag per-node ≤MAX_NODES). Reviewer's DoS-class table: every untrusted allocation dimension proven O(1)/O(≤cap) bounded. §2.4 reframe confirmed coherent with code (verifyPack claims only wasm≡IR). | `9224c1f2` |
| 2 | 1 finding (SECURITY/HIGH) + 1 proactive sibling — (HIGH) verifyPack ran the interpreter on the untrusted IR whose NODE COUNT was unbounded: validateDagShape (pass-1) bounded delays + deps<id but not `dag.nodes.length`, and runDag allocates a Float64Array PER node and retains all ⇒ a malicious open/verifiable pack (honest sealed wasm + forged ~470k-node IR) OOM'd verifyPack at ~5.6 GB on the CONSUMER's device before concluding "IR≠wasm" (the interpreter twin of the pass-1 wasm memory bomb; the 32 MB zip cap only bounded it to ~5.6 GB). Fixed single-source: validateDagShape bounds `N > MAX_NODES` (1024, the lowerToDag ceiling) → O(1) reject before allocation, protects verifyPack AND emitDagWasm. + proactive sibling: manifest arrays (params/presentation/capabilities) + meta (sinks/paramCells) length-capped at 1024 (same unbounded-count class, milder — a forged manifest's params.map in consumerSweep). Reviewer's ~116 adversarial assertions otherwise CLEAN: section allowlist airtight on 12+ raw vectors (custom/table/global/start/element/data/datacount/unknown/multi-mem/no-max/min≠max/dup-mem, full walk), seal-before-attach, forged meta/manifest rejected, capabilities default-deny, master firewall re-sampled byte-exact, determinism golden reproduced. **DESIGN §2.4 REFRAMED (owner "keep but demote"): the SANDBOX is the security foundation; IR/verifyPack is forward-looking marketplace + openness, NOT a security guarantee.** | `417e2e3e` + `fd993303` |
| 1 | 2 findings (1 SECURITY/HIGH, 1 SECURITY/LOW) + 2 proactive totalities — (HIGH) the memory gauntlet validated only the FIRST memory; Node 25 accepts multi-memory ⇒ a self-consistent malicious pack (re-sealed wasmHash + matching meta.pages) passed checkModuleSafety AND openFluxPack (memory bomb: 2nd growable/30000-page memory, or funcref table). Fixed with a SECTION ALLOWLIST {type,import,function,memory,export,code} (full walk, no early return) that also closes table(4)/element(9)/global(6)/start(8)[code-at-instantiate]/data(11)/custom(0) — stronger than the suggested 2-liner — + memory count===1. (LOW) capabilities default-deny was a dead clause (`dist !== 'app'`, dist never 'app') covering only indicator; fixed to `kind !== 'app'` (representation/tool are ANALYSE too). + proactive: buildFluxPack IR-serialization totality (no throw on non-finite const), openFluxPack full memory coherence (stateCells/capacityMax). Reviewer proved the master firewall CLEAN: 4170 byte comparisons runtime≡const≡interp (0 divergence), sweep gate bites per-combo, determinism golden reproduced cross-process, 4800 fuzz iters 0 throw. Cosmetic notes not re-litigated (detMath=sha256(version tag), EOCD scan window width 0 — harmless) | `61acf069` + `c9fc4454` (verifyPack) |

## P2 step-6 — browser compiler service + def.live REC wiring + public panel (implemented, review loop next)

Implements DESIGN-flux-wasm-runtime §1. All owner decisions settled (public minimal panel,
one merge after step 7, CSP/CI separate, staged + shared-run memoization).

1. **Split wasm-run.ts / wasm.ts (6a `1f7102f5`)**: `wasm-run.ts` (browser-safe, never
   imports binaryen or Dag) owns `attachCompiledFlux(bytes, meta, det?)` = THE single
   runtime — the node handle (post-gate) and the browser handle come from the SAME code,
   so the I7 gate validates literally the runtime that serves in the browser. `meta` =
   serializable (postMessage/IndexedDB-safe: capacity, pages, layout, per-sink column
   offsets). `validateMeta` extends the step-5 totality class to the new surface.
2. **Shared-run cache (6b `1befa343`)**: `runFor` in indicator.ts memoizes 1 run per
   (cols, revision, cfg) for the N defs of a multi-sink script — purges the step-4
   « run-duplicated-per-def » boundary; hit ≡ recompute by purity (I7). OPT-IN by declared
   `cols.rev` (object identity never suffices — a live tick writes INTO existing views;
   proven load-bearing by the two contracts that bit during impl: fresh-columns [mip keyed
   by identity] + in-place time mutation). compute copies at extraction (col.slice()).
   `wasmRunner` injectable (the browser module serves the gated bytes or null → interp
   serves, upgrade invisible). `def.fluxMeta` = {dag, inputIds, usesTime, sinkIdx,
   seriesNames, marks}. sink-f32 accepts the structural `RunLike` (interp OR wasm).
3. **Worker + service + def.live (6c `521bc48e`)**: `flux-compiler-worker.ts` = compile +
   gate I7 ATOMIC in the worker (binaryen + the interpreter oracle live there — never
   ships divergent bytes); `handleCompile` pure/testable off-worker. `flux-service.ts` =
   main-thread orchestrator: a script serves IMMEDIATELY via interp then UPGRADES silently
   (I7: same bytes, no re-render). STAGED caches: mem by (script, cfg, bucket); IDB
   sha256(source)·cfg·bucket·ABI (gate-passed artifacts BY CONSTRUCTION, ABI key =
   natural upgrade invalidation); compile FAILURE memoized (deterministic). Lazy worker +
   30 s idle-terminate (binaryen retains ~50-100 MB) + clean degradation. def.live (REC
   engine-core): make(cfg, n) = DEDICATED live instance per cfg (never the batch instance
   — run() resets state) or null ⇒ batch fallback PER INSTANCE; full-state restore makes
   sharing safe by construction (step 5).
4. **engine-core seam (6d `89c45eb4`)**: descFor honors def.live (kind 'recursive') before
   batch fallback; make(cfg, n) gets the engine's current n (additive param — natives
   ignore it) so a Memory-min=max module covers the whole replay, else null → batch
   fallback (bytes correct by I7, capacity growth INVISIBLE); coldCompute/values skip
   cleanly on null; cols.rev bumped on EVERY bundle mutation (viewBundle + in-place
   same-bucket tick + same-shape setLive). Native equivalence intact (7847/7866 full check).
5. **Public panel (6e `1afb0efa`+`0c62ce8a`)**: `flux-panel.ts` = createFluxPanel (testable)
   + window.FluxPanel (<dialog>). check() diagnoses LIVE (parse+infer+lower, no binaryen);
   addToChart() registers via createFluxService + addInstance (background wasm upgrade).
   Toolbar item 'flux-script' (λ) + ctx.onFluxPanel LAZY-imports the panel (binaryen chunk
   never on chart-boot). Editor contract held (never a throw; ErrHost/empty/invalid =
   diagnostic). E2E browser 6/6 (E1 5 + panel open→check→add→rendered).

**Baselines step-6 (at close)**: 234 node (wasm 27 + service 11 + engine 3 + panel 5 +
indicator +12 + existing) + 6 browser + tsc main/worker/codex 0-error + layer-law 410.

**NOT in step-6 (named, no debt)**: real esbuild worker/chunk wiring for flux-compiler
(TIER_A_WORKERS entry) is a build-config task at merge time (the service's transport is a
seam — tests inject handleCompile direct, the worker adds only postMessage, proven by the
E2E that imports the module directly); the §7.4 rebuild gate + .fluxpack = step 7.

### Step-6 review loop (browser service + panel — same protocol, 2 CLEAN)

| Pass | Verdict | Fixed in |
|---|---|---|
| 1 | 2 findings (both LOW — 0 correctness divergence, 0 cache leak) — (a) `handleCompile` destructured reqId BEFORE its guard ⇒ handleCompile(null) threw a raw TypeError, short-circuiting the very guard written to catch it (the step-5 6/7 class); fixed with defensive reqId + typeof-object guard. (b) a TRANSIENT transport failure (worker death/stop) was memoized as a PERMANENT per-cfg failure — the « deterministic, same key ⇒ same refusal » justification holds only for a GATE rejection, not a worker crash; fixed with `transient` flag (onerror/dispose) → kickCompile drops the slot (re-kickable) instead of memoizing; gate rejections stay memoized; + `disposed` guard so an in-flight sha256's finally never re-spawns an orphan worker post-dispose. + defense-in-depth: sourceToDag non-string guard. Correctness untouched both cases (interp serves byte-identical, I7). Reviewer proved the 5 master invariants byte-exact: validated≡served through structuredClone+JSON meta round-trip (exploded records/fill/mark), run-cache correct across all 4 engine-core write paths, seam additive+isolated, binaryen genuinely lazy (0/1277 modules on the panel+check+createFluxService path) | `f3ed6d30` |
| 2 | 1 finding (LOW, 0 correctness loss) — the THROW-sibling of pass-1: kickCompile awaited transport UNGUARDED, so the transient machinery covered a RETURNED {ok:false} but not a transport that THROWS. `new Worker` throws SYNCHRONOUSLY under CSP worker-src block / undefined Worker / malformed URL (the degraded envs §1.1 says must fall back to interpreter) → the tracked IIFE rejected (unhandled rejection), whenIdle threw, the slot stuck pending. Fixed with a try/catch mapping the throw onto the existing transient-delete path (covers the built-in AND any injected transport). Correctness intact (interp serves byte-identical, I7). Reviewer's exhaustion: 98 fresh probes green (concurrency/lifecycle — dedup inflight, register×2=1 compile, 2048→4096→8192 growth with byte-exact fallback per crossing, idle-terminate+re-spawn; panel DOM — rAF debounce 6→1, repeated addToChart, open/close/reopen 1 dialog; seam under mutation — setSeries→setLive replay≡batch, gen-mismatch clean, re-cold ×3, macd multi-col, 0 new wasm instance on same-bucket re-cold); correctness/leak class exhausted, throw-at-boundaries was the residue | `9e3d0722` |
| 3 | 1 finding (LOW, 0 correctness impact, unreachable via the built-in worker) — the THIRD sibling of the transport lineage (return {ok:false} → throw/reject → RESOLVES null/undefined): the pass-2 try/catch wrapped the transport INVOCATION but the `if (!res.ok)` deref sits after the try, so an injected transport violating its `Promise<FluxCompileResponse>` type by resolving null/undefined threw at res.ok → unhandled rejection + whenIdle throw + stuck slot. Fixed with a `!res || typeof res !== 'object'` guard mapping onto the transient path. Narrow residue (only null/undefined broke; 42/'x'/{}/{ok:false} already fell to clean failed). Reviewer's near-CLEAN pass: prose-vs-code audit 24/24 claims TRUE (single attachCompiledFlux, cols.rev opt-in, dedicated live instance, binaryen 0/1168 modules off chart-boot, 30s idle, full-state restore, additive seam native 9/9); suite adequacy 8/8 mutations bite, 0 vacant; 153 fresh-seed differential comparisons + engine-core replay = 0 byte divergence | `f2cc5902` |
| 4 | 1 finding (LOW, 0 correctness impact, unreachable via the built-in worker) — the FOURTH and LAST sibling of the transport lineage: the file's only two `new Uint8Array()` (transport :329 + IDB twin :295) threw on non-coercible bytes (bigint/symbol) — an injected transport violating bytes:ArrayBuffer OR a tampered IDB record → unhandled rejection + whenIdle throw + stuck slot; the pass-3 guard let an ok:true object through. Reviewer honestly bounded the class: exactly 2 sites, one fix pattern. Fixed with a `safeAttach` helper (try/catch around new Uint8Array + attachCompiledFlux → null) at both sites: transport garbage → transient (re-kickable), tampered IDB → clean miss. The other IIFE awaits (sha256, idb*) are non-rejecting by construction — lineage now TRULY closed at 4 variants (return{ok:false} → throw/reject → null-resolve → ok:true-garbage-bytes). Reviewer's confirmation pass otherwise near-CLEAN: cold E2E fresh process 12 scripts×2 sets = 0 divergence (compile+gate ≤101ms); real-browser panel (knob editable via param popup + recompute, reopen 1 dialog, 2nd script coexists, 0 console error) | `69efa826` |
| 5 | 1 finding (LOW, 0 correctness impact) — a NEW seam, NOT a 5th transport sibling: `entryOf` computes sha256Hex(source) UNCONDITIONALLY, before sourceToDag's non-string guard; a Symbol / throwing-toString source makes te.encode throw → a rejected entry.hash promise never awaited (register returns early) → unhandled rejection. Internal inconsistency (sourceToDag defends non-string, entryOf pre-empts it). Fixed with a typeof-string guard atop register (delegates to the guarded path, no hash promise). Reviewer PROVED the transport lineage EXHAUSTIVELY closed by enumeration (every IIFE await guarded/non-rejecting incl. idbPut quota→onerror-swallowed) and all new-territory angles CLEAN: macd 3-series through the REAL createEngineCore byte-≡ interp under checkpoint replay + 8-step committed/live setLive + a mid-live capacity crossing (2056<2057→2060, liveNulls 0→1, byte-≡ fallback then recompile 4096) with no half-state; panel citizenship (id-collision last-wins, same-source=1 compile, usable after add-error, assert-only=graceful, 0 console error); D2 presentation IDENTICAL direct-vs-service; sink-f32 RunLike interp≡wasm byte-≡ | `7f73763d` |
| 6 | **CLEAN (candidate 1/2).** The reviewer refused to manufacture a 6th API-robustness nit and adjudicated both classes exhausted: FUZZ correction ~1650 fresh-seed comparisons on TWO disjoint bases (0x6510DA7A+i: 120 scripts/246 defs/618 byte comparisons, 120/120 served in WASM; 0x5EED0000+i: 110 scripts/490 comparisons; +12 via the REAL createEngineCore/162 checks; +508 cols.rev adversarial-sequence checks) through the FULL service vs compileFluxIndicator direct = **0 divergence**, all served wasm. Pass-5 counter-verified (13 hostile non-string forms incl. throwing-Proxy → clean ErrParse, 0 unhandled rejection; macd/bollinger-3-col/heterogeneous through real engine-core byte-≡ at checkpoint 1023-1025 & bucket 2047-2049 borders; D2 presentation IDENTICAL direct≡service on 6 scripts). Transport lineage re-confirmed closed; the one non-safeAttach `attachCompiledFlux` (attachLive.make :400) is total-by-construction (validated+instantiated bytes, {ok:false}→liveNulls) — not a sibling. Correctness class EXHAUSTED (byte-exact under massive hostile fuzz, checkpoint replay, capacity crossing, live mutation); robustness-boundary class CLOSED | — |
| 7 | **CLEAN (2/2) — STEP 6 CLOSED** (7 passes, 5 LOW purged). Confirmation pass, independent means/seeds: fuzz 0x0FEEDBAC+i (30 scripts/86 f32-series comparisons, all WASM, 0 divergence) + fresh-process 0xC0FFEE00+i (20 scripts, 0 divergence + 0 unhandledRejection + 0 uncaughtException); a 48-mutation cols.rev adversarial sequence on the REAL createEngineCore (replace/grow-tick/setLive) × 200 byte checks on BOTH the batch-fallback and REC-checkpoint paths = 0 stale cache; code frozen since pass-5 (git diff = docs only). AS-BUILT TABLE AUDITED: 6 sub-deliverable + 5 pass commits all exist, summaries ≡ diffs, 3 sampled in depth (reqId+transient, safeAttach ×2 sites, string-guard atop register) — no over/undersell; attachLive.make's non-safeAttach attach is total-by-construction (validated+instantiated bytes → liveNulls). Full real-browser user journey: open panel → knobbed script → Vérifier → Ajouter → edit knob via param popup (14→21, label+path live) → remove — 1/1, 0 console error. Attestation: validated IS served (single attachCompiledFlux, I7), LIVE≡BATCH + cache invalidated by construction, both classes exhausted | — |

### Step-5 review loop (wasm.ts + gate I7 — same protocol)

| Pass | Verdict | Fixed in |
|---|---|---|
| 1 | 1 finding (MED, proven by clamp-removed mutant) — the gate corpus never drove the stdev `vv<0` catastrophic-cancellation branch for most periods (incl. the default 20): a clamp-less module PASSED the gate at p∈{2..8,10,11,19,20,24} (CI's firewall covered p=4 only — the net held by tests, not by the gate's own per-compile promise). Fixed at the root: adaptive quasi-constant PEG zone M in buildGateCorpus (dither 1e-10 on ALL OHLCV columns, FINITE 1e6 spikes — dense prime-step zone for small periods + 2 isolated spikes spaced maxLen+41 for large ones) + a self-validating coverage test (reference shift-origin recurrence reaches vv<0 on a fully-finite window IN the corpus for p ∈ [2..30] ∪ {40..10000}) + mutant counter-proof (clamp-removed emitter now BLOCKED at every tested period, real emitter passes). Reviewer verified everything else by execution: ~130k differential comparisons (4000 fuzzed programs × 32 hostile datasets), all 12 kernel mirrors traced op-by-op, memory/layout airtight (reset idempotent, snapshot cannot corrupt i32 cells, 500k-bar addressing), 6/7 emitter mutations blocked by the gate with the 7th (advance-only swap) caught by the live pass, emission deterministic | `7172f977` |
| 2 | 2 findings (1 MED — the pass-1 class SISTER; 1 LOW contract) + 1 owner-found THIRD sister, all purged. (a) MED: rsiVal's CONSTANT arms (flat→50, monotone→100) were never emitted by the gate corpus for p≥6 — a 50→51/100→99 mutant PASSED at rsi(9/14/20). (b) Owner (proven by mutant BEFORE fixing): seed-interruption-WITH-PROGRESS (hole at 0<run<p) was never observable for p≤256 (the seed completed inside B before the first lace) — the hole-during-seed branch only ever executed at already-zero state: an ema mutant KEEPING run/sum on hole passed at ema(5/14/20/50). Root fix = corpus HEAD redesign: A2 [finite,HOLE,finite,finite,HOLE] (interrupts every seed at run=1 then run=2; trailing hole restarts the next seed fresh) → A3 FLAT all-column-pegged seed window of maxLen+2 (rsi seed window entirely flat ⇒ avgGain=avgLoss=0 EXACT ⇒ arm-50 emitted at seed, any period) → A4 strictly-monotone pegged ramp ×32 (avgLoss stays exactly 0 ⇒ arm-100 from the first rise). Sister SELF-VALIDATION test added (reference recurrence emits flat50≥1 ∧ mono100≥1 ∧ interrupts≥1 seed-with-progress for p∈{2..10000}); mutant counter-proofs: all three sisters BLOCKED at every tested period, real emitter passes everywhere. (c) LOW: run() threw an internal RangeError on unequal column lengths (contract says WasmRunOk|RunError; the sibling n>cap guard returns RunError) → clean guard + test. Pass-2 also counter-verified pass-1 airtight (independent mutant rebuild, K-zone raw-NaN injections survive M, gateCorpusLength ≡ actual construction up to 31914, byte-determinism ×2) and proved: 900 fresh differential comparisons 0-divergence, adversarial numerics (subnormals/±MAX/Inf-forever) byte-exact, wrapper/checkpoint surface correct (cross-instance restore memory-safe, interleavings, input-id garbage), stdev anchor-on-non-finite adjudicated don't-care (translation-invariant variance, byte-proven) | `c2d5c9a1` |
| 3 | 1 finding (MED — the FOURTH sister, proven by 2 mutants) — the rsi SEED window always fell inside the flat A3 zone (the pass-2 fix) ⇒ seed Σgains = Σlosses = 0, making the seed's avgGain/avgLoss split AND the changes-ring pushCount gate-invisible: "seed g/l swapped" and "pushCount frozen" mutants PASSED at rsi(14) and rsi(200) (real divergence on mixed data: 59.55 vs 40.45 / 100). The reviewer framed a tension to adjudicate (arm-50-at-seed ⟷ mixed seed are mutually exclusive on ONE stream; post-seed arm-50 infeasible at P=10000). DISSOLVED by MULTI-CORPUS: run() re-seeds per call — the gate now runs the main corpus (flat seed → arm-50, batch+live) THEN buildMixedSeedCorpus (maxLen+32 bars, unequal-amplitude zigzag from bar 0 ⇒ every seed window has g≠l, max ≥ 1e-15). No compromise, no relaxed assertion, +2 short runs (~1 ms). Sister self-validation extended (mixed-seed imbalance proven by reference recurrence for p∈{2..10000}); mutant counter-proofs: both blocked at p∈{2,14,200}, real passes. Reviewer's mutation table: 23/25 semantic mutations killed by the gate (the 2 survivors = this finding); W1 (advance without increment) caught by the LIVE pass alone — the advance seam is genuinely under gate; W4 (snapshot non-canonicalizing) caught by TESTS by design (serialization is wrapper-side, outside the gate's remit). Same-day batch (owner directives): Binaryen optimization now MANDATORY (pinned O3 pipeline, O0≡O3 leg — decision 6 evolved) + dead `sign` entry purged from dag MATH_FNS (unreachable: infer rejects upstream, frozen stdlib has no sign) | `d67b2a48`+`ecf4b0e7`+`25f1ea26` |
| 4 | **CLEAN (1/2).** Pass-3 counter-verified airtight (seed mutants independently re-derived and BLOCKED down to p=2; seedGL a faithful kRsi mirror; mixed-seed imbalance g≠l∧max≥1e-15 over a DENSE 305-period sweep; mixed.length ≤ cap at all 305 — run(mixed) can never overflow). OPTIMIZE counter-verified: pinned pipeline deterministic ×2 in-proc + ×2 fresh-proc over 78 programs AND under deliberately CORRUPTED binaryen global state (the emitter re-establishes O3/shrink0/fastMath(false)/MVP each call); O0≡O3 leg sound (layouts identical, independent per-variant reads agree); 6 mutations replayed UNDER the optimized pipeline all BLOCKED; 240 fresh differential programs × 2 hostile datasets 0-divergence; memory min=max preserved (grow throws 78/78), exports/imports exact, NO name/producers/custom sections, **0 post-MVP opcodes** (no memory.fill even where tempting); 10 pathological programs + 3 reject paths → 0 throws. Optimizer-as-adversary: WAT op-count scan across all 78 modules O0 and O3 — **0 f64.min/f64.max/f64.copysign anywhere** (the A8 select chain survives O3), f64.nearest count unchanged. 'sign' purge verified (infer rejects, no orphans, parity test still bites) | — |
| 5 | 2 findings (both LOW) — the CLEAN streak resets. (a) VACANT GUARD (the step-3 pass-3/4 class recurring): the snapshot-canonicalization witness saw ZERO NaN state cells at its snapshot point (close[20]'s raw 0xFFF8 was evicted from every ring long before bar 200; the test comment was factually false) — a canonicalization-removed mutant passed the ENTIRE suite, FALSIFYING the pass-3 row's claim « W4 caught by TESTS by design » (recorded here as the correction). Fixed with a SELF-VALIDATING witness: raw payload 0x7FF8…001 bit-injected at the LAST close, transported via run() (bitCopy → f64.load/store, bit-preserving BY WASM SPEC — never advance(): the JS boundary may canonicalize payloads, the spike's own lesson) ⇒ rsi.prev AND cross.prevA carry the payload, nanSeen ≥ 2 asserted + canonical equality; mutant counter-proof: 2 raw-payload cells unmasked. (b) DEFENSIVE totality: compileDagWasm/emitDagWasm are EXPORTED APIs — 3 forged impossible dags threw (deps=-1/self-cycle → TypeError in the unguarded oracle call; delay<0 → RangeError on negative layout offset) → validateDagShape at emitDagWasm entry (dense ids, strictly-topological deps d<id, delays ∈ [0,N_max], sinks in-graph); 8 forged forms = clean /dag forgé/ reject, 0 throws, no over-reject. Reviewer's exhaustion verdict: the GATE-coverage class is exhausted by construction (self-validations × mutants × multi-corpus × 305-period sweep); the one new angle was the wrapper/serialization boundary — exactly finding (a). Everything else airtight: pass-4 sample counter-verified (determinism ×2 fresh-proc, 0 f64.min/max/copysign in WAT with a source-level min/max program, clamp mutant blocked under O3, mixed g≠l over 30 periods), corpus zone accounting EXACT (Σ zones ≡ gateCorpusLength = 1953+4·maxLen for maxLen ∈ {2..10000}, K injections never overwritten, A3 is the seed window at maxLen=10000), suite adequacy census 0 tautologies with load-bearing degradations proven for 6 key tests, 27 fresh differential programs 0-divergence. Same batch: parse-gate.ts added to tsconfig (inventory gap — the « absent file = silent zero typecheck » gotcha, verified clean before adding) | `b5c437a0`+`18cfd9cd` |
| 6 | 1 finding (LOW) — the totality guards validated VALUES but not structural PRESENCE: a null-ish forged dag (node.o=null, deps=null, paramDeps=null, sink.deps=null) threw TypeError BEFORE the guards, falsifying the guard's own « never an uncontrolled throw » claim; sibling: run() threw on an ABSENT column (the pass-2 guard bit on short, not missing) and on null data. Fixed at the root: presence guard FIRST in validateDagShape (root arrays, per-node non-null/o/deps/paramDeps arrays, per-sink), run() data/column-presence RunError, restore() instanceof guard (throw stays — documented contract — but always controlled). +7 forged forms in the suite (15 total, all clean /dag forgé/, zero over-reject), absent-column/null-data RunError witnesses, restore(null) controlled. Reviewer counter-verified pass-5 airtight (serialization witness BITES: mutant leaks 2 raw payloads, real canonicalizes; parse-gate REALLY covered via --listFiles + injected-error-seen) + cold e2e 30 runs 0-divergence + 258-op call-order stress coherent (restore→run resets first, no state leak) + double-compile byte-identical with 2 coexisting instances | `194a032b` |
| 7 | 1 finding (LOW) — `advance(bar)` was the THIRD handle method dereferencing a caller object and the only one left unguarded after pass-6 (run→RunError, restore→designed throw): advance(null) threw a raw TypeError — the exact anti-pattern the restore guard eliminated. Fixed: controlled throw mirroring restore (returning false would conflate « capacity full » with « bad input »); advance({}) stays a coerced na-bar (defined — the wasm ToNumber boundary). Owner self-audit BEFORE this pass had already caught and fixed the OPTS brothers (capacity NaN escaping the CAP_MAX guard → corrupted layout RangeError; fractional/negative capacity; non-Map inputs throwing at the first knob; malformed opts.data read before run's guard) in `fb5cce9b` — one review pass saved. Reviewer's exhaustion verdict after 7 passes: totality-API class CLOSED at this last sibling (15 forged dags + 6 forged opts re-verified 0-throw; throwing _imports/inputs.get callbacks = the CALLER's throw faithfully propagated, non-defect; snapshot-on-failed-instance unreachable); capacity borders 84 batteries no off-by-one (last slot C−1, cap==gateLen, batch→live seam at the last slot); gate VERDICT deterministic cross-process (12 programs same bytes + same report; 3 known mutants blocked with IDENTICAL sink/col/bar diagnostics); fresh fuzz 200 programs ×2 hostile sets + 50 live + a 39-column maximal program = 0 divergence | `21feb727` |
| 8 | 1 finding (LOW, cosmetic doc-drift — the pass-5 « overselling comment » class, pure prose) — the wasm.ts HEADER still said « no optimize passes » (pre-evolution strategy): commit ecf4b0e7 updated the inline comment, decision 6 and DESIGN §3 but not the header determinism clause. Fixed to the real pinned policy; zero behavioral impact (proven: blame across 4 sources + the live O0≡O3 leg). Reviewer counter-verified pass-7 at the byte (6 non-object advance forms = controlled throw; {} = counted na-bar; legal path unchanged — live 100 bars ≡ batch ≡ interp ×4 heterogeneous programs); ALL pinned numbers independently recomputed (23/20/4/2 cells, 20005 state, 1953+4·maxLen, nanSeen=2 legitimate at cells 19/24, fuzz kept=24); 30 co-retained modules correct post-GC; interleaved compiles byte-identical (binaryen globals re-set); the dag NEVER mutated by compileDagWasm (deep-compare); fresh fuzz 60 programs ×2 hostile sets ×(batch+live) 0-divergence; gate non-vacuous out-of-suite. FINAL exhaustion verdict: no reason not to close at the next CLEAN pass | header fix |
| 9 | **CLEAN (1/2).** The pass-8 class closed by a GENERALIZED prose-vs-code audit: 28 verifiable claims (full header bullet-by-bullet, kernel/guard/corpus-zone comments, test descriptions, all 8 as-built derived decisions) each proven by execution or cross-read — ALL TRUE (incl. Node-only import graph verified: wasm.ts imported only by itself+suite, indicator.ts routes interp with 0 wasm refs; 0 mutable wasm globals; no custom/name/producers sections; gate cost measured 28 ms). Closing differential fire on NEVER-USED seeds (0xD1CE+i): 80 fuzzed programs × 2 fresh hostile sets × (batch + live) = 320 comparisons + 15 knob-override trials (incl. out-of-range clamp) = 0 byte divergence; free sweep 12/12 (maximal 12-kernel program, capacity==gateLen exact bound, close[1][1]≡close[2] metamorphic, period=1 sweep, cross-instance checkpoint resume byte-exact) | — |
| 10 | **CLEAN (2/2) — STEP 5 CLOSED** (10 passes, 8 findings purged; ~371k cumulative byte comparisons, 0 divergence). Confirmation pass with INDEPENDENT means (own wasm binary parser, own seeds ≠ all prior): 6/28 pass-9 claims re-proven (A13 Σcells = stateWidth−1 exact incl. 20004 at sma+delay 10000; globals section ABSENT from every module; Node-only import graph at the byte — imports are detmath functions only; zero custom/name/producers sections; 0 f64.min/max/copysign in O0 AND O3 WAT, f64.nearest present; gate cost median 18 ms). AS-BUILT TABLE AUDITED (the étape-4 closure pattern): 11 referenced commits all exist, 4 sampled in depth — every row's summary ≡ the real diff, numbers included; no row oversells or undersells. Final fire: 66+40 fuzzed programs × hostile sets × (batch+live+continuation) + 25 knob-overrides + 3 cross-instance checkpoints + 3240 O0≡O3 comparisons + 6/6 import sabotages blocked with precise diagnostics (positive control passes) = 0 divergence. Attestation: the VALIDATED is the SERVED (gate re-validates the exact instance per compile); LIVE≡BATCH by construction (one $step, canonical-na at observable boundaries, checkpoint = one portable memcpy); determinism safe WITHOUT trust (O3 re-gated + O0≡O3 leg, A8 chain survives O3, det-math pinned, emission pure ×2-process) | — |

On x64 (arithmetic NaN = 0xFFF8, spike lesson) the native `momentum` LEAKS the input NaN's
sign through f64→f32 at holes while flux canonicalizes — the `change≡momentum` gate could
diverge by ONE f32 sign bit on that arch. Flux is the MORE canonical side; if the gate ever
runs on x64 CI, scope the hole-indices comparison to NaN-equality (not bit-equality) for
the NATIVE side only.

## Q1-Q4 batch RE-VALIDATION (owner rule: re-validate after every fix) — CLEAN

313 programs old≡new byte-identical (diagnostics+annotations+DAG+interp bytes); the infer
iterative spine proven byte-equivalent to the old recursion (combineBinary = old body
verbatim); f24 tower = 40 ms; RangeError net cleared (zero non-depth RangeError sources);
expansion budget cleared of false positives (2^15 linear calls pass; only genuine
exponential fan-out trips); docs≡code exact (both ×64 ceilings + 1024-at-graph + counters).

## Owner decisions 2026-07-02 (Q1-Q4, settled with the owner)

- **Q1 Mem_max**: per-instance state ceiling = the STRUCTURAL bound maxNodes×N_max (~82 MB
  legal worst-case; typical scripts use KB — rsi-14 = 20 cells + 1 header, per the step-5a
  reconciliation to REAL stepper cells). No tighter constant. Real footprint = the exact
  A13 plan, declared `Memory min=max` at the WASM module (the cap IS the allocation).
  Checked at compile (static) + INSTANTIATION ('dyn') — never mid-run.
- **Q2 deterministic verdicts**: accept/reject depends ONLY on deterministic counters (infer
  expansion budget MAX_NODES×64 — implemented, f24 tower: 67 s freeze → clean ErrTotal; DAG
  construction ceiling ×64). The '2 s build timeout' reclassified: editor-UX cancel, never a verdict.
- **Q3 I6/f32 boundary**: f64 masters end-to-end (interp + WASM = the I7 surface); f32 ONLY
  at the sink adapter via pinned Math.fround. FACT: the chart bar-store is ALREADY Float64Array
  — only indicator columns are f32 (kernel storage) + GPU buffers (hardware). Future f64
  display = remove the fround at the single seam; masters kept, zero precision ever lost.
  I6 today = byte-compare at the f32 surface; f64 byte-compare ALREADY holds vs f64-native
  primitives (rollingSum, 0-ULP over 10k bars proven).
- **Q4 budget authority**: maxNodes=1024 judged at the GRAPH only (dag.ts); infer AST guard
  relaxed to ×64 anti-DoS. Bonus: the relaxation EXPOSED a latent totality bug — infer's
  recursive binary spine crashed ~2000 terms once unmasked → iterative left spine (mirror
  of the dag fix) + RangeError net in inferProgram.

## Review-oracle lesson (pass-6)

A golden created blindly BLESSES current behavior: the `plot … as z` phantom-alias bug hid
5 passes inside `golden-ast/03` + a doesNotThrow-only corpus smoke. Countermeasures now in
place: per-file DIAGNOSTIC goldens (corpus/golden-diag/*.diag.json, reviewed at creation),
and golden refreshes are review-gated (« GOLDEN_UPDATE=1 après revue »).

## Open (tracked as session tasks #6-8)

- **#7 maybe-na**: variant-kinded synths get a `maybeNa` provenance flag (⊥-branch joins,
  delay/safe-nav/index sources) so [Match] can demand the `na`/`_` arm — lands with the
  post-pass-4 batch.
- **#8 flat-expr degradation** (root-caused): the stratified-template binary encoding keeps
  ~17 LR stack frames per term; @lezer/lr force-reduces at `Rec.CutDepth=8400` (dist:1437)
  ⇒ error nodes from ~500 terms in ONE expression. No legal script (≤ maxNodes=1024) is
  affected; fix = flatten the binary chain to the idiomatic Lezer encoding (`expr !prec op
  expr` + @precedence) while keeping the nb* mixed-position strata — scheduled right after
  the review loop closes (touches flux.grammar + CST goldens).
- **#6 docLink**: field + anchors when the first §17-style pages exist.
