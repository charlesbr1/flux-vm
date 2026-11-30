# SPRINT — terminer le plan Flux (multi-session)

Owner GO 2026-07-05 : « câblage browser du multi-worker d'abord, puis prioriser le plus
complexe ; les petites tâches rapides priorisées aussi ; ne rien oublier, tout faire,
ordre cohérent, le plus complexe en premier. » PAS de deploy (décision owner — chaque
merge = GO owner, deploy séparé). Worktree de travail : `flux-lang` (règle : jamais
d'édition flux directe dans game-draft). Cérémonial constant : revues adversariales
2-CLEAN séquentielles, fix-now, audit deferred après chaque passe, commits granulaires,
gate canonique `npm run test:flux` + tsc + lint:layers + Playwright flux.

## L'ordre du sprint

### S1 — Câblage BROWSER du multi-worker (owner : premier) — ✅ SCELLÉ 2-CLEAN (`e1252dbe`)
Design §10.5 puis impl. Morceaux :
- **S1a** : extraire le CŒUR du worker (RunMsg→DoneMsg, vues SAB, transferts) dans un
  module partagé ; deux entrées minces : node (`parentPort`) / browser (`self.onmessage`).
- **S1b** : l'adapter flotte browser — différences d'API assumées AU DESIGN : pas de
  threadId ni d'événement 'exit' (un Web Worker ne meurt pas spontanément : une exception
  non-catchée → `onerror` ; un hang de tâche → TIMEOUT de lot, politique à trancher) ;
  `terminate()` synchrone. Le contrat « jamais-un-hang » se prouve browser-side.
- **S1c** : le BUILD du worker (le vrai morceau dur) — suivre le mécanisme EXISTANT de
  `flux-compiler-worker.ts` (déjà buildé/servi browser : même pattern new Worker(URL),
  même chaîne bundle/minify).
- **S1d** : le service — `acquireSet` : si `crossOriginIsolated` && cores>1 && coût
  agrégé (costOfDag M3a) > seuil : partition MW-0 + flotte + InstancePool (affinité) ;
  sinon le chemin mergé-mono actuel (≡ fallback N=1 automatique).
- **S1e** : xmit.json — les 2 en-têtes COOP/COEP sur `^/chart(\.html)?$` (support par
  chemin CONFIRMÉ) ; CI Playwright avec les en-têtes sur NOTRE serveur de test
  (crossOriginIsolated=true prouvé) + le test fallback SANS en-têtes (N=1).
- **S1f** : revues 2-CLEAN.

### S2 — Petites tâches rapides (priorisées aussi — à intercaler dès S1 fini)
- **S2a — G : canal `{ color: <par-barre> }` du plot** (§15, reste #14b) : l'expr couleur
  = dataflow → colonne `colorDep` au sink plot ; `present-override.ts` reconnaît
  `color:` ; `indicator.ts` porte la colonne ; host `chart/indicators-host.ts` (précédent
  `histColorMode 'delta'` bucket-par-couleur). ~1 session.
- **S2b — revue finale de l'arc #14b** (couleur + input) avec la RE-CONFIRMATION dédiée
  du fix Paren+non-fini `f67e4621` (jamais re-revu 2-CLEAN). Petite.
- **S2c — MW-4 bench d'oisiveté** (petit) : mesurer perWorker réel vs idéal sur charges
  dogfood ; le vol-de-travail ne s'ouvre QUE sur évidence (>15-20 % d'oisiveté).

### S3 — LE PLUS COMPLEXE : représentations de prix T1→T4 (P&F flagship)
Design READY (14 rounds, 36 findings, §9 verrouillées — `docs/DESIGN-price-
representations.md` + HANDOFF). ~7-10 sessions, chaque tier SHIPPABLE :
- **T1** registry + A1 (gate byte-golden `renderSeries['candle']===renderCandles`) ;
- **T2** A2 ×8 + silhouetteMorph ;
- **T3** representation.ts + les 2 BREAKS (hook `reduce` LOD type-aware ; persistance
  dessins type-scopée threadée partout) + transition-core + runCrossfade + 1er type B ;
- **T4** P&F (box models, comptes Wyckoff = marche d'arêtes, 45°, tags codec) + Kagi +
  Line-Break + {Renko|Range}.
NOTE : chantier CHART (worktree DÉDIÉ, pas flux-lang) ; « fondation native avant le
grand Flux » (roadmap). Relire le design INTÉGRALEMENT avant T1.

### S4 — Chart wiring M5 : le moteur window-aware (§7 du design optimiseur)
Le 2ᵉ complexe (~3-5 sessions) : contrat pull FENÊTRÉ des indicateurs (natifs compris),
pan/zoom par replays checkpoint-based (flux : restore+warmup/window M5 — la capacité
attend, testée, mergée), politique de cache (échelle de checkpoints, budget par pane).
Chantier chart/moteur — worktree dédié. Campagne goldens anti-régression.

**✅ ACTIVATION FLOTTE (push+repaint) — SCELLÉE 2-CLEAN** (branche `s4-flotte-chart`, HEAD `1f0b3008`,
passes 6+7 indépendantes CLEAN consécutives ; 7 passes au total). Livré : (a) `tick.drop` — invalidation
CHIRURGICALE du runCache par (cols,rev,cfg), posée par runFor ; (b) au lot RÉSOLU **et tick encore
courant** (cols.rev lu au règlement) : drops par-membre → `opts.repaint` hôte → re-pull → le memo sert
(`fleetServes`, le témoin) ; (c) capOf ré-activé via la sonde réelle extraite (`fleet-probe.ts` :
COI && cœurs>1) ; (d) **`setActive` = LE branchement prod d'acquireSet** (glue `flux-chart-wiring.ts` :
instancesChanged→setActive débouncé 150 ms, repaint=invalidate+resize — le patron du host MTF) + routage
set dans makeRunner (clé réglages@script, fallback solo total). GATE tenu : `fleetServes > 0` via le VRAI
chemin `compute → runFor`, node (chaud/froid/échec/dispose/prod-complet/mixte-time) + navigateur réel
(`flux-coi-activation.spec.mjs` : COI réel, sonde réelle, binaryen+Workers+SAB réels, byte-exact 1≡N).
Fixes de revue : LRU sets+cfgSlots (rétention pilotée par les éditions user) · règlements par IDENTITÉ
de slot · data.time fonction PURE de cols (set mixte time/non-time corrompu par l'ordre — MED) ·
whenReady ré-ancré · skip du push sur tick périmé · debounce glue. Reste S4 : le window-aware ci-dessus
(le steady-state flotte — LIVE solo prioritaire aujourd'hui — s'y re-route).

### S5 — Tranches suivantes du langage (dogfood, à INTERCALER entre les gros blocs)
**LES 7 LIVRÉS + gate-verts + scellés 2-CLEAN (2026-07-07).** POLITIQUE f64 CANONIQUE (décision
owner) : valeurs f64 partout, f32 au sink d'affichage seul ; multi-étages = compositions/kernels
f64 PURS (pas de fround d'étage) ; goldens = référence f64 flux (pas l'oracle Rust f32) ; écart
~6e-8 au natif BY DESIGN ; le natif reste inchangé. Retrofit `macd` → f64 inclus (owner « pas
d'exception »). Kernels réels : `smma` (Wilder O(1)), `cci` (fenêtré fusionné, mean+MAD 2-passes,
garde). Compositions-lowerings (idiome `clamp`) : `dema`=2·e1−e2, `tema`=3·e1−3·e2+e3 (CSE partage
l'ema), `hma`=wma(2·wma(½n)−wma(n),√n) (période const v1), `atr`=smma(TR) sourceless (défaut 14),
`roc`=(x−x[n])/x[n]·100 gardé (période const v1). Chacun : lowering/kernel → gate I7 (interp≡wasm)
→ cost benché (smma/cci M3a) → tests (réf f64 <1e-9 + borne natif + na/edge/garde). Fix pack
OSC_FULL (cci/roc : borne osc ±∞ → null au meta sérialisable). Présentation D2 : cci refLines ±100.

### Horizon POST-sprint (hors périmètre, pour mémoire)
Le grand Flux P1 complet (vec/Mat/scan-préfixe, IDE P2, piliers, doc P6) — séquencé
par la roadmap APRÈS les fondations chart. T3 `@fast` parqué (conditions §6). Deploy =
GO owner. Vol-de-travail = seulement si S2c le justifie.

## Suivi
- [x] **S1 câblage browser MW (a→f) — SCELLÉ 2-CLEAN** (passes 6+7 indépendantes CLEAN sur `e1252dbe` ;
  fixes de revue : `43a39b34` whenIdle · `18be9784` acquireSet inputs · `e1252dbe` retries non-fini/HANG ;
  gate : test:flux 518/0 · tsc 0/0 · layers 430 · build 0 · Playwright flux 3/3)
- [x] **S2a G color — DÉJÀ FAIT** (découvert : `c8b78ccb`+`25ec0dcf`, testé unit+I7+browser, mergé ; docs périmées ;
  la revue finale de G absorbée par S2b)
- [x] **S2b arc #14b (couleur+input) — SCELLÉ 2-CLEAN** (zones COULEUR+INPUT, 2 passes indépendantes chacune ;
  `f67e4621` Paren re-confirmé + mutant garde-isFinite tué `470d38c7` ; scelle C OKLab + G {color:} + construction dynamique)
- [x] **S2c bench oisiveté MW-4 — VOL-DE-TRAVAIL NO-GO** (`6e4defc2` ; simulation event-driven : gain du vol-de-travail
  sur LPT = 0 UNIVERSEL — coûts connus ⇒ online ≤ LPT statique ; l'écart-optimum [≤37% sur charge adversariale] est
  un levier de partition NP-difficile, PAS le vol-de-travail ; garde `gainVol ≤ 0` rouvre MW-4 si coûts variables)
- [x] **Batch durcissement `input()` (follow-ups #12-#16) — SCELLÉ 2-CLEAN** (`718adb1d`, mergé game-draft `53e2ad9a`,
  test:flux 519/0) : validation input() prouvablement AIRTIGHT (17 branches this.err · 2 allowlists H8-19-kinds/H2-4-clés ·
  frontières `<` vs `<=` · KINDS produits kindOf+match-payload · plage inversée · observateurs cv/cvMax delay/cap/count).
  #12-#14 + H2/H3/H8(subsume #15)/H10/H11/H5-H6. **1 VRAI bug byte/mémoire** (trouvé par deep observer-enumeration) : un
  défaut Ident CONST (`k=5; input(k)`) fuyait cv/cvMax → knob traité comme const en aval + sous-allocation wasm (maxLen 20
  vs 10000) → fix strip cv/cvMax dans la branche Ident. Drops H1/H4 (bornes frac CEILées §3.2.4c, pas rejetées) + H7
  (couvert par sourceToDag). SUITE post-sceau (arc #13-Ident + leaf-source, tous scellés/en sceau) : #13 plancher/plage
  pour défaut Ident (M2 lit-guard + overflow ±Inf/NaN) · **input(source) = sélecteur de sources-FEUILLES** (provenance
  `isSource` via WeakSet keyed identité, littéral≡bind total) · **#13-Ident/B Dec-bind CLOS** (champ `decVal`, dispo S3
  box-sizes). Résidu de validation input() = ZÉRO.
- [ ] S3 T1 · [ ] T2 · [ ] T3 · [ ] T4
- [x] **S4 window-aware — SCELLÉ 2-CLEAN** (branche `s4-flotte-chart` ; design `DESIGN-windowed-pull.md` v2.1
  revu 2 passes puis 6 passes code — scellage passes 5+6 ; feed/emit dans l'adaptateur REC (warmup/beginWindow/
  advance+current), persistance paresseuse `c<0 && !rec`, make par BESOIN (WINDOW_BUCKET_MAX=4096, la compile
  géante a disparu du chemin live), CheckpointStore moteur réutilisée ; fixes : régression O(historique) natifs
  near-start (HIGH p2), E2E prouvant le vrai chemin (liveMakes>0, MED p4), sp._win, inter-buckets réels ;
  gate : G1 module 14/14 · flux-engine 8/8 · test:flux 551/0 · check FULL 0 · PW 48/48 + smoke 12k 1/1)
  · [x] **S4 ACTIVATION FLOTTE — SCELLÉE 2-CLEAN + MERGÉE game-draft** (`3d292705` ;
  gate fleetServes>0 via compute→runFor node+browser ; 7 passes, fixes LRU/identité/time-pure ;
  test:flux 541/0 · tsc 0 · worker 0 · layers 446 · purity 72/0 · build 0 · PW flux 19/19)
- [x] **S5 — 7 builtins LIVRÉS + scellés 2-CLEAN 07/07** (hash RÉELS post-rebase — smma `aa5d668d7` · macd→f64
  `219120485` · dema+tema `2c09e2394` · hma `e01c1a1fb` · atr `5458a5adc` · roc `1bfca9ecb` · cci `fae256857`) ;
  fixes de revue : LIVE≡BATCH isolé `e036b7c63` · pack OSC_FULL HIGH `1b0ec9961` · cost benché `a21e518cd` ·
  complexité-lock `19108369f` · cci refLines±100 + doc. Politique f64 canonique. Gate au sceau : test:flux 563/0.
  **MERGÉ dans `wyckoff-game-draft`** ⇒ **ancêtres de HEAD `6f1f9b96b`** (`git merge-base --is-ancestor … HEAD`=0),
  puis SUPERSÉDÉ par l'évolution en place (catalogue 7 → ~57, check 10579/0). *(Les hash de sceau d'origine
  `6f111032`… étaient des jumeaux PRÉ-rebase, supprimés — d'où l'illusion « PAS mergé » : `git cat-file` les rejette.)*
