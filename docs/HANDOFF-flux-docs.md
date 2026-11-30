# HANDOFF — Flux Language & FDK documentation campaign

> **READ FIRST.** Worktree **`<worktree>/flux-docs`**, branch **`flux-docs`**
> (base = `wyckoff-game-draft` @ `875d0e7cd`). Work HERE only — **never edit
> `~/Documents/m0trading-game-draft`** (shared, concurrent sessions). **No push / no merge /
> no deploy without explicit owner GO.** Commits granular (one wave = one commit, stage named
> files only, chain add+commit in ONE shell call).
> Memory file: `<local agent archive>`.

## 1. Mandate (owner, 2026-07-12)

Write the complete, polished documentation of **Flux + the FDK** under `docs/flux/`:
grammar, syntax, samples, type system, semantics, memory layout, runtime, optimizer,
concurrency, packages, every FDK pillar API — "everything expected from a strongly engineered
language". **Well-explaining SVG diagrams** throughout. English (repo rule: docs = EN).

Owner constraints (verbatim intent):
- **No comparisons to Pine Script / TradingView / any competitor** — never discredit; Flux is
  positioned as a **general web-app framework language with specializations** (charting =
  flagship specialization, not the definition).
- **Read each Flux plan** so ALL APIs are described.
- **≤ 5 fable agents at once** (waves of 5).
- **Hardest tasks first**; deep-read plans before writing; **handoff updated between steps**.

## 2. State — update this table after EVERY step

| Step | Status |
|---|---|
| Scaffolding: `docs/flux/STYLE.md` (binding style contract + frozen file map) + `docs/flux/assets/four-planes.svg` (diagram exemplar) | ✅ `2e9027540` |
| `docs/flux/README.md` (landing: map, reading paths, status matrix, conventions) | ✅ `d0a8824d8` |
| **Wave 1** — core reference: reference/{lexical-structure, grammar, kinds, operators, inference, time-and-state}.md + book/{01,02,03} + 14 SVGs | ✅ `426ea39bb` (fable agents died on the session cap after writing 7 of 9 pages; the orchestrator wrote inference.md + book/03 + 10 SVGs) |
| **Wave 2** — HARDEST: reference/app-plane.md `a5afce0fd` · internals/host-integration.md `917bab0e4` · internals/memory-model.md `a489070ce` · internals/compiler-and-runtime.md `da0c8872a` · fdk/display.md (+ 10 SVGs) | ✅ written by the orchestrator (Opus) — display committed with r1 fixes |
| **Validation r1 on wave 1** — 3 opus adversarial validators (kinds/operators/inference · lexical/grammar/time-state · book+README+14 diagrams) | ✅ **DIRTY on all 9 artifacts**, ~30 real findings, ALL FIXED `b68a9d85a` |
| **Validation r1+r2 on waves 1+2** — 6 opus adversarial rounds run | ✅ kinds.md and memory-model.md are **1/2**; everything else DIRTY → fixed. ~70 findings total. |
| **Wave 3** — ✅ ALL WRITTEN: book/04-the-four-planes `51154f8b2` · reference/canvas + reference/transitions `51154f8b2` · fdk/compute `+ table-soa.svg` · fdk/net · internals/optimizer + internals/concurrency `+ scheduler-levels.svg` | ✅ |
| **Wave 4** — ✅ ALL WRITTEN: fdk/{units, asset-currency} (orchestrator) · fdk/{collections, color} · fdk/{text, i18n} · fdk/{host-services, server} (3 opus writers) + 3 SVGs | ✅ |
| **Wave 5** — ✅ ALL WRITTEN: fdk/index · guides/{guarantees, faq, editor, cookbook, glossary} · internals/packages + 2 SVGs | ✅ |
| **Wave 6** — integrity sweeps: bans ✅ · parse traps ✅ · SVG well-formed ✅ (33) · links ✅ · **kernel arities vs the shipped engine ✅** (6 real errors found) | ✅ |
| **Wave 7a** — r1 on the 20 pages never reviewed + the seal round on kinds/memory-model: **5 opus validators, ~80 verified findings** (2 CRITICAL on net.md alone) | ✅ all reported |
| **Wave 7b** — the consolidated fix pass: 5 opus fixers + the orchestrator on net.md and the 6 core-reference pages. **Every finding fixed and executed.** The gate went 55 → 0. | ✅ |
| **Wave 7c** — seal round **S1**: 5 opus validators over all 37 pages + 33 diagrams. The corpus now executes end to end, so the round hunts what a machine cannot read: prose fidelity to the plans, status labels, cross-page coherence, diagram geometry. | ⏳ **RUNNING** |
| **Wave 8** — **DEPTH**, then the two seal rounds. See the sequencing note below — it is the thing to get right. | ⏳ **RESUME HERE** |

### ⚠ SEQUENCING — do not seal a page you are about to rewrite

**18 of the 37 pages are below STYLE §5's 300-line floor**, and they are not marginal ones:
`transitions.md` is 119 lines and `canvas.md` is 197 — **two of the four planes**. Also thin:
`fdk/index.md` (138), `asset-currency.md` (161), `faq.md` (167), `units.md` (179), `editor.md`
(181), `book/04` (194), `guarantees.md` (194), `glossary.md` (210), `compute.md` (222). The owner's
mandate was *"every technical part must be well described"*, and half the corpus does not yet meet
the contract's own floor.

A 2-CLEAN seal on a page that is then rewritten is **wasted work** — any edit resets the streak to
zero. So the order is:

1. **S1 reports** (running now) — collect the findings.
2. **One combined edit pass**: fix every S1 finding **and** bring the thin pages to depth, from the
   plans, in the same commit per page. The pattern is established and it works — `optimizer.md`
   went 164 → 335, `concurrency.md` 138 → 286, `packages.md` 159 → 242, `compiler-and-runtime.md`
   249 → 302, all from plan-sourced material with **zero padding**. Never pad: if a section has no
   normative source, it does not belong on the page.
3. **Then S2, then S3** — two consecutive CLEAN rounds on the *final* content. That is the seal.

**Also queued for the combined pass: 18 diagram-geometry defects**, found by the new
`scripts/check-flux-svg.mjs` on figures that three adversarial rounds had called clean —
`delay-window` has a caption ending at **1058 on a 960 canvas**; `inference-walkthrough`'s two
right-hand panels are drawn at `x=740` while every line of their text starts at `x=700`, so each
line begins **40px outside its own frame** (their correct sibling sits at `x=676` with the same
text, which is how you know `740` is the typo); `five-descriptors`, `kind-lattice` and
`drawlist-chain` have lines 30–60px out of their boxes.

### ⚠ MERGE 2026-07-14 — game-draft merged in; the engine moved under the campaign

`wyckoff-game-draft` was merged into `flux-docs` (clean, no conflict). The engine and plans changed
materially, and **the merge changed real answers** — several earlier "unimplemented" errata are now
resolved, and new ones appeared. What a resumer must know:

- **`maxNodes` 1 024 → 3 072** (owner 2026-07-13) — the three doc sites are fixed.
- **`decimal` is now implemented** (`src/flux/lang/decimal.ts`): namespace is `decimal.div` +
  `decimal.round(x, scale)` only (2 args, half-even) — **not** `quantize`/`allocate` (both were
  invented; cookbook fixed). It also now type-checks past representation tags, which caught
  `decimal price + decimal price` = `[ErrDim]` (a price is a point; kinds.md fixed to add a `pv`
  amount).
- **`stateful` now SHIPS** and demands a **record** seed (`[ErrArg]` on a scalar). The earlier
  finding "label stateful Post-v1 / it is absent from the engine" is **void**.
- **`spring` is a ONE-arg kernel** — `spring(target, k?)` was wrong; the stiffness `k` is Post-v1.
- **A record has no delay rule** — `bollinger(…)[1]` is `[ErrArg]`; project before delaying.
- **`series()` now projects OHLC fields** (the new `Bar`/`Tick` host-opaque sorts, lang §C31 journal
  amendment #2), so `series(...).toTable(n)` may need rework — under fdk agent review.
- **New plans**: `DESIGN-flux-zero-alloc-datapath.md` (the §A13 peak-not-sum / in-place donation /
  per-worker arena material — memory-model.md's in-flight fix aligns with it), `simd-kernels`,
  `factorisation`. net/display/collections/lang plans grew; a full re-validation of the prose
  against the CURRENT plans is a follow-up round, not yet done.
- **Gate**: two blind spots closed (import-alias binding; `last`/`cols` representation-hook names)
  and it now runs against the new engine. `check-flux-svg.mjs` gained ARROW + MOTION legs.
- **New: STYLE §7 permits ANIMATION** (owner directive) — meaningful CSS motion, mandatory
  prefers-reduced-motion, the travelling-pulse technique; **`tea-loop.svg` is the animation
  exemplar**. Rollout map in the diagram-review (top 5: soa-ring, inference-walkthrough,
  liveness-peak, scan-feedback, app-slotmap); 16 figures deliberately stay static.

### 2-CLEAN scoreboard (owner rule: a page SEALS at 2 consecutive CLEAN rounds; any edit resets it to 0)

**Every one of the 37 pages has now been through at least one adversarial round, and every finding
is fixed.** The streaks below are therefore all `0/2` — an edit resets the streak, and the fix pass
edited nearly everything. What has changed is the *starting point* of the next round: it now runs
against a corpus whose samples all execute, so a round has to find something a machine cannot.

**Round S1 is complete — 6 opus validators over all 37 pages and 33 figures.** They ran against a
corpus whose samples all execute, so they hunted what a machine cannot read. They found **~55 page
defects and ~20 figure defects**, including **five CRITICAL**. This is the real state:

| Streak | Artifacts | What it means |
|---|---|---|
| **1/2** ✅ | reference/lexical-structure · internals/compiler-and-runtime · fdk/{host-services, server, text} · guides/{guarantees, faq, glossary} · README · book/01 | **CLEAN at S1.** One more CLEAN round seals them. **Do not touch them** — an edit costs the streak. They are short by the §5 floor (README 140, faq 167, guarantees 194, glossary 210), but a landing page, a FAQ and a glossary are short *genres*, not thin chapters. Padding them would trade a seal for nothing. |
| **0/2** | everything else (27 pages + the figures) | DIRTY at S1. They take the fix pass, and then need **two fresh CLEAN rounds**. |

### The five CRITICAL, in the order they matter

1. **`live()` is placed wrong in `book/04` and `cookbook.md`.** Both print `plot ema(live(close), 20)`
   as ✓. It is `[ErrFirewall]` — an ANALYSIS kernel consuming a forming value is the exact case the
   plan names (*"valeur consommée par un calcul d'analyse `rsi(live(…))`"*). `live` **wraps** the
   calculation: `plot live(ema(close, 20))`. Four other pages get it right, and both offenders
   contradict themselves two lines later. **The gate cannot see it — `live` is `[ErrUnbound]`.**
2. **`memory-model.md` claims a shared compute module "ships today".** It does not: there is no
   shared `WebAssembly.Memory` anywhere (`grep "shared: *true" src/` → nothing), every module
   declares its own internal memory (`wasm.ts:492 setMemory(pages, pages)`), and `concurrency.md`
   says so in as many words — *"That is a real design and it is not this one."* **This was the
   orchestrator's own fix, wrong.**
3. **`kinds.md`'s error doctrine, still wrong after being fixed.** A **dimension** mixture in a
   branch never reaches `⊤` at all — it erases to `quantity` (`[WarnBranchDim]`, soft). A
   **cross-sort** join *does* produce `⊤`, and that is hard. The engine confirms all three cases.
   **Also the orchestrator's own fix.** The seal round exists for exactly this.
4. **`net.md`'s flagship seam never folds the stream.** `bars(tf("1m")).toSource(…)` passes a
   *clock* into the slot that wants the *stream* — the plan's chain is `subscribe(…).bars(tf(…))`,
   receiver-first. The socket is opened and never read, and `feed` is a dead binding.
5. **`cookbook.md`'s `app watch` does not compile** — it emits `PlaySfx` without the `sfx`
   capability, which the page itself calls a compile-time `[ErrCapDenied]`. Same defect in
   `app-plane.md`'s flagship counter, and `book/03`'s counter subscribes to `OnTick` under an
   **empty** manifest.

### ★ THREE GATE BLIND SPOTS the round exposed — close these before S2

The gate is CLEAN (`parse 0 · kind 0 · arity 0 · bans 0 · links 0` over 263 samples) and it still
missed all five CRITICAL. Each miss has a named cause, and each is cheap to fix:

1. **Markdown tables are never scanned.** `fisher(p0, p1, q0, q1)` in `compute.md`'s domain-library
   table collides head-on with the shipped Fisher Transform kernel (`fisher(len?)`, sourceless) — it
   would have failed the ARITY leg instantly *inside a fence*. Scan table cells and inline code too.
2. **Post-v1 pillar verbs have no arity table**, so `bars(tf("1m"))` losing its receiver is
   invisible. The fix is the allowlist the gate's own comment already proposes — but **with
   arities**, not just names.
3. **An unbound name is excused wholesale**, so a free variable slips through (`distance`, `bytes`
   in `units.md`). Same allowlist closes it.

A gate that misses the five worst defects in the corpus is not yet the gate it should be.

### ⚠ ISSUES FOUND IN THE SEALED PLANS AND THE SHIPPED ENGINE (owner-facing — NOT doc defects)

The validators executed every sample against the shipped parser **and the shipped inference
engine**. That surfaced places where the plans disagree with themselves, or where the code is short
of the plan. The pages document the language **as it runs today**, taking the qualified or shipped
spelling wherever the two diverge — a reader must be able to paste a sample and have it work. Each
divergence is recorded here for the owner to arbitrate.

**The engine is short of its plan**

1. **→ RÉSOLU (2026-07-23, tranche T2 conformité, branche `flux-conformance-1-6`).** The 15
   `math.*` scalars are now flat-prelude aliases (`log(x)` ≡ `math.log(x)`): lookup fallback at
   infer (before ErrUnbound, after user defs — D7 shadow) + `TOP_MATH` extended at the dag — same
   Sig, same route, same nodes (CSE bare≡qualified), byte-identical messages. Collision hunt EMPTY
   (15 names × bare builtins × reserved words §4.1.1 × sources × canvas). `vec./fmt./econ./fin.`
   stay qualified — erratum §4.6.3 + journal §18.6. Tests `math-prelude.test.mjs`.
   <!-- historique : « max(a,b) is [ErrUnbound] while math.max(a,b) resolves » -->
   *The docs write `math.max`, which is true under both readings.*
2. **The composite pixel anchor has no implementation.** `dataSignal + Npx` is frozen in lang §5①
   and display §4.5 (*"un constructeur de coordonnée à deux composantes … PAS une addition
   arithmétique inter-sorte"*), but `infer.ts:902` synthesises `Px` to a plain `NUM`, so there is no
   pixel sort and **any executable sample of the anchor is `[ErrDim]`**. This is why no sealed page
   carries one; the docs describe it in prose, as `display.md` already did. **→ ROUTÉ T7**
   (registre §6sexies item 13, `HANDOFF-flux-p3-canvas-t6-runtime.md`, amendement owner 2026-07-23).
3. **`live` is absent from the analysis inferencer.** Expected in itself — the plan calls it a
   *symbole HÔTE* — but the consequence is worth naming: `e @ live(tf("1h"))`, which §4.6.3 writes
   **verbatim**, cannot be type-checked, and the `[ErrFirewall]` that is supposed to guard it never
   fires (you get `[ErrUnbound]` instead). The firewall is documented, not enforced, for `live`.
   **→ ROUTÉ T7** (registre §6sexies item 14, `HANDOFF-flux-p3-canvas-t6-runtime.md`, amendement
   owner 2026-07-23).
4. **→ RÉSOLU (2026-07-24, tranche T1 conformité, branche `flux-conformance-1-6`).** `loop`'s 4th
   OPTIONAL `until` arg ((state)->signal) is wired end-to-end per the frozen §3.5 signature:
   PRE-TEST semantics pinned (recursion §3.0 — the state at the FIRST until-true is frozen; a
   converged init ⇒ 0 steps; max without until-true ⇒ round max ≡ the 3-arg form byte-for-byte).
   v1 = select-gating in the unrolled lowering (same nodes on all 3 engines, byte-identical by
   construction; the wasm loop-node `br_if` is the LATER stage-1 optimization, same byte contract).
   The until lambda must return a signal ([ErrArg] named otherwise); arity 3–4 enforced; static
   budget rule unchanged (max × body). Newton √2 golden ±until bit-equal; I7. Tests
   `loop-until.test.mjs`; mutants M-POSTTEST / M-NOGATE-SIG killed.
   ⚠ CORRECTION of this item's earlier rationalization: *"a data-dependent stop is the one thing a
   total language will not allow"* was FALSE — totality is preserved because `max` stays the static
   bound (the budget is `max × body` regardless); `until` only gates WHICH of the ≤max rounds do
   observable work (select-gating), exactly the plafond+early-exit contract of every bounded-total
   system (recursion §2). The docs should stop teaching that rationalization.
   <!-- historique : « three in the engine … no termination predicate » -->
5. **→ RÉSOLU (2026-07-23, tranche T3 conformité, branche `flux-conformance-1-6`).** `constLen =
   NUMBER | IDENT` (§4.1.2) is now honoured at every N-slot of kindExpr (vec / Map / Set / Tree /
   Deque), typeDecl RHS and parameterised aliases (C33) included: a top-level `MAX_Q = 64`
   (integer literal bind) is collected in a pre-pass (order-independent, mirroring type
   hoisting) and referenced as a capacity. A non-const IDENT ⇒ `[ErrTotal]` NAMING the ident +
   citing §4.1.2. The value flows (N_max boundary exact). Tests `constlen.test.mjs` ; mutants
   M-NOPASS / M-NONAME killed.
   <!-- historique : « raises [ErrTotal] on MAX_Q = 64 followed by vec(Verdict, MAX_Q) » -->
6. **`fmt.time` has lost its time zone.** Rule A10 specifies `fmt.time(t, pattern, zone)`; `infer.ts`
   implements `fmt.time(x, pattern?)` — **no zone parameter at all**, on a formatter whose whole
   point is a pinned, reproducible rendering of a calendar instant. *`text.md` uses the shipped
   two-argument form; `i18n.md`'s signature table still carries the plan's, and survives the gate
   only because those signatures sit in uncalled `def` bodies, which inference never visits.*
7. **→ RÉSOLU (2026-07-24, tranche T6 conformité, branche `flux-conformance-1-6`).** The key gate
   now covers BOTH routes: the table route already rejected (rowKey §3.4, full cmpOrd); the **vec
   route** (`vec.sortBy`/`topK`) accepted a string key at infer then died at lowering with a generic
   unsup — an applySig gate now rejects the A12 categorical trio **string/dir/color** at INFER
   (`[ErrDim]`). The vec predicate is DELIBERATELY narrower than full cmpOrd: MIXED numeric sorts
   (quantity join, `[close, volume]`) are SEALED legal (D4 §6/§7 goldens — the pinned order routine
   is total over f64+na), and bundle keys keep their pre-existing lowering unsup. Both routes name
   the remedy when the key is a string: « ordre string = épinglé code-point (i18n §5) : passer par
   Map/Set ». Exhaustive pre-hunt: NO sealed golden/corpus uses a string sort key (no breakage).
   Tests `sortkey-cmpord.test.mjs`; mutants M-NOGATE/M-NOHINT/M-TABLE-HINT killed. ⚑ OWNER NOTE:
   the error code is **`[ErrDim]`** (the sealed rowKey/§3.4 code), not the `[ErrArg]` this item
   hypothesised — kept for consistency with the sealed sibling gate; flagged for sign-off.
   <!-- historique : « string key type-checks clean today… spec makes the error [ErrArg] » -->

8. **`FLUX_ABI` no longer exists.** The plan describes a `FLUXC_VERSION`/`FLUX_ABI` two-literal
   lockstep; the code folded both into a single canonical toolchain cache key
   (`limits.ts toolchainCachePreimage`). *`optimizer.md` documents the shipped shape.*
9. **Large parts of the sealed kind system are design-only today**: `[ErrRepr]` never fires, and the
   representation tags (`decimal`/`period`), the asset tags, `meas[u]` and `series()` are all
   unimplemented. The docs are right to describe them — the plans are normative, and `README.md`
   carries the status matrix — but an implementer should not expect them to typecheck yet.

**The plans disagree with themselves, or with the code**

10. **The plan writes `dir == +1`; its own EBNF forbids unary `+`.** `unary = "-" unary | postfix`
   (§4.1.2), and the shipped grammar agrees. Yet the prose of §3.2.7, §4.6.2 and §8.1 all spell
   `+1`. *Every doc sample writes `dir == 1`.* **Plan erratum.**
11. **`fold` is written with two arguments in two sealed places, against a three-argument
   implementation.** `BUILTIN_PARAM_SPECS.fold` is `[any, any, lambda/2]`. But app-plane §2(ii)
   writes the replay grain as `fold(init, [msg]) == m`, and **the shipped corpus golden
   `src/flux/lang/corpus/21-representation.flux` contains `reduce: fold(cols, merge)`** — which
   fails the engine's own checker when executed. This is not a doc typo: it is an unresolved
   decision about whether the APP/representation `fold` is a distinct arity from the window `fold`.
   *`cookbook.md` keeps the plan's spelling and is the one sample the gate still reports.*
12. **`range` and `fold` collide across pillars.** `range` is both the clock constructor
   `range(box)` (lang §3.2.4a) and the collection verb `Map.range(lo, hi)` (collections §3.3);
   `fold` is the bounded vector fold, the `Tree` catamorphism `t.fold(f)`, *and* the APP-plane
   replay — three arities under one name. A qualified receiver disambiguates for a reader; the
   engine's builtin table cannot. *This made the gate's arity leg report false positives until it
   was restricted to bare prelude calls.*
13. **`topK`'s parameter order differs between plan and engine** (plan: `topK(k: lit, keyFn)`;
   engine: `vec.topK(v, keyFn, k?)`), and **UFCS does not reach a namespaced function**:
   `window(close, 100).topK(…)` is `[ErrField]`, because `topK` is not in the prelude. *The docs
   write `vec.topK(w, (x) -> x, 5)` — the engine's order, qualified.*
14. **→ RÉSOLU (2026-07-23, tranche T4 conformité, branche `flux-conformance-1-6`).** The duration
    lexer now accepts `m` (minutes) and `h` (hours), aligned with the @clock grammar (`w/d/m/h`),
    glued + ident-boundary like `ms`/`s` — `5m`/`2h` (previously parse errors → strictly additive).
    `d` STAYS `Dec` (C12 frozen); a Dec consumed where a duration is expected now gets the targeted
    hint « 1d est un décimal (C12) ; jour machine = 24h ; calendaire = days(1) » (every + checkDurSpan
    routes). Value single-source `litDurMs` (m=60 000 ms, h=3 600 000 ms exact) ; formatter munch
    mirrored. Tests `duration-lexer.test.mjs` (boundary matrix, values, consumers, hint, formatter) ;
    mutants M-NO-MH / M-VALUE killed, M-ORDER proven equivalent (the boundary guard subsumes order).
    <!-- historique : « accepts only ms and s… 24h and 5m are parse errors… docs write 86400s » -->
15. **→ RÉSOLU (2026-07-24, tranche T5 conformité — VÉRIFICATION seule, 0 code).** Both halves are
    factually closed in the shipped tree: (a) `test` IS reserved — `ReservedStmt { kw<"test"> }`
    (flux.grammar:180, anti-shadowing stub without freezing the block syntax; `test = 3` →
    parse-error « mot réservé », verified empirically); (b) the canonical formatter EXISTS
    (`src/flux/editor/formatter.ts`, P3 gofmt-style per §10.1) with its FOUR machine-tested laws —
    idempotence · parse-ISO (the §4.5 round-trip « parse→format→re-parse = AST identique ») ·
    comments all preserved · full corpus round-trip (37 .flux + 150+ doc examples) — plus the
    parse-error no-op guard. Conformity verified against §4.5's letter; no owner flag needed.
    <!-- historique : « no test token at all… formatter does not exist in src/ » -->

16. **A non-const window length** raises `[ErrArg]` in the checker; the docs and the family line in
    §3.2.5 say `[ErrTotal]`; the `[Window]` rule itself names no code. Harmless, but pin one.
17. **A non-const *delay* is the same story, inverted.** §3.2.5's family line puts *"lag non borné"*
    under `[ErrCausal]`, but the `[Delay]` rule says **`n` non-const ⇒ `[ErrTotal]`**, and the engine
    agrees. *`time-and-state.md` follows the rule and the engine.*

**Surfaced by the S1 seal round**

18. **`fisher` is two different functions, and the prelude is flat.** `DESIGN-flux-compute.md` §6 pins
    `fisher` as a price-index builder (`fisher(p0, p1, q0, q1) → ratio`, beside `laspeyres`). The
    shipped engine has `fisher` as the **Fisher Transform** — sourceless, 0–1 arguments, a golden
    (`plot fisher(14)`) and an `INDICATOR_REGISTRY` entry (`infer.ts:140`). `index.md` states the v1
    prelude is **flat — every function in scope**, so the two cannot both be `fisher`. **One of them
    must be renamed; this is an owner ruling, not a doc edit.**
19. **A `mark` has a colour channel in the plan and not in the engine.** Lang §4.3 writes
    `mark <signal>{ shape, color, anchor }`; the checker refuses it — *"le canal « color: » n'est
    défini QUE sur un bloc `plot` … Sur fill/mark il serait avalé en silence"* (`infer.ts:831`).
    *The docs follow the engine and teach the restriction.*
20. **The optimizer plan is stale against its own later sections.** §4 says renumbering is *monotone*
    (the relative order of surviving nodes is preserved). The code runs `orderForLiveness`, whose
    whole purpose is to **permute** them, and §9.2 says so — *"ordering only permutes + renumbers
    densely, and the COMPOSED remap rewires public surfaces … to O0 ids"*. What actually holds is
    narrower: the **inputs'** relative order is preserved, sinks are never reordered, and knob-cell
    stability comes from the `knobIdBack` back-map. §4 and §9.2/§9.3 need reconciling.
21. **Two sealed plans disagree on whether the palette scales are gated.**
    `DESIGN-flux-color.md` §9 puts `color.seq/div/cat/quantize` **inside** the det-math gate (H-a);
    `DESIGN-flux-display.md` §4.7 lists them as a **v1 closed constructor set**, at the status of
    `rgb`/`rgba`/`hex`. `color.md` silently picked display. **Owner decision.**
22. **→ RÉSOLU (2026-07-24, tranche T6 conformité, branche `flux-conformance-1-6`).** The three
    sources now give ONE answer, and the engine enforces it: `string` is OUT of `[CmpOrd]`
    (`DESIGN-flux-collections.md` §6 was amended by its own campaign — canonical order PER KEY SORT,
    string → code-point; compute §3.5 restricts the (β) `sortBy(keyFn)` path to `[CmpOrd]` keys;
    i18n §5 unchanged). `Map`/`Set` string keys = **pinned order without an operator** (backing
    untouched, decl passes — pinned by `sortkey-cmpord.test.mjs` §3); `sortBy`/`topK` string keys =
    rejected at infer on BOTH routes with the code-point/Map-Set remedy named (item 7). The
    justification is now the documented one everywhere the corpus looks.
    <!-- historique : « three sources, two answers… the justification is in doubt » -->

23. **`DESIGN-flux-compute.md:364` contradicts amendment A8** on the `na`-absorbing set: it writes
    `{max/min/highest/lowest/nz}`, but A8 excludes the window reducers — *"une fenêtre contenant un
    trou rend `na`, comme `sma/sum/stdev`"*. *The docs follow A8, which is the specific amendment and
    is pinned to the I6 native oracle.*

**Resolved, and recorded so it is not re-litigated**

- **`[WarnTop]` is NOT a plan contradiction** — an earlier round recorded it as one, wrongly. §3.2.5
  states the boundary explicitly: *"frontière = position arithmétique dure vs réconciliation de
  branches warn"*. An **operand is itself a demanding position**, so `close + rsi(…)` is a hard
  `[ErrDim]` at the `+`, consumed or not; a **branch join** with mismatched dimensions erases to
  `quantity` and only warns (`[WarnBranchDim]`), plus `[WarnTop]` if nothing reads the result. The
  engine implements exactly this (`infer.ts:432` excludes a poisoned `⊤` from `[WarnTop]`). §3.2.0's
  looser phrasing — *"un `⊤` dans un binding intermédiaire jamais consommé = warning"* — is what
  misled the documentation, which taught the boundary as consumed-vs-unconsumed. **Fixed in
  `kinds.md`; §3.2.0 would be clearer if it pointed at §3.2.5.**

## ★ THE GATE — `scripts/check-flux-docs.mjs`

```
node --experimental-strip-types scripts/check-flux-docs.mjs [--verbose]
```

The method, made permanent — **five legs**, all against the *shipped* toolchain, over every ```flux
fence (263 samples across 37 pages). **Currently CLEAN on all five.**

1. **PARSE** — the real Lezer grammar (`src/flux/lang/parse.ts`).
2. **INFER** — the real kind engine (`lowerProgram` → `inferProgram`). The leg that earns its keep:
   a kind error parses perfectly. It caught `ichimoku(close)` (the kernel is sourceless),
   `bollinger(…)[1]` (a record has no delay rule), `mark { color: … }` (the colour channel is
   plot-only), `replay from bar.i - 200` (it wants a **signal**), and a bare `max` inside a
   record-seeded `scan`, which synthesised ⊤ and surfaced as a bogus `[ErrDim]` on the fixpoint.
3. **ARITY** — the engine's own `BUILTIN_PARAM_SPECS`, **for BARE prelude calls only**. A dotted
   call is not judged: which `fold` it is depends on the receiver's pillar, and a text scan cannot
   see that. This leg is the only one that reaches inside an **uncalled `def` body**, which
   inference never visits. It caught `pivot_high` (needs **three** arguments), `in_session` (**one**
   spec string), `norm` (one), and the sourceless kernels (`superTrend`, `adx`, `ichimoku`, `atr`,
   `donchian`, `mfi`).
4. **BANS + TRAPS** — the hard bans, plus the parse traps that keep coming back (unary `+`, the
   pipe, `vec<κ>[n]` in source). Traps scan **code only**: a comment may use the metalanguage.
5. **LINKS** — every internal link resolves to a file, and every `#anchor` to a real heading (499 of
   them). Anchors are slugged as GitHub does it, and **the order is the whole game**: lowercase,
   TRIM, *then* strip everything that is not a letter/digit/space/hyphen, *then* spaces to hyphens.
   `## \`@\` — the clock eliminator` keeps the two spaces that flanked its stripped punctuation, so
   its anchor is `#--the-clock-eliminator`, leading pair and all. Trim after stripping and you
   invent a defect — I did, twice, before checking my own tool against a link already proved right.

**Two carve-outs, automatic — do not hand-mark them.** An **`app` block**, and a sample that
constructs a **`Map`/`Set`/`Deque`/`Tree`/`Vec`**, are parsed and arity-checked but **not kinded**:
the engine implements the ANALYSIS plane, and neither lives in it. Both were proven, not assumed —
for the app case, four cells show the error is manufactured by the ⊤ that the missing Model kind puts
in a record, not by anything the sample does. Note the capital: `Map.` is the collections pillar's
kind; `vec.map(…)` is the analysis namespace, and it stays fully checked.

**⚠ The one manual opt-out — `<!-- flux:fragment -->` — means "this is not a program", and nothing
else.** It also disables the PARSE leg, so it does not hide an error; it stops the sample being
checked at all. **Two separate passes have now reached for it to silence a red line** — one on three
bare expression statements that only needed binding, one on correct pillar programs the gate was
mis-reporting. If the gate flags a sample you believe is right, **the gate is the thing to fix**, and
say so loudly: a gate that can be talked out of a finding protects nothing. (Gravé: STYLE §4.)

**Its known hole, named rather than hidden**: an unbound name is excused wholesale, so a free
variable in a sample (`PAGE`, a stray `t`) slips through. Closing it needs an allowlist of the ~60
post-v1 pillar and host names the docs may legitimately leave unknown. Until then, self-containment
is a reading duty.

**★ The method that pays: EXECUTE the samples.** The wave-2 validator ran every ```flux block
through the shipped Lezer parser (`src/flux/lang/grammar/`) and found parse errors no reading would
have caught. Reuse it in every round. Traps found so far, all now in STYLE §4:
no unary `+` · a newline is NOT a separator at paren depth > 0 · `…` is not a token · an `app`
MEMBER is only legal inside its block (a sanctioned convention now) · `record{…}` is a KIND
expression, illegal in an argument slot · a representation hook needs a VALUE, not a comment ·
`encode{…}` does not exist (it is a plain record literal) · no expression-statements · no pipe `|>`.

**What r1 caught that mattered** (all verified in source, several by *executing* the samples against
the shipped Lezer parser — reuse that method): there is **no unary `+`** in the sealed grammar
(`dir == +1` does not parse — write `dir == 1`); a **newline is not a separator inside parentheses**
(a `match` inside a `scan(…)` call needs an explicit `;` — or pull the arms into a `def`);
`spark` is not a primitive (it was invented, and had propagated into the diagram *exemplar*);
book/02 stated a **repainting** read inside the causality proof; an ungranted capability is a
**compile-time** rejection (`[ErrCapDenied]`), not a runtime no-op; cross-script CSE and relaxed-FP
are **deferred** optimizer tiers; `fx()` is not a constructor (an `fx` is always *derived*).

## 3. The two binding artifacts

- **`docs/flux/STYLE.md`** — the style contract every agent must read first: positioning,
  hard bans, the FROZEN file map (all cross-links target it), page anatomy, terminology,
  status labels (Post-v1 / Reserved / Open decision), SVG conventions (palette, classes,
  arrow markers, both-theme readability).
- **`docs/flux/assets/four-planes.svg`** — the diagram exemplar agents imitate.

## 4. Agent brief template (reuse verbatim, fill the blanks)

Every wave = ≤5 `Agent` calls, `subagent_type: general-purpose`, `model: fable`, background.
Prompt skeleton:

```
You are writing part of the official Flux language documentation (Flux = a total, causal,
deterministic application language for the web platform; this repo's docs/DESIGN-flux-*.md
are its sealed design plans).
Working directory: <worktree>/flux-docs — write ONLY your assigned files there.
Do NOT run any git commands.
STEP 0 (mandatory): Read <worktree>/flux-docs/docs/flux/STYLE.md IN FULL (binding
contract) and <worktree>/flux-docs/docs/flux/assets/four-planes.svg (diagram
exemplar; imitate its conventions exactly).
YOUR ASSIGNMENT — <files> + <diagrams>:
<per-file coverage bullets — be exhaustive; name every section of the source plan to cover>
SOURCES (grep headings then Read with offset/limit — DESIGN-flux-lang.md has very long lines):
<file + § list from the table in §5 below>
DIAGRAMS (SVG per STYLE.md §7, in docs/flux/assets/): <name.svg — what it teaches>
QUALITY BAR: first-class language reference prose; every rule with its WHY; generous
kind-annotated ```flux examples incl. negatives marked ✗ with error codes; 400-700 lines/page;
respect every STYLE.md §2 ban (no competitor mentions, no dates, no TODOs).
Completion report: ≤10 lines (files + line counts + diagrams + source ambiguities).
```

After a wave completes: verify each file exists & spot-check (bans grep, style, length),
`git add <named files> && git commit` in one call, update §2 here + memory, then next wave.

## 5. Source map — chapter → sources → diagrams (the resumability core)

Wave 1 (running) briefs are summarized here; waves 2–5 below are the full plan.

| Chapter | Sources (file · sections) | Diagrams (assets/) |
|---|---|---|
| reference/lexical-structure.md ✍W1 | lang §4.1.1, §4.1.4 (newline), keyword tiers; src/flux/lang/grammar/{flux.grammar,tokens.ts} | — |
| reference/grammar.md ✍W1 | lang §4.1.2–§4.1.5, §4.5, §4.6 intro, §4.6.1, §4.6.2, §4.6.5 heads; corpus/*.flux | arrow-five-readings, expression-spine, precedence-ladder |
| reference/kinds.md ✍W1 | lang §3.2.0–3.2.2, §3.2.4, §3.2.7, §3.2.8 (A1–A15); asset-currency §2; units §2; app-plane §1 (variant/ui) | kind-lattice, two-systems, kind-tags |
| reference/operators.md ✍W1 | lang §3.2.2(B), §3.2.3, §4.6.1–4.6.2; asset-currency §3 | (shared with inference) |
| reference/inference.md ✍W1 | lang §3.2.3, §3.2.9, §3.2.5 (errors+na), §3.2.6 (kind→registry + overrides), §4.3 | inference-walkthrough, kind-to-registry |
| book/01+02+03 ✍W1 | lang header, Produit, §1, §2 (reframe!), §3.1, §3.5–3.6, §4.4, §12, §15, §17; GUIDE-flux-compute §1-2; app-plane §8 | pillars, first-indicator |
| reference/time-and-state.md ✍W1 | lang §3.1, §3.3–3.5, §3.2.4(a), §4.2 combinators, §5 live(), §8.1① (I1–I7), §8.5(b), A10 | scan-feedback, clock-resample, delay-window |
| **reference/app-plane.md** W2 | app-plane §1 (AppDescriptor, Model bounds/[ErrState], slotmap, update contract, Model join-by-field, view, Cmd inert, Sub catalogue + completion-ctor + throttle/OnRoute; grammar C24 + 7 additive productions; variant/ui sorts), §2 (replay, journal undo-bounds/checkpoints, TWO named exceptions, migrate/migrateMsg, hot-reload, app testing i-iv), §3 (capabilities/tiers/anti-cheat — summarize), §4 (contributions/slots/UI prims), §5/5b/5c (composition, slotmap canon, DOCUMENT/FEED), §8/8b (mine examples) | tea-loop, app-slotmap, msg-journal |
| **internals/host-integration.md** W2 | lang §8 all: 8.1 descriptors ①–⑤ (+I1–I7 in ①), 8.2 compile-to-contracts, 8.3 two breaches, 8.4 P&F proof, 8.5 cross-series, 8.6 extension seams (items 1–12 incl. wallet/social; summarize 11/12) | five-descriptors, representation-hooks |
| **internals/memory-model.md** W2 | lang §3.2.7 (constants: N_max 10000, maxNodes 1024, maxBricksPerBar, Mem_max), §3.2.5 (canonical na 0x7FF8…), §3.2.8 A11 (decimal i64/i128) A12 (string arena/SSO) A13 (liveness plan, peak-of-live, min=max Memory), §7.2 (per-pane linear memory, shared COMPUTE module, arenas), §7.3 (per-worker arenas, SAB read-only pool); collections plan §2/§7 (arena, FBIP); app-plane §1 (Model bounds, slotmap layout); REAL impl: src/flux/lang/{interp.ts,mw-core.ts,limits.ts,kernel-weights.ts} + src/flux/display/mw-fleet-browser.ts — document actual layouts, mark "as implemented" vs "as specified" | linear-memory-map, soa-columns, slotmap-layout, arena-lifecycle |
| **internals/compiler-and-runtime.md** W2 | lang §7 intro, §7.2 (WASM rationale ×4, TS toolchain, I7, per-pane loading, quarantine, det-math + pinned routines list), §7.4 (harness G/P/F/D/M/S/L/C/B + reproducible build + toolchain determinism), §8.1① (I6/I7 + pinned routine inventory); wasm-runtime plan §0, §1 (browser compiler service, def.live), §3 (Binaryen policy), §5 (RANGE as-built); real: src/flux/lang tests inventory | compile-pipeline, i7-oracle, verification-harness |
| **fdk/display.md** W2 | display plan ALL (§1–§10: presentation theorem, two strata, [SceneLit*], ease/shader<υ>, 2D primitives/layout/style/coords/diff, viz.*, 3D world3D + shader recipes, panes/targets/windows chartView-paneView-sceneView, routing, draw-list chain, [ObsDeterminism], TRANSITION §8, input §9, membrane §10 sanitizer/text/a11y/audio/picking/assets/i18n; drawing-tool bindings cursor/magnet/drawPreview/hover) | scene-two-strata, drawlist-chain, view-windows |
| internals/optimizer.md W3 | optimizer plan §1–§6, §8, §9 (cost model/A13 emitter), §10 (MW) skim; lang §7.1; wasm-opt-catalog-general (engrave list) | dag-cse-before-after, egraph-extract |
| internals/concurrency.md W3 | lang §7.3 (all bullets: classes, barrier vs work-stealing, SAB+Atomics, happens-before, per-worker arenas, 1≡N + stress); optimizer plan §10 | scheduler-levels, one-eq-n |
| fdk/compute.md W3 | compute plan ALL (Table=record of columns, Col/Mat, [ColLift], verbs §3.0–3.8, lazy fused §4, morsel; stat/dist/geom; domain libs; spreadsheet); lang §4.6.3 (math/stat/vec/decimal/time bullets), §4.2 catalogue; GUIDE-flux-compute | table-soa, morsel-pipeline |
| fdk/net.md W3 | net plan ALL (placement theorem, five verbs, transport variant, codecs §4 incl. accepts-window, algebra §5 backpressure/pagination, protocol axes §6 presets, auth §7.2, egress §8.4, OnTransfer/OnConnectivity); GUIDE-flux-net | net-verbs, stream-lifecycle |
| reference/canvas.md W3 | lang §5 (axes, signals catalog, events→actions, primitives, composition, perf routing, live()); §4.6.3 anim/sig; display §2.2 (strata cross-ref) | signal-routing, canvas-spaces |
| reference/transitions.md W3 | lang §6 (5 script powers, switch(asset) host-event), §8.1⑤ (descriptor to-reify) | transition-descriptor |
| book/04-the-four-planes.md W3 | lang §1 (table), §3.2.5 (firewall), §5/§6 intros, app-plane §5 (composition), display §2.1 (theorem); four-planes.svg EXISTS — reuse | firewall-rules (detail) |
| fdk/units.md W4 | units plan ALL (three regimes, meas[u] tag, conversions pinned, affine point/delta, nonlinear, display, ledger §7); lang §3.2.8 A14 | units-point-delta |
| fdk/collections.md W4 | collections plan ALL (arena, five kinds, Foldable/toVec, capacity-from-context, determinism no-hash, FBIP, conversions, plans/firewall, phasing §12) | collections-five-kinds |
| fdk/color.md W4 | color plan ALL (u32-as-f64, analysis/presentation split, color.*, OKLab, channels, host per-bar capability, I7) | — (small inline table ok) |
| fdk/text.md W4 | text plan ALL (Md codec, sanitized render, editing protocol caret/IME, highlighting, UAX segmentation, diff, search stack, validators); lang §4.6.3 str/fmt + A12 | text-pipeline |
| fdk/i18n.md W4 | i18n plan ALL (locale value, catalogue seam, MF2, fmt locale, collation coll.sort, RTL/bidi, en-base lazy bundles) | locale-fallback |
| fdk/asset-currency.md W4 | asset-currency plan ALL (§2 tag n-uple/tops/widening, §3 rules+fx, §4 venue/toSource/pinVenue/Metric kinds) | asset-tag-algebra |
| fdk/host-services.md W4 | host-services plan ALL (§0 handle doctrine, families §1–§10, capability table §11, constraints) | resource-handles |
| fdk/server.md W4 | server plan ALL (thesis, Supabase substrate, headless TEA, storage:shared ACL→RLS, grader, ISR prerender, tiers/quotas, third leg §8) | server-three-legs |
| fdk/index.md W5 | lang §4.6.3 (architecture + every namespace bullet incl. enc/crypto/id/bits + det-math lot), §4.6 FDK naming, §10.5 doc-as-data; app-plane §3 capability table (summary); status matrix from README | fdk-map |
| guides/cookbook.md W5 | lang §15 gallery + §16 categories (use as recipe taxonomy); corpus/*.flux (real); GUIDE-flux-{compute,display,net} recipes §3+; app-plane §8/8b | — (code-heavy page) |
| internals/packages.md W5 | lang §4.6.5 ALL (content addressing, diamond dissolution, MVS, lockfile, linking ABI, capability aggregation law, exclusions); wasm-runtime §2 (.fluxpack format, rebuild gate, licensed packs, obfuscation), §2.5 security; real: src/flux/pack/* | package-diamond, fluxpack-anatomy |
| guides/editor.md W5 | lang §10 (10.1–10.5: code intelligence, preview/debug + dataflow debugger 10.2.1, productivity, platform, doc-as-data) | editor-surfaces |
| guides/guarantees.md W5 | lang §7.4 harness, §17 (confidence panel), §3.3, §3.5, §7.2 determinism, app-plane §2 replay; guarantees→verification mapping | guarantee-map |
| guides/faq.md W5 | lang §11.0 (REFRAME — strip all comparative framing; keep Q→normative-answer structure), Produit non-goals | — |
| guides/glossary.md W5 | ALL docs/flux pages written so far + STYLE terminology | — |

## 6. Verification & commit protocol (per wave)

1. `ls` the expected files; read 30-50 lines of each + grep bans:
   `grep -rniE "pine|tradingview|blazing|amazing|world-class" docs/flux/` → must be empty.
2. SVGs: `python3 -c "import xml.dom.minidom,glob; [xml.dom.minidom.parse(f) for f in glob.glob('docs/flux/assets/*.svg')]"`.
3. Stage ONLY the wave's named files; one commit `docs(flux): wave N — <files>`.
4. Update §2 table here + the memory file; commit the handoff update with the wave.

## 7. Review protocol (wave 7)

5 fable reviewers, each ~7 pages + their SVGs. Lenses per reviewer: (a) STYLE.md compliance
(anatomy, bans, terminology, status labels); (b) fidelity — spot-check 8-10 factual claims
per page against the named source sections (report file §, claim, verdict); (c) samples —
kind-correct under the sealed grammar? real API names?; (d) diagrams — conventions, one-idea,
readable both themes; (e) cross-links resolve. PROSE reports with `[SEVERITY] file — claim —
EVIDENCE`. Orchestrator verifies EVERY finding in source before fixing (agents buffer);
fix-now; one commit per reviewer batch.

## 8. Resume recipe (fresh session)

1. Read this handoff + `docs/flux/STYLE.md`. `git -C <worktree>/flux-docs log --oneline | head`.
2. Find the first ⏳/🔄 row in §2; if a wave was mid-flight, `ls docs/flux/**` to see which
   files landed; re-launch ONLY missing files (brief template §4 + source map §5).
3. Waves of ≤5 fable agents; verify-commit per §6; update §2 + memory after each step.
4. No push/merge/deploy without owner GO. Final deliverable stays on branch `flux-docs`.
