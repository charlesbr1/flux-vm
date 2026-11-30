# HANDOFF — TRANCHE SAB-FLOTTE : CLÔTURE — as-built 2026-07-25

Lane `t7-lane`, worktree `~/m0trading-t7`. La tranche dédiée (ruling owner 2026-07-24) qui
solde T7.h/i #1 + la queue O1 (items 3-6) + **3 des 4 consignés relaxables** du registre T7
(la dérive EN/FR guarantees.md reste antécédente — §5). Chaque volet scellé 2-streak
adversarial Opus (A-par-volet) CLEAN×CLEAN.

⚠ Les renvois `scratchpad/…` de ce document sont des ARTEFACTS DE SESSION vivant dans le
worktree `~/m0trading-t7`, NON VERSIONNÉS : un clone frais de `origin/t7-lane` ne les a pas.
Leur substance décisionnelle est reportée ici (§2 surtout) — le handoff se suffit à lui-même.

## 1. LES 3 VOLETS (as-built)
1. **SAB-actifs (D7 LEVÉE)** — commit `0ed8a8561` (+ chore re-cible `8b022b55b`) :
   hostColumnsToSab annuaire trié + blocs 6-col/clé ; RunMsg.assetKeys REQUIS ; runTask
   vues SAB null-proto ; enrichAssets AU KICK (ordre SAB-sync load-bearing) ; memo
   lastFleet agen=agenAtKick (miroir lastRun) + staleAgen. Parité 1≡N-actifs PAR
   CONSTRUCTION (uploadAssets partagé, clé absente = na CANON ; union(tâches)==merged
   prouvé ×7 + argument clé-MORTE). AUCUNE garde hook (na≡na).
   BENCH M4 ancre : taxe SAB +305 µs/lot async (170→475 µs, 18 col) ; lot/mono avec-actifs
   1,11× (régime S1e) ; sans-actifs 0,89× ; pull servi memo évite ~1 037 µs bloquants.
   Mutants T7SAB 12 + O1B-fleet-guard re-ciblé. Design : scratchpad/SABflotte-design.md ;
   revues scratchpad/revsab/report-r{1,2}.md.
2. **chunk-ABI+actifs (bail feedRange LEVÉ)** — commit `fc44e24fc` : `ensure` partagé
   per-barre/plage + sliceBars subarrays zéro-copie + ceinture hors-bundle. **×7,0 mesuré**
   (90,45→12,92 ns/barre, parité d'état exacte 50k). Invariant d'engagement C3 : K moteur
   (1024) ≤ min-bucket (2048) — documenté au site. AS-L3 FLIPPÉ + AS-L3b couture na-CANON
   2-clés. Mutants T7HI-feedrange-nobail re-ciblé +
   cache-nogen re-ancré + T7CHK ×2. Revues : scratchpad/revchk/report-r{1,2}.md.
3. **per-sink hasLive (T7-PSL)** — commit `0d1315402` (message complet au commit) :
   NodeAnnotation.live démasqué (R21-Z2), SinkSpec.live absent-si-faux
   (attribution INFER pré-CSE — le théorème anti-CSE épinglé par LE piège
   `plot live(close)\nplot close` + preuve-par-ids), series[j].live, register.liveSeries
   (label>noms>espèce), ligne additive panneau (pin #8.4 intact). 3 rounds (1 purge puis
   2-streak) : r1 DIRTY B-1 **trojan-source** PURGÉ (label mark BRUT jusqu'au chip.title —
   map(showForged) à la construction de la ligne, frontière de présentation + jambe bidi +
   mutant show-revert VERBATIM) ; r2 CLEAN (purge jugée complète end-to-end ; folds LOW-A type
   FluxService.register élargi + OBS-2) ; r3 CLEAN (311 tests état-final ; strip
   CompiledMeta prouvé runtime+type ; fold LOW-C `||` label-vide post-r3 re-prouvé).
   Périmètre : alert/assert firewallés ; feed consigné (badge programme couvre). Mutants
   T7PSL ×7 (6 volet + show-revert) + T7I84 ×2 re-ancrés. Design : le THÉORÈME anti-CSE =
   scratchpad/T7PSL-design.md ; revues scratchpad/revpsl/report-r{1,2,3}.md.

## 2. STATUTS (la queue O1 + relaxables — zéro item silencieux)
- **O1 #3 caps séparés** : NO-GO-par-défaut (classe T7.g) — coût de l'éviction croisée déjà
  chiffré au code (~1 bitCopy sûre / 4 settles, µs amortis, jamais un stale) ; ré-ouvrable
  sur profil réel.
- **O1 #4 validateMeta show()** : DÉJÀ EXÉCUTÉ (MT-SHOW post-O1, GO owner) — clos par
  CONSTAT : show() local wasm-run:229 + miroir interp via show partagé dag-validate +
  3 mutants MT killed + pin parité ri.error===rw.error. L'item du registre était périmé.
- **O1 #5 saneBundle GIGO** : record confirmé (contrat producteur asof.ts:23-25).
- **O1 #6 découverte manifeste** : record confirmé (pas de demandeur UI).
- **O1 §4.1 « ne pas kicker la partition »** : DISSOUS par la levée D7 (la partition SERT ;
  un settle ne la re-kicke pas — clé (base, bucket) indépendante de la donnée).
- **forming-kernel** : NO-GO CHIFFRÉ — la relaxation = steppage spéculatif ~20+ kernels
  spec-step ×2 codegens + SNAP_LAYOUT_VER bump + nouvel oracle métamorphique = une TRANCHE
  entière (≈ l'item #8). Ré-ouvrable comme « T-forming-kernel ». Les DEUX sites de la borne
  v1, vérifiés à la clôture : **dag.ts:884** (le commentaire « op à ÉTAT sous un bucket
  FORMANT ⇒ steppage spéculatif », enregistré AVANT la réécriture g* — couvre création ET
  hit CSE) et **dag.ts:8089** (l'unsup NET, dont le message guide l'utilisateur : retirer
  live() du clock ⇒ unités CLOSES servies). Chiffrage détaillé :
  scratchpad/SABtranche-statuts.md (⚠ ses renvois de ligne dag.ts:873/7809 sont PÉRIMÉS —
  les bons sont ci-dessus ; idem son O1 #3 flux-service.ts:995-999 → **:1028-1037**).

## 3. BORNES/CONSIGNÉS de tranche (bénins, comptés)
- Lot-en-vol au settle : fenêtre 1-lot display-only auto-guérie (classe live-asof 1-frame).
- **Taxe copie SAB = `(6+6K)·n·8` octets par lot** (K = nb d'actifs) : ASYNC, hors chemin de
  pull. +305 µs mesuré à K=2 (6→18 colonnes) ; croissance LINÉAIRE en K. rev-r2 B1
  (« timeoutForWork n'échelonne pas la copie ⇒ timeouts spurious à K élevé ») CLOS PAR LA
  MARGE : 475 µs ≪ plancher 500 ms — **à re-mesurer si K croît d'un ordre de grandeur.**
- Frontière difforme hostColumnsToSab : ceinture morte (alignFor = seul écrivain).
- Fallback ABI pré-É6 : prouvé-par-équivalence (snapshot ≡ ×6 plages, non-togglable en test).
- Alloc chunk : K×6 vues + 1 record par CHUNK (0-copy > 0-alloc pour colonnes memoïsées).
- T7-PSL feed : pas d'attribution per-sink (badge programme couvre — pas de demandeur).
- **T7-PSL granularité NIVEAU-SINK (rev-r1 LOW-2)** : un plot multi-exprs dont UN SEUL expr
  est live teinte TOUTES ses séries — sur-approximation FAIL-CLOSED assumée ; le per-COLONNE
  serait le raffinement suivant (sans demandeur). Documenté au SinkSpec (dag.ts:193-196).
- DRY ASSET_FIELDS (r1-C2 SAB) : hors périmètre.
- Consignés revues PSL : **OBS-1** series[j].live WRITE-ONLY (prospectif — un renderer
  par-série peut s'en saisir) · **OBS r1** def.label BRUT pré-existant (indicator:551) =
  durcissement HORS-volet, nommé tranche suivante · **LOW-1** nom anonyme 'v' sans alias
  (['close'] en pratique — cosmétique) · divergence mineure r1↔r2 nommage anonyme (hors
  matrice).

## 4. GATES FINAUX DE LA TRANCHE (l'union de clôture — 2026-07-25, sur l'état poussé)
Base : rebase tronc `226176c09` — **59 commits rejoués** (les 58 de la lane + ce doc de
clôture, rejoué lui aussi puis amendé pour graver §4), **0 conflit**. Union courue EN SÉRIE
(jamais un gate ∥ mutate). ⚠ Le recompte par DATE de committer sous-estime à 58 : l'amend
post-union re-date ce doc — c'est le reflog qui fait foi.
- **occ-check ×2 méthodes** : **879 mutants, find ×1 chacun, 0 orphelin** (méthode 1 =
  import MUTANTS + count par target ; méthode 2 = `grep -cF` indépendant sur 11 ids des
  clusters touchés T7PSL/T7SAB/T7CHK/T7HI/T7I84/EU-poison — 1 chacun).
- **tsc ×3** (base · codex · worker) : CLEAN.
- **lint det-math** : 106 modules autoritaires, 0 `Math.<transcendental>` direct.
- **flux SÉRIEL complet** (`test:flux`, concurrency=1) : **2846 tests — 2840 pass / 0 fail
  / 6 skip**, 132,7 s, EXIT 0.
- **mutate CATALOGUE ENTIER** : **879 mutants — 871 KILLED / 8 survivants / 0 INVALID /
  0 error** ; adéquation sites porteurs **100,0 % (871/871)**. Les 8 survivants sont les
  gaps DOCUMENTÉS pré-existants, inchangés par la tranche : MT-show-wasm-{src,fn,kid,
  pfield} + DG-guard4 + DR-genargs-cap + T7C2-groupscale-raw (équivalents PROUVÉS par
  domination/redondance) · T7C3-pick-collapse (INATTEIGNABLE — backstop défensif, PAS un
  équivalent).
- **gpu-oracle** : **104 scènes** vérifiées, real-GPU offscreen [darwin-arm64-apple-metal-3],
  déterministe ×2.
- **e2e flux-scene** (chromium-headed-gpu) : **4/4**.
- **Benches** : ancres posées aux sceaux, NON re-courus à la clôture (benches jamais
  simultanés — un bench sous charge d'union ne mesure rien) : M4 flotte = taxe SAB
  +305 µs/lot async, avec-actifs 1,11×, sans-actifs 0,89×, ~1 037 µs bloquants évités
  (volet 1) · probe chunk **×7,0** = 90,45→12,92 ns/barre, parité d'état exacte 50k
  (volet 2, scratchpad/chk-probe.mjs).

Artefacts de l'union (worktree, non versionnés) : scratchpad/close-{occ,tsc-detmath,
fluxserial,mutate-full,gpuoracle,e2e}.log ; les aiguilles de la méthode 2 sont persistées
en scratchpad/spot/ (rejouable, pas un échantillon perdu).

Note de base : le tronc a avancé de 2 commits PENDANT l'union (`226176c09` → `867c7c0fb`).
PAS de re-rebase après une union verte — l'état poussé est exactement l'état prouvé ; la
tranche suivante rebase (occ-check à CHAQUE rebase, per §6).

## 5. TRANCHES SUIVANTES (nommées)
- T-forming-kernel (NO-GO chiffré, ré-ouvrable au GO owner — design d'entrée §2).
- Durcissement def.label BRUT (OBS r1-PSL, indicator:551 — hors-volet, consigné §3).
- Per-sink live → renderers (series[j].live posé, write-only, prospectif — un consommateur
  de rendu par-série peut s'en saisir).
- Dérive EN/FR guarantees.md (antécédente, consignée T7).
- Registre post-T7 : multi-échelle Y solde éventuel.

## 6. DISCIPLINE (léguée, inchangée)
2-streak A-par-volet Opus (DIRTY⇒purge) · re-cibler JAMAIS drop (occ 2-méthodes — 5 re-cibles
étrangers/propres cette tranche : EU-poison-scratch [tronc R6], T7HI-feedrange-nobail +
cache-nogen [T7-CHK], T7I84 ×2 [T7-PSL]) · jamais gate ∥ mutate · benches jamais simultanés ·
backups .patch par étape · push lane seule force-with-lease refspec explicite · JAMAIS
wyckoff-game-draft sans GO · tronc HOT : occ-check à CHAQUE rebase.
