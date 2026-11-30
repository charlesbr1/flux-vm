# HANDOFF — flux coverage hardening toward a "provably-closed" compiler

**Source of truth on resume: read THIS file in full + `docs/AUDIT-flux-coverage-hardening.md`
(the detailed per-cluster gap audit) + `git diff` of the working tree.** Ongoing effort to push
the flux compiler's test suite from "extraordinarily tested" to "provably closed", triggered by an
owner request for a deep coverage audit + full-closure execution.

## 0. Setup / method (non-negotiable)

- **Clone**: `<worktree>/m0trading-retrofit` (INDEPENDENT git clone — the retrofit workspace).
  The shared clone `<worktree>/m0trading` (branch `deque-extrema`) belongs to a PARALLEL agent —
  DO NOT TOUCH IT.
- **Branch**: `wyckoff-game-draft` (owner-confirmed "take game-draft as source branch"),
  fast-forwarded to `origin/wyckoff-game-draft` @ `fd01216c2` (203 commits past the old retrofit merge).
- **Merge is DEFERRED to the very end** (accumulate on this branch; rebase tip-du-jour + WIP=0 at the
  final merge, matching the retrofit method). Do NOT push/merge until the owner says so.
- **Gates** (run after every tranche; each lock must be bite-proven mutate→RED→restore):
  - `npm run test:flux` (was 848→ now **854**, 851 pass + 3 RUN_SLOW skips, 0 fail — the runner
    counts 854 = 848 baseline + 6 test cases in the T0/T1 diff; an earlier handoff said 853, off by one)
  - byte-oracle: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types
    scripts/flux-byte-oracle.mjs <worktree>/m0trading-retrofit /tmp/deque-oracle/pristine compare`
    → must stay **663 cas / 0 échecs** (pristine worktree also at `/private/tmp/pristine`).
  - `npx tsc --noEmit` → 0. (`timeout` is NOT on this macOS; run tsc directly.)
  - Coverage snapshot: `scratchpad/covrun.sh` (node --experimental-test-coverage scoped to src/flux/**).
- **House standard for "exhaustive"**: (1) ENUMERATION matrix (kernel × period-singularities
  {0,1,p-1,p,2p+1} × hostile classes {NaN,±Inf,±0,flat,monotone,alternating,huge,tiny,na-prefix});
  (2) METAMORPHIC laws; (3) PROVEN BITE (every lock: mutate→suite RED→restore); (4) cross-engine
  byte-identity interp≡wasm≡live via BigUint64Array compare.

## 1. STANDING OWNER DIRECTIVES (apply to all remaining work)

1. **Full closure** — the "provably-closed" target (owner chose this scope): comprehensive coverage
   PLUS the strategic investments (mutation harness, kernel×engine totality meta-test, per-PR
   front-end + cost gates, fuzzer↔byte-oracle wiring).
2. **Bug-hunt lens** — for ANY anomaly a test reveals, STOP and deep-dive: classify it as a REAL BUG
   vs a MISSING/UNFINISHED WIRE vs INTENTIONAL vs a TEST BUG, with evidence. Report each.
3. **ASK before changing PRODUCTION code when there is any doubt** ("ask me before dropping code").
   Test-only additions and test-only exports are fine to make directly. Behavior changes / fixes /
   new production seams → present + ask first.
4. Produce a **report** of findings at the end.

## 2. The audit (condensed — full detail in docs/AUDIT-flux-coverage-hardening.md)

Baseline: 848 tests, **98.44% line / 95.09% branch** on src/flux. Core path
parse→infer→dag→opt→interp→wasm is 99–100% line. Multi-anchored assurance stack (numpy 83 golden
vectors + independent Rust f32 oracle + 663-case byte-oracle + 4-engine lawkit). The gaps are at the
edges, and are mostly MISSING PROOFS, not missing correctness.

Cross-cutting findings (verified):
- **X1 interp-live 70% funcs** — 10 advanced live steppers unexercised. → CLOSED in T1.
- **X2 CI runs without RUN_SLOW** — grammar 0-conflict + stale-artifact freshness gate + 3 vol tests
  only at `predeploy` (ci.yml:43), never per-PR. → T3.
- **X3 flux browser e2e specs not in CI** — only 2 chart-golden specs run. → T3/T5.
- **X4 mutation adequacy not mechanized** — no stryker/custom harness; "bite" is manual/narrative. → T2.

Per-cluster top gaps (file:line in the AUDIT doc): A(front-end) G1 builtin-table wrong-kind/arity not
per-builtin, G5 parser accepts garbage (fuzzer only doesNotThrow), G8 fuzz never asserts interp≡wasm;
B(mid-end) B1 cost table zero mutation-bite, B2 server-period cost under-estimate (OWNER DECISION);
C(back-end) C1 live steppers [DONE T1], **C2 forged-math interp≢live REAL BUG [FIXED T0]**;
D(pack) D1 loader compile-guard untested, D2 meta.json not key-closed on browser load path (ASK: bug
or intentional?), D4 LEB fuzz 1/5 sites, D5 zip read-path, D6 lighten/darken tautological oracle;
E(concurrency) E1 node fleet only benign data, E2 node protocol guards mutation-uncatchable (needs
WorkerCtor seam — ASK), E3 self-heal respawn unproven; F(display) F1 flux-compiler-worker 0 unit
coverage, F2 fleet-probe output never asserted, F3/F4 flux-service integrity/fleetBroken branches,
F5 chart-wiring flake [FIXED T0].

## 3. Tranche plan + STATUS

- **T0 — DONE** (gated 853/0-fail, oracle 663/0, tsc 0): forged-math bug FIXED + parity test;
  chart-wiring flake deflaked (mock timers). Details §4.
- **T1 — DONE** (gated): live-stepper byte fence — interp-live **70%→100% func, 87%→99.41% line**;
  modes + collectFrom + aggressive deterministic-hostile fence; forged-record hardening. Details §4.
- **T2 — DONE** (gated 854/851-pass/0-fail, oracle 663/0, tsc 0; tree restored byte-clean):
  `scripts/flux-mutate.mjs` + `scripts/flux-mutants.mjs` + `npm run mutate` (test-only). 24 mutants →
  **18 killed / 6 survived / 0 invalid, 100% adequacy on load-bearing sites, 0 unexpected survivors.**
  Confirmed+MEASURED the documented gaps B1 (cost zero-bite), D1 (loader compile-guard unreached),
  G1 (per-builtin type contract — machinery covered, enumeration not). Crown-jewel: all 7 live
  steppers + 2 wasm twins KILLED ⇒ T1 fence provably bites. No new bugs. Details §5 + AUDIT log.
- **T3 — NEXT.** See below.
- **T3** — front-end integrity per-PR (fast grammar-hash staleness guard, not RUN_SLOW) + parser
  reject enumeration + fuzzer asserts rejection + grammar-fuzz asserts interp≡wasm byte-parity.
- **T4** — builtin type-contract enumeration (per-builtin under-arity→ErrArg, wrong-kind→exact code,
  exact-arity→clean). NOTE: needs a test-facing projection of `BUILTINS` params from infer.ts
  (`const BUILTINS` at infer.ts:123; precedent: BUILTIN_SURFACE_NAMES/BUILTIN_NAMES already exported).
  Params are `{p:'alpha'|'litNat'|'kind'|'any'|'cap'|'lambda', opt?}`. This is the tranche MOST likely
  to reveal a real enforcement hole → deep-dive per directive #2.
- **T5** — firewall (loader compile-guard D1, meta key-closure D2 [ASK], LEB fuzz D4, zip read-path D5)
  + concurrency real-thread seam (WorkerCtor in spawnFleet [ASK] E2, hostile matrix E1, self-heal E3)
  + display (flux-compiler-worker F1, fleet-probe matrix F2, flux-service branches F3/F4).
- **T6** — cost golden-lock (B1), lighten/darken absolute OKLab oracle (D6), generated kernel×engine
  totality meta-test, opt-preservation hostile matrix (B3), wire fast gates into CI, raise B2 clamp.

## 4. What T0 + T1 changed (working tree — 4 files, 1 production)

- **PRODUCTION (already applied — CONFIRM with owner):** `src/flux/lang/interp-live.ts` +
  `Object.setPrototypeOf(MATH1, null)` at ~:37 (mirror interp.ts:89). Fixes the **C2 REAL BUG**:
  a forged `{op:'math', fn:'constructor'|'__proto__'|…}` DAG made `makeLive` return garbage / throw an
  uncaught TypeError from `advance()`, diverging from the reference interpreter which rejects cleanly.
  Now interp≡live reject-parity. Bite-proven (revert→red). Oracle 663/0 (defensive-only, no legit
  output change). **This change was made BEFORE the "ask before dropping code" directive; owner should
  confirm keep.**
- Tests (test-only, safe): `interp.test.mjs` (interp≡live forged-math parity + forged-record
  hardening); `wasm-window.test.mjs` (live-stepper fence over PROGRAMS × seeds; collect all/none
  modes; collectFrom on stateful kernels; AGGRESSIVE fence over 8 deterministic hostile classes via
  new `mkClass` helper); `flux-chart-wiring.test.mjs` (deflake via `t.mock.timers`).
- Result: interp-live 100% func / 99.41% line (only :639 inputVal defensive left). The 10 steppers
  byte-match batch on 20 programs × (5 seeds + 8 hostile classes) — 0 divergences (steppers CORRECT;
  the gap was coverage, not correctness).

## 5. T2 — mechanized mutation-testing harness ✅ DONE

> **CLUSTER É-U ajouté (2026-07-12, session programme — owner GO, OBS scellage U R3/R4 relayées
> et IMPLÉMENTÉES)** : 6 cibles `EU-*` sur le déroulage des scans const-p (poids déroulé,
> frontière budget, tarif par-kind, ré-init pass2 [mécanise la jurisprudence DÉCADES], garde
> RD3, scratch POISON) — 6/6 KILLED au harnais (`npm run mutate -- --only=EU`). ⚠ Consigne
> gravée au catalogue : NE PAS ajouter de cible « usedKinds conditionnel » (k_* morte) —
> ÉQUIVALENT-PROUVÉ AUX OCTETS (binaryen O3 DCE ; scellage U R3 N4, sha ×3 témoins) ; l'oracle
> d'un tel invariant = temps d'émission ou census pré-optimize, pas les octets.

Built exactly as specced below: `scripts/flux-mutate.mjs` (engine, ~180 LOC) + `scripts/flux-mutants.mjs`
(24-mutant catalog) + `npm run mutate`. Invoke: `npm run mutate` (scoped+confirm) · `--full` (whole
suite per mutant) · `--only=<id|target|tag>` · `--list` · `--json`. Exit non-zero on any unexpected
survivor/invalid/dirty-source (CI-gate-ready, T6). Result 18/24 killed, 100% load-bearing adequacy, the
6 survivors all = documented missing-proofs (B1×3, D1, G1, D4). Full classification in the AUDIT T2 log.
To extend: add mutants to the catalog (each needs an exactly-unique `find`; the harness refuses ambiguous
sites). Original spec (for reference / extension):


Goal: convert "the suite bites" from a manual/narrative claim into a MEASURED number. No stryker in
repo; build a lightweight custom runner (test-only infra — no production change).
- **Where**: `scripts/flux-mutate.mjs` (+ a small catalog). Run scoped subsets of `test:flux` per mutant.
- **Design**: a catalog of mutation OPERATORS applied to specific product files by textual/AST
  patch (e.g., swap comparison ops, drop a guard, off-by-one a period, flip a sign, neutralize a
  reject `return`). For each mutant: apply → run the relevant test file(s) → expect RED → record
  SURVIVORS (green = a fault the suite can't catch). Restore between mutants (copy-file, never leave
  a mutated source).
- **Seed targets** (highest value): interp-live steppers, wasm codegen emit paths, cost.ts table,
  loader.ts firewall branches, infer.ts builtin guards. Reuse the KNOWN-should-die mutants documented
  across the 2-CLEAN history (handoffs mention many M-* mutants).
- **Deliverable**: `npm run mutate` (or a documented invocation) that prints `N mutants, K killed,
  S survivors` + the survivor list. Any survivor in a load-bearing path = a finding to report (a
  place a real bug could hide undetected) → deep-dive per directive #2.
- Keep it deterministic (seed any randomness; the harness itself must not be flaky).

## 6. PENDING OWNER DECISIONS (production changes — ASK before doing)

1. **Keep the T0 forged-math fix?** (already applied, verified). Expected: yes.
2. **D2 — meta.json key-closure**: `openFluxPack(meta + {evilExtra})` returns ok:true and the extra
   key survives to the consumer (manifest closes this via MANIFEST_KEYS; meta doesn't). Real hardening
   gap or intentional asymmetry? If fix: add a META_KEYS allowlist in loader.ts. → decide in T5.
3. **E2 — WorkerCtor seam** in `workers.ts::spawnFleet` (symmetry with browser
   SpawnBrowserOpts.WorkerCtor) so the node fleet's protocol guards + hostile-data + self-heal can be
   mutation-tested on real threads. Small production surface (test seam). → decide in T5.
4. **B2 — cost.ts:162 server-period clamp**: `Math.min(N_MAX, len)` uses the BROWSER N_MAX
   unconditionally → legal server kernels under-costed up to ~10×. Behavior fix (thread target nMax)
   or lock as intended? Affects fleet routing quality, not correctness. → decide in T6.

## 7. Resume

Read this file + `docs/AUDIT-flux-coverage-hardening.md` in full, `git -C <worktree>/m0trading-retrofit
diff`, then run the §0 gates to confirm green (853/0-fail, oracle 663/0, tsc 0). Then start **T2** (§5).
Honor the §1 directives (bug-hunt + classify + ASK before production changes). Merge stays deferred.
