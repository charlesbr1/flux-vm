# HANDOFF — flux-compute COMPLETION campaign (S13)

**SSOT for the follow-up campaign that closes the realizable envelope items of `DESIGN-flux-compute.md`.** The main campaign (S1–S12) is **SEALED 2-CLEAN and MERGED** into `wyckoff-game-draft`. This doc plans the 6 completion slices the owner GO'd ("fix all the remaining things"). Read this FIRST, then the sealed campaign SSOT [`HANDOFF-flux-compute-impl.md`](HANDOFF-flux-compute-impl.md) (§6 AS-BUILT FINAL = the 12-item envelope these slices draw from — **NB : les items 7/8/9/11 de ce §6 sont SUPERSÉDÉS par la présente campagne** [treemap squarify, hull réalisé, bezierBbox exacte, impliedVolPut, §7 L393] ; §6 reste le record historique du sceau S1–S12).

---

## 0. Where the main campaign landed

- **Sealed campaign**: S1–S11 each SEALED 2-CLEAN + S12 whole-campaign 2-streak (F1+F2 CLEAN). Branch `flux-compute-impl` @ `d807f734c`.
- **MERGED to game-draft** on owner GO → tip was `3ed479f89` at this handoff's writing (merge `80ac599f5`, 767 concurrent commits reconciled, 6 engine files UNION-resolved). Gate on merged tree: `npm run check` **12 951 tests / 12 918 pass / 0 fail**, det-math ✓, layer-law ✓.
- **A1 thesis held**: `wasm.ts`/`interp.ts`/`interp-live.ts` = 0 diff across the whole campaign (tables/Mat/domain libs = compile-time bundles over the frozen f64 op-set ⇒ I6/I7 by construction). **Every completion slice MUST preserve A1** — 0 new runtime op, 0 wasm change.

## 1. What "completion" means (scope — 6 slices)

These are the envelope items from §6 of the sealed handoff that are **realizable on the frozen surface** and were shipped as documented deviations or deferrals. The owner GO'd fixing ALL of them. NOT in scope (stay blocked, documented at §6 items 1/2/3/5/6/10): rng/mc (no analysis PRNG as-built), powerIter/gaussSeidel (deferred by design), perf.*/trades.* (post-v1 by design), clock-derived annualization (`time.barsPerYear` absent), macro metric series (Q7), fx÷fx chaining (asset-currency campaign). Do NOT scope-creep into those.

| Slice | Item | Shipped as | Target |
|---|---|---|---|
| **S13a** | `layout.treemap` squarify | SLICE-DICE (contract of amendment #1 held: positional, 0-weight→0-area) | Real **squarify** (Bruls–Huizing–van Wijk) — squarer aspect ratios, SAME contract |
| **S13b** | `geom.bezierBbox` tight | CONTROL-polygon (conservative ⊇ curve) | **Exact** bbox via quadratic derivative roots |
| **S13c** | `fin.impliedVol` put | CALL-only (put via user parity) | Native **put** variant |
| **S13d** | `geom.nearestOnBezier` | absent (nearestOnPath = polyline only; bezier composes manually) | Dedicated **sampled-bezier projection** verb |
| **S13e** | `geom.hull` | ABSENT (ErrUnbound — deferred, monotone-chain > budget) | **Jarvis march** (gift-wrapping, no stack) — REALIZABLE (re-derived, see S13e) |
| **S13f** | DESIGN §7 L393 correction | — (owner-signed doc bug) | Fix the false `sum÷count → ErrDim` parenthesis |

**S13e scope change (load-bearing)**: the sealed handoff deferred hull because monotone-chain (2 stable sorts + unrolled stack) ≈ 3 400 nodes at n=8 > useful budget. **Jarvis march is stack-free**: outer loop bounded by hull size ≤ n, inner loop n orientation tests (~10 nodes each) ⇒ ~640 nodes at n=8, ~1000 at n=10 — comfortably under MAX_NODES 3072. Hull is therefore IN scope. *(Pre-impl SKETCH — the as-built record §4 measured ~24·n² garde comprise, n=10 = 2 357, d'où HULL_MAX=10 ≠ 32 ; la conclusion « IN scope » tient.)*

## 2. Binding rules (same as the sealed campaign — do NOT relax)

- **Work in an ISOLATED worktree** off `origin/wyckoff-game-draft` (branch `flux-compute-completion`). NEVER touch the shared `<worktree>/m0trading`. NEVER merge to game-draft or `npm run deploy` without explicit owner GO. Push the campaign branch only.
- **A1 invariant**: 0 new runtime op, 0 wasm/interp/interp-live diff. All new work = bundles over frozen scalar ops (mirror geomStd/finStd/layoutStd already in dag.ts).
- **Gate at EVERY commit** — and note the merged tree has a STRICTER house gate than the campaign used:
  - `npm run test:flux` (fast, the campaign's inner loop)
  - `npx tsc --noEmit` (0 errors)
  - `npm run lint:layers` (clean DAG)
  - **`npm run check`** (the FULL house gate: adds **`lint:det-math`** — no `Math.<transcendental>` / `Math.log2` / `**` in the authoritative tier; route through `src/indicators/lib/det-math.ts` — plus purity/timing/codex-drift/wgsl). **This bit the merge** (`Math.log2` in fft lowering → integer bit-loop). Run `npm run check` before EVERY seal, not just `test:flux`.
- **Reviews**: sequential fresh **opus** agents (never parallel — rate-limit deaths, see [[agent-orchestration-sequential]]). Each slice sealed by **2 consecutive CLEAN adversarial rounds on byte-identical state**. Findings reset the streak. NITs (test-hardening class) folded at seal.
- **Granular commits** with explicit pathspecs. Update this handoff's scoreboard (§4) after every slice.
- **The borne-osc class lesson** (found 3 angles in the campaign: direct formula S9, new surface S10 r2, multiplier S10 r3): every new osc-claiming output kind MUST be checked against its true reachable range. geom/layout outputs are all `num`/`signal`/records-of-num (no bound claim) — but re-verify anything new.

## 3. Realization decisions (worked out — do NOT re-derive; verify then implement)

Code sites (merged tree): geom = `infer.ts` `geomCall` (SPEC table ~L5280) + `dag.ts` `geomStd` (~L5460); fin = `finCall`/`finStd`; layout = `layoutCall`/`layoutStd`. Tests: `table-domain.test.mjs` (geom/layout/fin), or a new `table-completion.test.mjs`.

### S13b — bezierBbox tight (SMALL, do FIRST as warm-up)
Cubic `B(t)` on control pts p0,c0,c1,p1. Per axis, `B'(t)/3 = d0(1-t)² + 2·d1(1-t)t + d2·t²` with `d0=c0-p0, d1=c1-c0, d2=p1-c1`. Quadratic `a·t²+b·t+c`: **`a = d0 - 2·d1 + d2`, `b = 2·(d1 - d0)`, `c = d0`**. Roots `t = (-b ± √(b²-4ac))/(2a)`, keep those in `(0,1)` (select-gated). bbox extrema = min/max over `{B(0)=p0, B(1)=p1, B(t) for each valid root}`. Degenerate `a≈0` (linear deriv) → `t=-c/b` if `b≠0`. Discriminant `<0` → endpoints only. Ops: +,−,×,÷,sqrt (all frozen/det-math). ~60–80 nodes. Replace the control-polygon min/max at `dag.ts` bezierBbox case; kind unchanged (rect of num). Test: a bezier whose curve bulges past its control hull (e.g. p0=(0,0) c0=(0,1) c1=(1,1) p1=(1,0) → true max-y = 0.75 at t=0.5, control-poly said 1.0).

### S13c — impliedVol put (SMALL)
Vega is IDENTICAL for call and put (`∂put/∂σ = ∂call/∂σ`). The shared `bs()` helper in finStd already returns `{call, put, ...}`. So put impliedVol = same Brenner-Subrahmanyam seed + same Newton `σ ← σ − (V(σ)−p)/vega(σ)` with **residual `bs().put − p`** instead of `bs().call − p`. Add sibling `fin.impliedVolPut(p, s, k, t, r, maxIter:lit)` (mirror the call entry in finCall + finStd; ~10 lines infer, ~5 dag). Kinds identical (`{sigma:num, converged:signal}`). Seed floor σ≥1e-9, converged=residual<1e-9 (S9 r2 law). Test: roundtrip iv_put(BS_put(σ=0.2)) = 0.2 ≤1e-9; deep-OTM put converged honesty.

### S13d — nearestOnBezier (SMALL)
New verb `geom.nearestOnBezier(p:V2, bz:bezier, samples:lit)` → V2. Sample the cubic at `samples` points via the SAME De Casteljau sampling `bezierLen` uses, build the implicit polyline, run the existing `projSeg` + strict-`<` first-wins argmin (reuse `nearestOnPath`'s inner logic). `samples ≤ 64` (§5.1 cap), default sensible (16). Returns the nearest sampled-polyline point (approximation — DOCUMENT: not the analytic foot, which needs a cubic root solve; sampled is the v1 convention, mirror bezierLen). ~samples×15 nodes. Add to the SPEC table (a='zvs'-ish: point + bezier + lit) + geomStd case. Test: nearest on a known bezier vs offline sampled reference.

### S13e — hull (Jarvis march — MEDIUM)
`geom.hull(pts: vec<V2>[n])` → `{ verts: vec<V2>[n], count: num }` (NA-padded; hull is a SUBSET in CCW order — NOT positional, document like sort). Algorithm, fully unrolled:
1. **start** = leftmost point (min x, tie min y) — n selects tracking (bestX, bestI).
2. **march**: outer loop `k = 0 .. n-1` (max hull size = n). At each step, from `current`, find `next` = the most-counterclockwise point: init `next = (current+1) mod n`; for each candidate `r`, if `orientation(current, next, r) < 0` (r is CCW of the current edge) then `next = r`. `orientation(a,b,c) = (b.x-a.x)(c.y-a.y) - (b.y-a.y)(c.x-a.x)` (cross product, all frozen ops). Append `current` to output at slot k; `current = next`; if `next == start` stop (mask remaining slots to na, bump count).
3. **degenerate**: `n < 3` → all points are the hull; all-collinear → the march returns the 2 extremes then closes (count=2). Guard the orientation ties (==0) → pick farther point (or the impl-pinned first, document).
~n² orientation tests × ~10 nodes ≈ 640 (n=8) / 1000 (n=10). Envelope `n ≤ VEC_SORT_MAX (32)` for consistency, budget-honest ErrTotal above. Remove the ErrUnbound guards at `infer.ts:5298` + `dag.ts:5822`; add the SPEC entry + geomStd case. Test: square-with-interior-point → 4 hull verts; collinear → 2; triangle → 3; CCW order pinned.

### S13a — treemap squarify (HARDEST — do LAST)
Amendment #1 names **squarify (Bruls–Huizing–van Wijk)**: greedily fill a row with items while the worst aspect ratio improves, else start a new row on the remaining rect; the internal sort-by-weight-descending is re-attached to INPUT positions (positional output, D3 convention). Slice-dice (shipped) HONORS the contract (positional + 0-weight→0-area) but gives worse aspect ratios — squarify is a QUALITY upgrade, not a correctness fix. Unrolled realization via **rowId** (register-state, data-dependent control flow flattened to selects):
- **Pass 1 (cut bits)** `b_i`: walk items, accumulate current-row sum/min/max; at each item compute worst-aspect-ratio WITH vs WITHOUT the item; `b_i = 1` (start new row) when adding worsens the ratio. ~30 nodes/step.
- **Pass 2 (rowId)** `c_i` = prefix-sum of `b`.
- **Row sums**: `Σ w_j·[c_j == c_i]` — O(n²)·~3 nodes.
- **Geometry**: register the remaining sub-rect at each cut; each item's rect = its slice of its row's band; `select` by rowId. Layout direction alternates by which side of the remaining rect is longer.
- The internal **sort + re-attach** uses the `lexSortCarry` precedent (S4). n ≤ 8–10 (~2k nodes). Positional output preserved (re-attach to input order); 0-weight → 0-area (shared prefix node, bit-exact).
**Pin against D3**: compute the reference squarify layout offline (weights e.g. `[6,6,4,3,2,2,1]` in rect `{0,0,6,4}`) and assert the rects match. If the unrolled cost blows the budget at the needed n, the fallback is to keep slice-dice and document squarify as still-deferred (owner ratifies) — but try Jarvis-style register flattening first, it likely fits n≤8.

### S13f — DESIGN §7 L393 correction (DOC — owner-ratified)
`DESIGN-flux-compute.md` §7 L393 contains: *"(JAMAIS `g.col.sum() ÷ g.count()` littéral, qui typerait `α ÷ osc(0,N)` = `[ErrDim]`, aucune arête `D÷osc`)"*. **This is factually wrong**: A2/§6 L357 (`pv÷ratio→pv`, "÷ par sans-dim préserve") and as-built `kinds.ts` (`D ÷ sans-dim → D`) both admit it; tested positive in the sealed campaign (S11 §1b: `sum÷count` types `price` AND ≡ mean asserted at 1e-9 — the bit-equality was probe-verified in S11 r1, the word « bit » deliberately retired from the assertion [n1 resolution]; seal-fold S13f). Rewrite the parenthesis to the TRUE reason: *"mean() est la voie canonique (divise par le compte des présents `g.count()`) ; le quotient littéral `g.col.sum() ÷ g.count()` type AUSSI (`D ÷ sans-dim → D`, A2) et calcule la moyenne, mais duplique la mécanique du réducteur — c'est la raison de préférer mean(), pas une erreur de type."* Owner-signed doc → this edit is owner-ratified (the GO covers it). No code change; the sealed §1b test already pins the true behavior.

## 4. Slice scoreboard (update after EVERY slice)

Suggested order: **S13b → S13c → S13d → S13e → S13f → S13a** (small warm-ups first, hardest last, doc-fix cheap). Each row: impl commits + streak.

| Slice | Status | Streak |
|---|---|---|
| S13b bezierBbox tight | **SEALED 2-CLEAN** — impl `9d03b26b5` (exact roots, 3-candidats select-gatés, repli p0), rounds 1+2 CLEAN sur état byte-identique ; NITs foldés au seal : tests §1c (deux-racines-ouvertes + disc=0) ; notes : coût réel ≈219 nœuds/appel (l'estimation §3 « 60–80 » était basse ~3×, CSE/DCE ramènent ~111 en usage partiel) ; sémantique na INTÉRIEURE changée (dégradation aux EXTRÉMITÉS restantes, plus aux points de contrôle restants — documentée au site, plus juste [la bbox est celle de la COURBE], aucun test/contrat n'épinglait l'ancienne — owner nod au merge) | 2/2 |
| S13c impliedVol put | **SEALED 2-CLEAN** — impl `7fa043adc` (case partagé, Vof résidu put, vega/seed communs, DCE prouvé par histogramme d'ops r1 : Δ=26 neg exactement), rounds 1+2 CLEAN sur état byte-identique ; r1 a PROUVÉ le jumeau call byte-identique pré/post (md5 des dumps de nœuds) ; r2 a couru les bords (t=0, r<0, plancher σ, p=borne, maxIter=64 → ErrTotal budget PRÉCÉDENTÉ du jumeau, wasm≡interp≡live 0 diff u64, convergence à l'itération 6 — marge ×2) ; NIT foldé : narration ≈984 nœuds/résolveur (pas 850), programmes de test 2006/2081/1045/1936 | 2/2 |
| S13d nearestOnBezier | **SEALED 2-CLEAN** — impl `e47e6e32f` (SPEC 'vzi', De Casteljau const-t miroir bezierLen + argmin projSeg strict-< miroir nearestOnPath, 5e consommateur z au banc units-closure), rounds 1+2 CLEAN sur état byte-identique ; r1 : recomputation f64 bit-à-bit des fixtures, budget mesuré (A 2003 / B 1519), pin na tracé ; r2 : wasm≡interp u64 sur données hostiles (NaN/±Inf/−0/subnormaux), tie EXACT premier-gagne, CSE multi-samples sans diaphonie ; NOTES foldées : `samples` REQUIS (le « default 16 » du §3 était irréalisable dans geomCall — arité fixe uniforme, précédent bezierLen ; documenté au site) ; plafond EFFECTIF ≈ 48 samples (64 nominal §5.1, budget de graphe garde-fou — ErrTotal propre, précédent impliedVol maxIter) | 2/2 |
| S13e hull (Jarvis) | **SEALED 2-CLEAN** — impl `13c104f39` + fix `6e155d0ff`, rounds 1'+2' CLEAN sur état byte-identique post-fix (le r2 initial a payé 1 MED : 2-cycle fp sur entrées QUASI-colinéaires → multiset ; garde DEAD-ON-REVISIT généralisée [mort à l'égalité de valeur avec tout sommet émis — sur-ensemble strict de l'arrêt nxt==start, prouvé équivalent sur 6000 cas exacts, classe dégénérée fermée 0/4000] + repro épinglée §4d) ; fuzz cumulé ≈ 19 000 cas vs oracles indépendants (monotone-chain + brute-force), wasm≡interp≡live u64 (chaînes profondes via CHAIN_SPILL_DEPTH), métamorphique na 1000/1000 ; DÉVIATIONS documentées (owner ratifie au merge) : Jarvis ≠ monotone-chain du design §6b (> budget) ; sortie record {verts NA-paddé CCW, count} ≠ vec nu ; **HULL_MAX=10** ≠ l'esquisse n≤32 (~24·n² nœuds mesurés — n=10 = 2 357, n=12 > MAX_NODES seul) ; NITs foldés : narration ~24·n² partout | 2/2 |
| S13f §7 L393 doc fix | **SEALED 2-CLEAN** — impl `362840d63` + paiement r1 `856ec7e8e` (MED : « bit-à-bit » → « ≡ mean asserté à 1e-9 », la lettre exacte du pin S11 §1b dont le mot « bit » avait été RETIRÉ [résolution n1] ; NIT : citation guillemetée redevenue VERBATIM `α ÷ osc(0,N)`), rounds 1'+2' CLEAN sur état byte-identique ; chaque atome factuel vérifié aux ancres (kinds.ts:1156 D÷sans-dim→D, infer count→osc(0,N), A2 §6 L357, autorité owner §3) ; aucun consommateur aval n'enseignait la fausse règle ; fold au seal : la surenchère « bit-for-bit » PRÉ-existante du présent handoff (§3 S13f L71) corrigée | 2/2 |
| S13a treemap squarify | **SEALED 2-CLEAN** — impl `27fc7a431` (l'esquisse rowId RÉALISÉE : tri sortLanes/réseau S4 + marche registres [worst amax/amin/s, coupe STRICT, bande côté-court, snapshot pré-blend] + rowId + géométrie selects + re-attache positionnelle ; SQUARIFY_MAX=10 [~26·n² plein-consommé, n=10 = 2 591], AU-DELÀ retombée slice-dice S10d VERBATIM — totalité préservée, owner ratifie la déviation vs « squarify intégral ») ; rounds 1+2 CLEAN byte-identiques : r1 bit-exact vs miroir indépendant ×5000 + équivalence d3.ratio(1) prouvée algébriquement + tiling exact ×9000 + parité wasm NaN-payloads ; r2 rangs croisés par-barre positionnels, defs/CSE, rects dégénérés, gates, réseau partagé, spreads 1e±300 (Inf seulement en cellules mesure-zéro invisibles) ; le PIN BHvW/D3 [6,6,4,3,2,2,1]@6×4 = les 7 rects du papier ; contrat #1 tenu aux 2 chemins (0-poids zéro-aire EXACT jamais-na [gardes sel], zéros groupés en queue, d3-conforme amin'=0→+∞→coupe) ; NIT foldé : borne dénormale Σw < 1.3e-307 documentée au site (scale déborde → na propre, non-physique) ; fixtures S10d PRÉSERVÉES par le chemin neuf | 2/2 |
| S13z whole-completion 2-streak | **SEALED 2-CLEAN** — F1+F2 opus CLEAN sur HEAD `2cccd28f8` byte-identique ; F1 : A1 sur le diff VRAI de base (`f471cd89f..HEAD` = 8 fichiers attendus, wasm/interp/interp-live/kinds 0-diff), matrice de composition inter-tranches (5 programmes, interp≡live≡wasm), chaînes profondes wasm (hull n=10 via CHAIN_SPILL_DEPTH), ruling na-model (absorb verbe-niveau composé d'ops Kleene gelés — AUCUN régime neuf op-niveau, cohérent conformance), scoreboard/owner-flags/gates/git ✓ ; F2 : 3 programmes utilisateur bout-en-bout (33 checks oracles), 5 mutations TOUTES tuées (patch-run-revert byte-clean), fuzz ~900+ vs oracles indépendants (tiling analytique squarify ×120, bbox⊇courbe ×250, hull ≡ monotone-chain ×300 exacts, ivPut honnêteté ×620), messages d'erreur utilisateur ✓, compile ms-class ; NITs foldés : pointeur sketch→§4 au §1 S13e, note de supersession §0 | 2/2 |

## 5. Resume protocol (exact first steps)

1. `cd` into the isolated worktree (create if absent): `git worktree add <path> -b flux-compute-completion origin/wyckoff-game-draft`. Run `npm install` (no committed lockfile — the kickoff trap). Baseline `npm run check` green.
2. Read this handoff + the sealed [`HANDOFF-flux-compute-impl.md`](HANDOFF-flux-compute-impl.md) §6, + `DESIGN-flux-compute.md` §6/§6b + amendments #1/#3.
3. Start **S13b** (bezierBbox tight, smallest): read `dag.ts` geomStd bezierBbox case + infer geomCall SPEC entry; implement the quadratic-roots bbox; add the discriminating test; gate (`test:flux`+`tsc`+`lint:layers`+`check`); commit; launch 2 sequential opus adversarial rounds; seal on 2-CLEAN; scoreboard.
4. Proceed down the order. After S13a, run the whole-completion 2-streak (F1+F2 fresh opus over all 6 slices' cross-coherence + the merged-tree house gate), then STOP for owner GO before any merge.

**Never** merge/deploy without GO. Push the completion branch only. Sequential opus reviewers. `npm run check` before every seal.
