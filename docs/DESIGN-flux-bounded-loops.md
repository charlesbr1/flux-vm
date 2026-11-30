# DESIGN — flux compiler: bounded runtime loops & the arena — from unrolled circuit to general-purpose data (tiers 0–1)

## 0. How to read — status

**DESIGN (proposed 2026-07-23, pre-implementation, owner to seal).** This document is the output of an **independent adversarial audit** of the as-built compilation model, commissioned against the owner's 3-tier plan (« étages 0–2 »). Every load-bearing claim below carries a `file:line` anchor or a reproducible measurement — the measurement script is committed as **`scripts/flux-loops-audit.mjs`** (run it; the numbers in §2 must reproduce within noise). Where the commissioning brief was wrong, §1 says so explicitly.

**REVIEW SEAL — SEALED 2-CLEAN (2026-07-23).** Independent adversarial re-audit of *this document*, re-run after the owner's §5.2 item-7 + coda amendment (`d57e25fdc`) — two consecutive clean rounds: §2 re-run and reproduced by the committed script (node counts exact, times within ±30 % on the sealing machine), every §1/§3/coda `file:line` anchor re-verified against the trunk, cross-doc consistency confirmed ([`DESIGN-flux-recursion.md`](DESIGN-flux-recursion.md) §0/§8 — itself 2-CLEAN 2026-07-23, [`DESIGN-flux-collections.md`](DESIGN-flux-collections.md) §3.3/§12, **[LAW-LAYOUT-CANONICAL]**, lang §3.2.7, and [`DESIGN-windowed-pull.md`](DESIGN-windowed-pull.md) for the coda). This certifies the document's evidence and internal consistency; the *plan* remains owner-to-seal. **Findings paid:** (i) §2's full-output numbers were not emitted by the committed harness (it measured only the single-output `[0]` sort) — `scripts/flux-loops-audit.mjs` was extended to measure sort16/sort32-full (790 / 2 294 nodes), to surface the `loop(2000)` `[ErrTotal]` verdict (it lands in `diagnostics`, not `unsupported`), and to probe `median()` (1 node); §2 times reconciled to the reproducing values (emit 173/904 → ~130/~690 ms, slope 0.49 → 0.37 ms/node, interp 17–25 → ~5 ns/node/bar, extrapolation 65 min / 142–214 ms → ~52 min / ~45 ms per bar — node counts unchanged). (ii) counts corrected: `vecSortNetwork` call sites 3 → 8; "12 network constructors" → 12 exports, 3 of them networks. (iii) anchors re-homed: `limits.ts:33` → `:32`, scan interception `dag.ts:846` → `:853` (+ op union `:99`), S2 message `dag.ts:683` → `:3930`, exhaustiveness re-anchored to the `ErrTotalMatch` symbol in `infer.ts` (was `:7802/:7806`; that file churns line numbers), coda emit gate `engine-core.ts:348` → `:351`. (iv) "byte parity on 50k bars" → the roll/unroll parity suite (50k is the *cost* bench, `cost.ts:34`). (v) F1 "~10⁸ ops" reconciled with the doc's own O(log N) `Map.get` (~10⁵–10⁸). (vi) the n=32 all-outputs breakdown clarified (bare network 2 262 + fold).

**Core guarantees this design must and does preserve** (each § names its proof obligation): **I7** replay byte-identity interp ≡ wasm (≡ server); **A13** bounded memory / zero-alloc (`Memory min=max`, no `memory.grow`); **anti-DoS** static cost verdict, deterministic counters only, never wall-clock (lang §3.2.7); **totality**; ANALYSIS-plane purity firewall.

**Companions**: [`DESIGN-flux-collections.md`](DESIGN-flux-collections.md) (the container kinds this unlocks at scale; §12 BFS/Dijkstra), [`DESIGN-flux-recursion.md`](DESIGN-flux-recursion.md) (tiers R1–R4 ride the loop node introduced here — its §0 names this doc as the runtime-architecture axis), [`DESIGN-flux-wasm-opt-catalog-general.md`](DESIGN-flux-wasm-opt-catalog-general.md) (**[LAW-LAYOUT-CANONICAL]** — the ratified state-layout law §6 builds on), lang §3.2.7 (budgets).

---

## 1. Verdict on the diagnostic — point by point, against the real code

| # | Claim (brief) | Verdict | Evidence |
|---|---|---|---|
| 1a | Everything unrolls into a scalar circuit; data size = circuit size | **CONFIRMED for the data tier** (vec/map/fold/`loop`/sort/containers) | `loop(N)` lowers to exactly `2N+3` nodes for a 2-op body (measured 19/131/1027 at N=8/64/512); sort = network in the graph (`dag.ts:3536` `vecSortNetwork`, sites `:3955/:3974/:4002`); containers = per-cell data-oblivious networks (`collections.ts` — `lexLessNet` `:59`, `canonCellNet` `:37`, `eqCellsNet` `:44`: the 3 per-cell network constructors); `match` = lowering-only first-match desugar, flat (`dag.ts:7736`) |
| 1b | …bounded by MAX_NODES = 3072 | **CONFIRMED** | `limits.ts:32` (`MAX_NODES = 3_072`, rationale comment `:24-31`: 1024→3072 owner ties 2026-07-13, 11-node comparators); verdict on the DAG: `[ErrTotal] graphe de 4003 nœuds > maxNodes (3072)` reproduced at `loop(2000)`; construction guard ×64 `dag.ts:873` |
| 2a | Sort capped at 32 | **CONFIRMED** | `VEC_SORT_MAX = 32` `dag.ts:683`; diagnostic verbatim: *« vec.sortBy : réseau de tri DÉPLIÉ — vec ≤ 32 éléments dans la tranche (reçu 33) »* |
| 2b | Median/quantile on window > 32 = unsupported | **INEXACT as stated** | Builtin `median` is a **sourceless native kernel — 1 node, no 32 cap** (`plot median()` → nodes=1; args are registry knobs, `median(close, 64)` is an arity error, not a cap error). The 32-wall is real but sits on the **user-land sort route** (`vec.sortBy`/`topK`), i.e. user-defined quantiles/keys — not on the builtin |
| 2c | `vec`-in-state unsupported | **CONFIRMED** | scan: *« cellule d'état SCALAIRE exigée — un champ VEC en état reste unsup (pin injectivité F5) »* ; stateful: *« attend un RECORD d'état en seed … un état scalaire OU un container NU passent par scan(seed, (prev) -> pas) »* |
| 2d | CSE key = one `JSON.stringify` per node; nodes = JS objects (AoS) | **CONFIRMED** | `dag.ts:231` (`nodeKey` = `JSON.stringify(o)` + dep joins, `const` special-cased); every `node()` call goes through it (`dag.ts:842`); nodes pushed as JS object literals (`dag.ts:875`) |
| 3 | The wall is time (binaryen O(nodes), execution O(nodes)/bar), not RAM | **CONFIRMED, with one addition** | §2 numbers. Addition: at 8.4M nodes the compiler-side RAM (JS node objects ~100B each) is also gone (~GB) — but time hits first |
| 4 | Data model already nests; only matching is flat | **CONFIRMED** | `cellCountOf` is recursive (`collections.ts:81,90`); match is flat first-match desugar (`dag.ts:7736`) with exhaustiveness at infer (the `ErrTotalMatch` errors in `infer.ts`) |
| — | « ~48 sites » of data-oblivious networks | **NOT REPRODUCED as stated** | Measured: `collections.ts` exports 12 functions, **3** of them per-cell network constructors (`canonCellNet`/`eqCellsNet`/`lexLessNet`); **8** `vecSortNetwork` call sites in `dag.ts` + the container-op dispatch (`dag.ts:8462`). The ~48 figure may count per-op cell-network instantiations; treat it as unverified until someone counts those |
| — | N_MAX = 10000/100000 | **CONFIRMED, two named constants** | `limits.ts:22-23`: `N_MAX = 10_000` (browser) / `N_MAX_SERVER = 100_000`; validation-only bound, never enters computed bytes (I7-independent by design — the comment block is explicit) |

---

## 2. The wall, quantified (`scripts/flux-loops-audit.mjs`)

Measured 2026-07-23 (Apple Silicon, node --experimental-strip-types, warm where noted):

| Program | Nodes | Notes |
|---|---|---|
| `vec.sortBy(window(close, 8/16/32), id)[0]` | 111 / 231 / **471** | single output — DCE prunes the network per consumed output |
| same, **all outputs** (fold over sorted vec), n=32 | **2 294** | **75 % of MAX_NODES for ONE full sort of 32** (bare all-outputs network = 2 262, `limits.ts:27`: ~191 Batcher comparators × 11 nodes + the na prepass; the fold-sum consumer forces the rest) |
| `loop(N, close, p -> p*0.5+1)` N=8/64/512 | 19 / 131 / 1 027 | exactly 2N+3 — linear unroll |
| `loop(2000, …)` | rejected | `[ErrTotal] graphe de 4003 nœuds > maxNodes (3072)` |

**Compile time (binaryen emission, warm):** sort16-full 790 nodes → ~130 ms; sort32-full 2 294 nodes → ~690 ms. Marginal slope ≈ **0.37 ms/node and rising** (super-linear between the two points — binaryen opt passes). **Execution (interp batch, cold):** ≈ **5 ns/node/bar** (full-output; the DCE-pruned single-output runs ~2× that per node). *(Absolute times are machine-pinned — Apple Silicon; node counts and ratios are exact. The point is the orders of magnitude.)*

**Extrapolation — sorting 10 000** (padded 16 384, Batcher OEMS): **761 855 comparators ≈ 8.4 M nodes** = ×2 728 over MAX_NODES; emission ≈ **52 min** (linear lower bound; the slope is super-linear — read as tens of minutes to hours); interp ≈ **45 ms per bar**. The diagnosis stands: the unrolled-circuit model is a **hard wall** for general-purpose data, and it is a **time** wall (compile and per-bar), with compiler RAM close behind.

---

## 3. What the codebase already proves — four assets the plan under-credits

These four findings are load-bearing: they turn tier 1 from a bet into an extension.

1. **wasm already emits real bounded loops — unrolling is the *optimization*, not the model.** The scan/kernel tier compiles to per-bar recurrences with const-p inner loops; Slice É-U *unrolls* selected const-p scans (`UNROLL_MAX = {wma:64, cci:64, stderr:50, winw:200}`, `wasm.ts:125-135`) with **byte parity S≡CL≡UR verified across the roll/unroll parity suite** at the spike, an `unrolledScans` counter pinning which path ran, and a `_disableUnroll` seam sha-locked as **perf-only** (wasm.test.mjs). **Reproduced in this audit**: `wma(close, 64)` compiled both ways (`unrolledScans` 1 vs 0, distinct module hashes) → **500/500 cells byte-identical across unrolled ≡ rolled ≡ interp**, with NaN holes in the data. The machinery the plan wants to "reuse" is real and its identity discipline is proven — *for kernel-shaped bodies*.
2. **The IR already has a region node.** `scan` carries a **body sub-DAG** (`o.body`, with `fields` — the op union at `dag.ts:99`; the domain interception at `dag.ts:853` re-threads it as `gscan`, preserving `fields`+`body`; validation `badScanBody` consumed by wasm at `wasm.ts:522`; CSE'd through the JSON key like any op). Interp, wasm, cost, opt and CSE already traverse a node-with-body. "map/fold/loop = 1 node" is a **generalization of the scan op's shape**, not a new IR concept.
3. **The sort result is pinned independent of the algorithm.** `dag.ts:3518`: keys and slots are na-free by construction, all (key, slot) pairs distinct ⇒ *« le résultat trié est UNIQUE quel que soit le réseau (Batcher, bitonique partiel, futur réseau optimisé) »*. A sort computes a **permutation, no arithmetic** — so a loop-sort replacement is **byte-safe by an invariant the team already engineered**, provided it implements the same total order and stability. This is why `vec.sort` is the right pilot (§4, F3).
4. **The budget and layout groundwork exists.** `cost.ts` is an additive per-node O0 model (Σ nodes, calibrated once, composable — its header explains why it must stay O0-anchored); `buildLayout` (`wasm.ts:597`) already lays out header/params/state/bar/sink-columns with static totals and `Memory min=max`; **[LAW-LAYOUT-CANONICAL]** already ratifies the SoA state layout the arena's persistent tier will need (§6).

---

## 4. Adversarial critique of the 3-tier plan

### Tier 0 — SoA IR + integer CSE key: right, but split it and re-scope the promise

`nodeKey`'s `JSON.stringify` per `node()` call (`dag.ts:231`) is measurable compile-tax and the string map holds the graph hostage; killing it is unconditional hygiene. **But**: (a) do the **integer key first** (op-tag interning + dep-tuple hash-consing over u32 arrays — small, self-contained, likely captures most of the win), and **gate the SoA node-table refactor on a profile** of what remains — SoA-of-IR touches every construction site for a payoff that only compounds at node counts tier 1 makes *unnecessary*; (b) **« relève MAX_NODES à moindre coût » is a category error as stated**: MAX_NODES is a *semantic budget* (verdict on the DAG, owner-decided, lang §3.2.7), not an engineering limit — tier 0 lowers the *cost* of a bigger budget but raising it is a separate owner decision that changes which programs are accepted; and tier 1 *removes the reason* to raise it (data leaves the graph). The brief's own ⚠ (« corrige le mauvais axe ») is correct — keep tier 0 honest: compile-speed hygiene, nothing else.

### Tier 1 — the keystone: it holds, with five findings the plan must absorb

**F1 — THE MISSING WORK BUDGET (showstopper if ignored).** Today MAX_NODES is simultaneously the graph budget *and* the execution-time proxy (execution = O(nodes)/bar — §2). One-node loops **decouple them**: a `loop(10_000)` probing a 10k container is 3 nodes but ~10⁵ operations per bar at O(log N) `Map.get` — up to ~10⁸ at an O(N) scan — all invisible to the node budget. Without a new **static WORK ceiling** — `W_MAX`: Σ over loop nodes of `cap × bodyCost` (nested = product), priced in `cost.ts` cu, verdict `[ErrTotal]`-class at compile — tier 1 **reintroduces the DoS axis** the node budget was protecting. This is the plan's one true gap. It is also cheap to fix: the cost model is additive and per-node; a loop node prices as `cap × Σ(body)`. `W_MAX`'s value is an owner constant (calibrate from the frame budget via `THRESHOLD_CU`; give clocks/on-demand contexts a larger ceiling than per-bar hot paths).

**F2 — "1 node each" means regions in the IR — name the cost, then note it's half-paid.** A loop node's body is a sub-DAG; everything that walks the DAG (opt rules, TV, cost, A13 liveness, interp, wasm) must know it. The plan under-scopes this — but asset §3.2 (scan already *is* a region node) bounds the distance: generalize the scan shape (`fields`+`body`) rather than invent one. **v1 discipline**: region bodies are **opaque to the optimizer** (a barrier: whole-node CSE/DCE only, no cross-region rewrites) — a modest, measured perf concession that keeps TV sound; region-aware opt is a later catalogue wave.

**F3 — f64 accumulation order is the real determinism risk — and the pilot dodges it, by design.** A rolled `fold` must replay the unrolled twin's exact accumulation order (na absorption, ±0, ±Inf) or I7 breaks. **Sort has no arithmetic** — it is a permutation with a pinned-unique result (§3.3) — so the pilot proves arena + values + loop codegen **without** touching fp-order. `fold`/`reduce` come second, with the pinned order = **left-to-right source order** (the unrolled lowering's order) and the ≤ 32 unrolled twin as a differential oracle. Any "tree reduction for SIMD" is forbidden on the authoritative path (or must be bit-proven equivalent per op — it isn't for f64 add).

**F4 — the plan is silent on interp and on state.** (a) Interp is one Float64Array column *per node* (`interp.ts:4`); container values need an interp representation — plain JS typed arrays are fine (only sink/checkpoint *values* are compared), but the twin must implement the same pinned semantics; budget it. (b) A container that **survives the bar** (vec-in-state — one of the brief's own symptoms) crosses the snapshot/replay boundary ⇒ its layout is **ABI**, governed by [LAW-LAYOUT-CANONICAL] (pure `f(type)`, versioned, migrate-on-mismatch). **Split the campaign**: scratch containers (arena, die within the step) in v1; state containers in a second slice that implements the layout law. Do not let the pilot accidentally define a state ABI.

**F5 — oracle honesty.** « L'ancien code déplié devient l'ORACLE CI » is only true **within the old caps** (n ≤ 32, ≤ MAX_NODES). Beyond, the oracle is: interp ≡ wasm differential at scale, metamorphic laws (permutation-invariance of sort+fold-sum; sorted-input idempotence), and the ≤ 32 dual-compile identity gate. Say so in the CI harness's own doc, or the gate will over-claim.

### Tier 2 — non-goal: agreed, and already argued

Dynamic heap breaks A13/`Memory min=max`/anti-DoS; the CRUD idiom is already served by bounded slotmaps and will be served better by arena containers. Nothing to add.

### Sequencing & the pilot choice

- Tier 0 (integer key) and the tier-1 spike are **independent — run them in parallel lanes**. SoA-of-IR waits for the post-intkey profile.
- **`vec.sort` is the right first slice** — it forces the full vertical (arena segment in `buildLayout`, container-as-value convention, a real rolled emission, the ≤ 32 identity gate) while being byte-safe by pinned uniqueness (F3). Run it as a **closed-catalog rolled kernel** (no general regions yet): if regions later prove expensive, the catalog alone already delivers sort-10k / `Map.get` O(log N) / user-land quantiles. `fold` is deliberately the *second* slice (it carries the fp-order proof), `map`/`for` third (they need regions).
- Syntax refinements are an independent parser lane. Verified 2026-07-23: **def body `{ a=…; result }` already works** (BlockExpr, `dag.ts:7588` — probe OK); `1_000_000` separators and `/* */` block comments are **parse errors today** (to implement); `for c in xs { … }` braces and match guards/or-patterns are additive grammar work. First-class functions stay rejected — that rejection is precisely what makes defunctionalization (recursion R4) and the static field-access analysis (§6) possible.
  **AMENDEMENT daté 2026-07-30 (campagne FNS — P1-a..d SCELLÉES) : la phrase précédente n'est PLUS la lettre.** Les valeurs-fonction première-classe existent (fait foi : `DESIGN-flux-first-class-fns.md`), dans la discipline **STATIQUE-ENTIÈRE** qui préserve exactement ce que ce rejet achetait : chaque site d'apply se résout STATIQUEMENT à une FnVal (la **défonctionnalisation R4 tient**, aucun pointeur de fonction runtime) et les records de config sont **statiques-entiers** (D-D1 — l'**analyse statique d'accès aux champs §6 tient**). L'étage 1 loops consomme des CLÉS produites par la normalisation comparateur→clé (D-C3-bis), comme prévu. *Statué pré-GO ; CONTRESEING owner dû au sceau de campagne.*

---

## 5. The concrete plan

### 5.0 Tier 0 (compile hygiene)

1. **Integer CSE key**: intern op-tags and small op payloads to u32 ids; key = hash-consed (opTag, payloadId, deps…, paramDeps…) tuple in an open-addressing table over typed arrays. Keep `nodeKey` behind a debug flag as a differential checker (same-key ⇔ same-intkey on the goldens corpus).
2. **DoD**: byte-identical artifacts (TV + goldens + oracle 663 unchanged), compile-time benchmark on the goldens corpus before/after (commit the numbers), zero grammar/semantics delta.
3. **Then profile**; SoA node-table only if `node()`/walk cost still dominates. MAX_NODES stays 3 072 unless the owner separately rules otherwise.

### 5.1 Tier 1 spike — `vec.sort` end-to-end (the GO/NO-GO probe)

| Step | Content | Files |
|---|---|---|
| S1 | **Arena segment** in the layout: static high-water = Σ live container caps (A13-style intervals; ping-pong scratch for sort), `Memory min=max` unchanged, CAP_MAX guard respected | `wasm.ts` (`buildLayout`) |
| S2 | **Container-as-value** convention: a vec value = (base: i32 offset, len: const) — compile-time pair, no runtime descriptor needed in v1 (caps are const) | `wasm.ts`, `dag.ts` (a `sortLoop` op emitted behind a flag when `n > VEC_SORT_MAX`; network kept below — the message at `dag.ts:3930` becomes the tier gate) |
| S3 | **Rolled sort emission**: bottom-up mergesort, stable, compare = the pinned (key, slot) lexicographic order, na→+∞ prepass identical to the network's (`nz(·, +∞)` — `dag.ts:3518` block); result unique ⇒ byte-equal to the network by construction | `wasm.ts` |
| S4 | **Interp twin**: same pinned compare, JS-side | `interp.ts` |
| S5 | **Cost**: `sortLoop` prices `cap·⌈log₂cap⌉·C_cmp` cu; **introduce `W_MAX`** (F1) with its verdict and diagnostic | `cost.ts`, `limits.ts` |
| S6 | **Gates**: (a) n ≤ 32 dual-compile network-vs-loop **byte-identity** (the `_disableUnroll` seam pattern, sha-locked perf-only); (b) n = 10 000 interp ≡ wasm on holed/negative data; (c) metamorphic: permutation-invariance, sorted-idempotence, reverse; (d) W_MAX rejects an abuse witness; (e) perf: sort-10k ≤ ~1 ms/execution wasm, compile time flat (± noise) vs pre-spike | tests + `scripts/flux-loops-audit.mjs` extended |

**GO/NO-GO for the full campaign** (all five, else NO-GO and fall back to closed-catalog-only):
**G1** byte-identity (a)+(b) holds with zero per-case pinning hacks; **G2** the spike stays local (wasm/dag/interp/cost/limits + tests — no opt/TV surgery); **G3** W_MAX prices and rejects; **G4** perf targets met; **G5** arena high-water static, no `memory.grow`, layout deltas confined to the new segment.

### 5.2 Post-spike campaign order

1. `fold`/`reduce` rolled (F3 order-pinning + ≤ 32 oracle) → 2. **regions** (generalize the scan shape; map/`for c in xs {…}`; opt-opaque v1) → 3. `Map.get`/`has` O(log N) on arena (collections §3.3 backing becomes real) → 4. `worklist`/`hylo` (recursion R3 — specified as tier-1 kernels from day one) → 5. **state containers** under [LAW-LAYOUT-CANONICAL] (vec-in-state, Map-in-scan — the F4(b) slice) → 6. recursion R2/R4 ride the loop node ([`DESIGN-flux-recursion.md`](DESIGN-flux-recursion.md) §8 sequencing note already points here) → 7. **branch-laziness** *(owner add 2026-07-23)* — guarded execution of `select`/`if` arms: semantically invisible (arms are pure; values identical ⇒ I7 and TV green by construction), **static budget unchanged** (cost/`W_MAX` keep pricing the worst case — anti-DoS intact); deliberately sequenced HERE because it only pays once regions exist (an unexecuted arm then skips a real loop, not a handful of scalar ops — in the unrolled circuit, P2.11 cmp-fusion already captures most of the win). Run as an opt-catalog slice: measure-first on the goldens corpus, seam sha-locked perf-only in the `_disableUnroll` tradition, gate = byte-identity + a measured win, else drop. VEC_SORT_MAX's user-facing cap is raised (or re-messaged) when S6 seals — the 32-wall becomes « network below, loop above », invisible to authors.

**Coda (engine-side, not compiler — last, owner add 2026-07-23): subscription-driven liveness (« lazy pane »).** Generalize the **shipped** feed-vs-emit windowed serving (S4-P2 — the emit gate `i ≥ a && i ≤ b` at `engine-core.ts:351` (S4-P2 comment `:348`); M5 `warmup()` advances state with zero column writes, [`DESIGN-windowed-pull.md`](DESIGN-windowed-pull.md)) to the **degenerate empty window**: a sink nobody watches (closed pane, off-screen) costs its state warmup only, zero emission, and resumes byte-identically when watched again — display/subs decide liveness, the compiler is untouched. This is the cheapest remaining « lazy » in the system, and the only one left that makes sense: semantic laziness stays rejected (it would break the static step budget), history-laziness is already served by checkpoint+replay (the only causal-correct form for a stateful language), and graph-laziness is already DCE.

---

## 6. Annex — data layout in the arena (AoS/SoA), integrated

Tier 0's SoA (the compiler's own IR) and this annex (the *compiled data's* layout) are different axes; the host is already columnar end-to-end (BarStore o/h/l/c, draw-lists, Table/Col). For arena values the freedom is total — value semantics makes layout unobservable — and the governing split already exists:

- **STATE tier** (snapshot-crossing): layout is ABI ⇒ **pure `f(type)`, versioned** — already ratified as **[LAW-LAYOUT-CANONICAL]** (SoA default, columns align-desc, hot/cold by type rule, variant tags dense, `layoutVersion` in the manifest). Nothing new to decide; the F4(b) slice implements it.
- **SCRATCH tier** (arena, dies within the step): compiler-owned. **Default SoA** — kernels are field-wise, the exact per-field access matrix is *statically known* (second-class lambdas inline at the call site), host boundaries are columnar (zero transpose), liveness gets per-column granularity, and the na-model maps onto validity columns (Arrow kinship; variants = tag column + payload columns). **Where AoS/hybrid wins**: whole-record random access by handle, R4 frames (push/pop whole), hot/cold splitting; **sorting wants neither** — permute (key, slot) and gather lazily (already the house discipline). A **usage-driven per-container chooser** (access matrix → bytes-touched cost in `cost.ts`, integer constants pinned in the toolchain preimage — never host-probed, or reproducible builds break; lexical tie-break) is the v1.5 refinement; v1 ships SoA-default + registerization.
- **Registerization is the non-negotiable part**: inside a loop body, the record flowing through the lambda lives in wasm locals — today's total scalarization *continued inside the loop*. Losing SROA at the loop boundary would cost more than any layout wins.
- **Gate**: a forced-layout metamorphic test (same corpus compiled forced-AoS vs forced-SoA ⇒ byte-identical outputs) turns "layout is invisible" into a machine-checked invariant, in the `_disableUnroll` sha-lock tradition.

---

## 7. Independent recommendation

**Do it — modified as above.** The plan's central bet (bounded loops + arena preserve I7/A13/anti-DoS because caps are const) is **sound**, and the audit found the two hardest invariants *already proven in shipped code*: byte-identity across the roll/unroll boundary (reproduced, 3-way, this audit) and algorithm-independent sort uniqueness (`dag.ts:3518`). The required modifications, in force order: **(1) add W_MAX** — without it tier 1 un-solves the DoS problem MAX_NODES was solving (the plan's only true gap); **(2)** split scratch/state containers — state is ABI, governed by the layout law, not by the spike; **(3)** run the pilot as a closed-catalog kernel and make `fold` (not sort) carry the fp-order proof; **(4)** tier 0 = integer key now, SoA-IR on profile, and no silent MAX_NODES politics. With those four absorbed, this is the highest-leverage compiler change available — it turns the language's hard wall (§2: ×2 728 over budget, tens of minutes to hours of binaryen, tens of ms/bar) into a per-feature constant, it is the load-bearing dependency of recursion R2/R4 and collections-at-scale, and it retires VEC_SORT_MAX as a user-visible cliff.

## 8. Open questions (owner)

**Q1** `W_MAX` value & split (per-bar hot path vs on-demand/clock contexts) — calibrate via `THRESHOLD_CU`. **Q2** raise/retire the user-facing 32 message at S6, or keep network-vs-loop threshold visible in Perf-HUD only? **Q3** regions v1 opt-opacity: acceptable perf concession, or does a measured regression on the goldens force region-aware CSE earlier? **Q4** state-container slice timing (before or after worklist/hylo)? **Q5** MAX_NODES after tier 0: keep 3 072 (recommended — tier 1 removes the pressure) or re-open?
