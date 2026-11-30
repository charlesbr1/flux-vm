# HANDOFF — Flux `verifyPack` recompile-provenance + N_max étape 2

**Status: ✅ DONE + MERGED into game-draft, NOT deployed.** (2026-07-05)

This closes the whole `verifyPack` security arc (5 adversarial reviews, sampling → recompile-provenance) and N_max étape 2. Both are merged. The next flux chantier is the **optimizer §7.1**.

---

## What shipped & where

- **Merged** `flux-lang → game-draft` (`wyckoff-game-draft`) at merge commit **`6ab76514`** (`--no-ff`, **0 conflict**). 23 commits (`72c429bc`…`e18fbaf5`).
- **Re-gate in game-draft = GREEN**: `tsc 0` · flux **361/0** · layers **421/0**.
- **NOT deployed** — separate owner decision; nothing changed in prod.
- **Undo point**: `git reset --hard ddbb37d8` on `wyckoff-game-draft`.
- **Browser (Playwright) tests NOT re-run post-merge** — same code as flux-lang where they were green; N_max is byte-identical at the browser target, chart render unchanged. Optional belt-and-suspenders: re-run them.

### Block 1 — N_max étape 2 (per-target compile) — commits `72c429bc`→`ae913cba`
- `CompileTarget { nMax }` in `flux/lang/limits.ts` — browser `N_MAX=10000` / server `N_MAX_SERVER=100000`.
- Server packs (period/delay up to server ceiling) build/load/verify server-side, **rejected net** browser-side (loader-gate `nMax(env) ≥ maxLen`).
- **Invariant**: nMax is NOT in the computed bytes — a const/bounded program is byte-identical cross-target; only an UNBOUNDED length-knob (`o.hi ?? nMax`) allocates to nMax. Gate stays interp≡wasm at the SAME nMax. Default browser = byte-identical.
- **2-CLEAN validated.**

### Block 2 — `verifyPack` = **recompile-provenance** (the big redesign) — commits `fdc78bb9`→`e18fbaf5`
**THE model:** `verifyPack` RECOMPILES the shipped source→wasm (`compileDagWasmPack`, same pinned toolchain) and compares **bytes**: `sha256(recompilation) == manifest.wasmHash` (+ `meta` + `maxLen` + `presentation` via JCS). Byte-identical ⇒ the shipped wasm **IS** the compilation of the source ⇒ **SOUND for ALL inputs at once** (every knob, continuous values, multi-knob, huge periods, batch AND live). **Zero sampling.**

Two owner decisions got here: (1) "**pas d'IR livré**" — an `open` pack ships **SOURCE+wasm** (never `ir/dag.json`); `closed` ships wasm only; verify re-derives the IR from the source ⇒ the IR is never transported/forgeable. (2) "**ok A**" — recompile-provenance replaced the interpreter-differential sampling, because 5 reviews proved sampling had FUNDAMENTAL coverage gaps (a lie at a measure-zero continuous float, a multi-knob integer joint, a period past a perf cap) + an unbounded-sweep CPU DoS — none of which byte-comparison has.

**Files (all merged):**
- `flux/pack/verify.ts` — **NEW** (~78 l., node + browser compiler-worker; imports binaryen via `compileDagWasmPack`). `verifyPack`. **Deterministic** (no crypto).
- `flux/pack/loader.ts` — **gutted 383→169 l.**: the browser-safe LOAD path only (`openFluxPack` + safety gauntlet + seal + meta re-canon). **NO binaryen.** All sampling removed (no dead code).
- `flux/pack/loader-firewall.test.mjs` — **NEW**: locks "loader.ts import closure NEVER reaches binaryen" (the layer-linter can't — all `flux/**` is tier T4). Robust import parser (multi-line / `export…from` / dynamic `import()` / side-effect / require) + a self-test (9 leak fixtures caught, `import type` not flagged).
- `flux/pack/writer.ts` — ships SOURCE not IR; `buildFluxPack` is **fully total** (`canonicalBytes` + `zipStore` wrapped → `{ok:false}`, never a throw).
- `flux/pack/manifest.ts` — closed-schema (rejects unknown top-level keys + `__proto__`).
- `flux/lang/wasm-run.ts` — `barBase === stateBytes` in `validateMeta` (anti snapshot-amplification).
- `docs/DESIGN-flux-wasm-runtime.md` §2.4 — rewritten to recompile-provenance (the IMPLEMENTED model).

**⚠ KEY FACT — binaryen is NOT node-only.** The npm `binaryen` 130.0.0 is an **Emscripten wasm build** that detects & runs in node, browser main, AND worker. The Flux editor ALREADY compiles in a browser Worker (`flux/display/flux-compiler-worker.ts` → `flux-compile-impl.ts` → `wasm.ts`). It's kept out of the DEFAULT bundle for **SIZE** (~2.5MB gz, lazy-fetched at editor intent), not because it can't run in-browser. So `verifyPack` runs in node OR that compiler worker — **never** the default chart bundle. `loader.ts` stays browser-safe (the firewall test enforces it).

**Reviews:** `verify.ts` is **2× CLEAN** (pass-1: 540 honest configs recompile byte-identical, zero false-reject; pass-2: soundness argument `sha256⇔bytes` / JCS canonicalization / totality) + a **confirmation pass CLEAN**. The 2 pass-2 ADJACENT findings (firewall regex robustness; `buildFluxPack` totality on non-finite osc bounds) are fixed + tested.

**Boundaries (INHERENT, named — not gaps):**
- `kind:app` capabilities = a privilege-authorization layer, no source ground-truth to couple; app-plane unbuilt.
- Non-source metadata (name/author/license/icon) is correctly NOT coupled (not semantic).
- Wiring `verify.ts` into a real install/publish gate = the **marketplace/registry project (unbuilt, awaits Supabase)**. `verify.ts` is the sound, tested FUNCTION; nothing calls it in a product flow yet.

---

## What's NEXT (roadmap — see memory `project_flux_optimizer_priority`)

1. **OPTIMISEUR §7.1** — the prioritized flux chantier (owner: "prioriser TOUTES les optimisations"). Tiers T0/T1 (const-fold · DCE · **CSE global** inter-script · **fusion** ordre-préservée; bases already in `dag.ts`) then T2/T3 aggressive (data-dependent, additive-au-gel). **Guard-rail: `O0 ≡ O3` byte-exact** (translation-validation vs the interpreter oracle) — the optimizer is a pure perf gain, never a correctness risk.
2. Then by DECREASING difficulty (owner: hardest first): ① **P5 engine breaches** (Renko/P&F — data-dependent bar count, breaks "1 bar = 1 time slot"; hardest+riskiest) · ② **Compute pillar** (Table/Col query engine) · ③ P3 Canvas · ④ P4 Transitions · P2 IDE · P6 doc · App-plane (post-v1).
3. **Deploy** (separate owner decision) — flux is merged but nothing is deployed.

---

## Conventions / gotchas (carry forward)
- **Worktree isolation**: flux dev is the `flux-lang` branch, worktree `<worktree>/m0trading-fluxlang`. NEVER edit `m0trading-game-draft` directly for flux work; NEVER `git stash`. Commit granular, stage own files only.
- **Chat FR, docs/code-comments EN.** Tests are the proof; native TS strict.
- Gates: `node --test --experimental-strip-types <files>` · `npx tsc --noEmit -p tsconfig.json` · `node scripts/check-layers.mjs`. (`--test` runs `.ts` strip-only: TS **parameter properties** in constructors are NOT supported — use explicit field + assignment.)
- **Adversarial reviews = 2-CLEAN** (2 consecutive clean passes, distinct angles), `model: opus`, run SEQUENTIALLY (mutation-testing on a shared worktree races if parallel), scratchpad OUTSIDE the repo, leave `git status` clean.
- **binaryen NOT node-only** (see above) — it runs in the compiler worker.
- **Merge = owner GO; deploy = separate owner decision.**
