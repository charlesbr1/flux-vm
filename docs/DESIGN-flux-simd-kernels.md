# DESIGN — reorder des kernels de fenêtre (wma / cci / stderr) — ⛔ REJETÉ (mesuré 2026-07-14)

> ## ⛔ VERDICT : REJETÉ (mesuré, A/B compilateur réel) — NE PAS RÉ-IMPLÉMENTER sans raison neuve
> Le reorder (slot-physique ascendant contigu + 2-acc, au lieu du backward-wrap) est une optimisation
> **grande-fenêtre UNIQUEMENT**. Il casse la chaîne de dépendance d'adresse du backward-wrap (vrai gain
> sur longue fenêtre) mais **régresse les petites fenêtres**, qui sont l'usage DOMINANT de ces 3 indicateurs.
>
> **Deux causes du retournement à petit p :**
> 1. Chemin **UNROLL** (p const, périodes courtes) : le backward déroulé est déjà optimal ; le 2-acc contigu
>    n'ajoute que du surcoût (setup + recombinaison even/odd + tail).
> 2. Pour **wma/stderr** : le poids/position est une **constante compile-time** en backward déroulé (fondue
>    dans la multiplication) ; en ordre slot il devient **runtime** (`(slot−wpos) mod p`, wpos runtime →
>    ≈5 ops ALU/élément non-foldables) et **domine** à petit p.
>
> **A/B compilateur RÉEL** (`scratchpad/bench-cci-real.mjs`, stable ×3 passes) :
> | kernel | petite période | grande période |
> |---|---|---|
> | **cci** | P14 **×0.57** (perd), croisement ~p15-20 | P20 ×1.20, P50 ×1.67, P100 ×2.1 |
> | **wma** | p=9/14/20 **×0.43–0.49** (perd) | gagne seulement ≥50 (×1.1–1.7) |
> | **stderr** | perd sur TOUTE sa plage (×0.78–0.98) | jamais de vrai gain ≤50 |
>
> **Usage VÉRIFIÉ (sources web 2026-07-14)** : CCI défaut **14/20** (court 5-10), StdErr défaut **21**,
> WMA **20** — **exactement la zone qui régresse**. Les gains ×2 ne vivent qu'en grande fenêtre, RARE pour
> CCI/StdErr. Le **byte-lockstep 4-évaluateurs** interdit un gate par-p sans doubler chaque kernel ×4
> évaluateurs + seuil épinglé + mutants doublés ⇒ trop de surface pour un gain minoritaire (mandat « ne pas
> complexifier »). Preuves : `scratchpad/spike-{cci,wma,stderr}-unroll.mjs`, `spike-simd-ring.mjs`.
> Ledger : `DESIGN-flux-zero-alloc-datapath.md` §DÉJÀ TRANCHÉS. Patch cci conservé `scratchpad/cci-reorder.patch`
> (si un usage grande-période cci/wma dédié émerge un jour → gater CE seul kernel).
>
> ---
>
> ## (HISTORIQUE) ⭐ DESIGN qui était retenu AVANT la mesure finale sur petites périodes
> La mesure a REQUALIFIÉ la tranche : **le SIMD n'apporte que ~×1,17** au-dessus d'un simple reorder
> scalaire. Owner ⇒ **reorder scalaire seul, PAS de SIMD** (pur f64 ⇒ déterminisme cross-engine trivial,
> aucun v128, aucune surface de vérif SIMD). *(Ce design a ensuite été REJETÉ — cf. verdict ci-dessus.)*
>
> **Algorithme retenu = accès SLOT-PHYSIQUE ascendant (0..p−1) + 2 accumulateurs (even/odd), pur scalaire.**
> - Décomposition (`scratchpad/spike-simd-ring.mjs`, ring réel, ns/barre) : garder l'ordre backward + 2-acc
>   ne gagne QUE ×1,05 (p=100/200) ; l'accès **contigu** gagne **×2,98/×2,77**. Cause : le walk backward
>   calcule chaque adresse depuis la précédente (`pos=pos−1` wrap) = **chaîne de dépendance d'ADRESSE**
>   qui sérialise les loads ; l'accès contigu a des adresses indépendantes. ⇒ l'ordre physical-slot est
>   OBLIGATOIRE pour le gain (le 2-acc seul ne suffit pas).
> - **Précision : GAGNÉE, pas perdue** (`scratchpad/precision-2acc.mjs`) : erreur moyenne vs Kahan
>   ~DIVISÉE PAR 2 (chaque accumulateur somme n/2 termes ⇒ moins de perte de bits bas — comportement
>   pairwise). ~16-20 % des fenêtres à ~1 ULP plus loin individuellement, moyenne 2× plus proche du vrai.
> - **4 évaluateurs en lockstep** (cf. §4) : `interp.ts` kWma/kCci/kStderr, `interp-live.ts` WindowScan/
>   StderrStep, wasm inline scans, wasm twins runtime `k_wma/k_cci/k_stderr`. interp MIROIR STRUCTUREL
>   de wasm (ring + itération slot) ⇒ byte-identité robuste. Cross-check wasm-vs-interp (gate I7) tenu
>   VERT à chaque kernel ; rebaseline oracle une fois en fin (pas de bump SNAP_LAYOUT_VER — state = ring brut).
> - Le reste de ce doc (variante SIMD f64x2) est CONSERVÉ pour l'archive mais NON retenu.
>
> ---

# (ARCHIVE) DESIGN — SIMD des kernels de fenêtre (wma / cci / stderr)

> Tranche #16 P3-SIMD. Owner GO 2026-07-14 : **rebaseline oracle autorisé** (shift mesuré ~14 ULP
> ≈ 1,6e-15 rel ≈ sub-nanodollar ; kernels bien conditionnés). **Déterminisme cross-engine PRÉSERVÉ**
> (f64x2 +−×÷√ correctement arrondis, séquence d'instructions FIXE ⇒ mêmes octets sur tout moteur
> conforme, modulo la canonicalisation NaN déjà en place). Ce qui change : byte-identité au *baseline
> scalaire pré-SIMD* — versionné, une fois.

## 0. Preuve (mesurée AVANT d'écrire le kernel — mandat owner « prove it's useful »)
- Cible = les 3 kernels O(W)-rescan (`inlineScanWma/Cci/Stderr`, wasm.ts) = « kernels lourds » du probe (54 ns/barre).
- Déterminisme (`scratchpad/spike-simd-determinism.mjs` + `-ulp-per-kernel`) : f64x2 réassocie ⇒ 46–86 % des sorties bougent 1–14 ULP ; **bien conditionnés** (wma = somme pondérée positive ; cci = mean+MAD ; stderr = **résidus directs** `Σrésidu²`, PAS `Σx²−mean²` — cf. dag.ts:448) ⇒ shift réel sub-nanodollar.
- Gain (`scratchpad/spike-simd-ring.mjs`, ring RÉEL, binaryen O3, V8, N=20k, ns/barre) sur le **chemin LOOP** :

  | W | somme (cci/sy) | pondéré (wma/sxy) |
  |---|---|---|
  | 50 | ×3,08 | ×2,12 |
  | 200 | ×3,45 | ×2,15 |

  Le SIMD contigu **vectorise ET supprime le wrap-select/élément** que le scalaire backward-wrap paie ⇒ non-pondéré > ×3.

## 1. Surface (RAFFINEMENT à divulguer)
`UNROLL_MAX = {wma:64, cci:64, stderr:50}` + budgets (16 KB/site, 64 KB/module ; `UNROLL_BYTES_EL`).
**Le SIMD remplace UNIQUEMENT la branche LOOP** (p > UNROLL_MAX, OU budget-forcée en charts chargés).
La branche UNROLL (périodes courtes) **RESTE scalaire** — déjà rapide (constantes inline) et le SIMD y est
incertain (spike : bruit à petit W). ⇒ bénéfice = **grandes fenêtres** (wma>64 / cci>64 / stderr>50)
**+ charts chargés** (budget épuisé ⇒ loop même à petit p). PAS les périodes courtes unrolled communes
(inchangées, déjà optimales). Extension possible (SIMD-unrolled cci-somme) = follow-up si demandé.

## 2. Layout & insight canonique
- Ring = p slots **physiquement contigus** (`ringAt = base + (k mod p)·8`). Le « wrap » n'est QUE dans
  l'ordre d'accès (wma/cci backward depuis kIx%p ; stderr forward depuis (kIx−p+1)%p).
- **Ordre canonique REBASELINÉ = slot physique ascendant 0..p−1** (contigu ⇒ `v128.load` ; supprime le
  wrap-select), 2-lane interleaved. Choisi car : (a) le plus rapide, (b) identique pour tous les évaluateurs.

## 3. Deux primitives (PARTAGÉES ⇒ complexité maîtrisée — mandat « don't complicate »)
### P-A — réduction SIMD **non-pondérée** contiguë  (cci pass1 somme, cci pass2 MAD, stderr sy)
```
vacc = f64x2(0,0)
for s = 0; s+2 ≤ p; s += 2:  vacc = f64x2.add(vacc, v128.load(&ring[s]))
acc = extract0(vacc) + extract1(vacc)        // combine FIXE lane0+lane1
if p impair: acc += ring[p−1]                 // tail scalaire
```
Foncteur par-élément : identité (somme/sy) ou `|v − mean|` (MAD, mean déjà calculé au pass1).
### P-B — réduction SIMD **pondérée par position** contiguë  (wma poids=p−age ; stderr sxy=j·v ; sse=résidu²)
Le poids/position est **piecewise-linéaire en s, une seule rupture au write-pointer wpos=kIx%p** :
`poids(s) = (s − wpos) + p·[s ≤ wpos]`  (wma) ; symétrique pour j (stderr, forward).
Deux réalisations — **décision par mesure à l'implémentation** :
- **2-segments** `[0..wpos]` / `[wpos+1..p−1]`, chacun rampe propre `w += f64x2(2,2)` — plus RAPIDE (plafond mesuré ×2,15), contrôle de flot data-dépendant.
- **boucle unique masquée** `w(s)` inline — plus SIMPLE à répliquer bit-id, un peu plus lente.
(défaut recommandé : 2-segments si le delta bit-id-replicabilité reste gérable ; sinon masquée.)

## 4. Bit-identité TRI-ÉVALUATEUR (le point critique)
wasm-SIMD, `interp.ts`, `interp-live.ts` doivent produire la **MÊME séquence IEEE-754** :
ordre slot-ascendant, 2-lane (l0 = slots pairs, l1 = impairs), combine `l0+l1`, puis tail ;
pour P-B : mêmes 2 segments / mêmes rampes / même ordre de combine.
- interp/live **SIMULENT le regroupement 2-lane en JS scalaire** (mêmes doubles ⇒ mêmes octets).
- Le cross-check **wasm-vs-interp** (gate) est tenu VERT à CHAQUE kernel (pas seulement à la fin).

## 5. NaN-hole & warmup (sémantique inchangée)
- warmup `kIx < p−1` ⇒ NaN canonique (inchangé).
- NaN-hole : le scalaire `ret NaN` au 1er non-fini. SIMD : détecter **tout** lane non-fini d'un pair
  (`f64x2` compare + réduction OR) ⇒ `ret NaN`. **Résultat = NaN canonique dans les deux cas** ⇒
  bit-id (le résultat ne dépend PAS de quel élément déclenche ; l'accumulé partiel est jeté).

## 6. Rebaseline (UNE fois, en fin de tranche)
- Régénérer le dump oracle pristine (`/tmp/deque-oracle/pristine`) — les valeurs des programmes
  wma/cci/stderr **grande-fenêtre / budget-forcés** changent (1–14 ULP).
- **PAS de bump `SNAP_LAYOUT_VER`** : l'état des 3 kernels = ring de valeurs BRUTES (formule-indépendant)
  ⇒ un snapshot restauré recalcule proprement la nouvelle valeur, aucune discontinuité.
- Mettre à jour golden-value tests + ajouter mutants non-vacuité (WRUN cluster : une régression
  SIMD→scalaire sur le chemin loop DOIT être tuée par un test).

## 7. Plan d'exécution
1. **Mapper** `interp.ts` + `interp-live.ts` wma/cci/stderr (ordre de réduction exact) + le gate cross-check + emplacements golden/pristine.  ← sous-agent
2. **Implémenter** P-A/P-B dans la branche LOOP des 3 `inlineScan*` (wasm.ts), + interp/live en miroir. Un kernel à la fois, cross-check VERT à chaque.
3. **Décider** 2-segments vs masquée par micro-mesure sur le vrai émetteur.
4. **Rebaseline** oracle une fois ; gates complets (tsc / test:flux / oracle / mutate ALONE / check) ; A+B 2-CLEAN sur clones /tmp ; push rebase-aware ; §2.12 ; memory.
