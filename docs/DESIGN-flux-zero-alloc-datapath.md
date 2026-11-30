# DESIGN — Chemin de données ZÉRO-COPIE / ZÉRO-ALLOCATION (tranche P3)

**Statut : PLANIFIÉ.** Owner-GO 2026-07-13 (« on va les faire une fois la tâche courante scellée
3-streak »). Ce doc est le plan d'exécution ; il ouvre APRÈS le scellage de P2.11.

---

## 0. La vérité mesurée (première passe du bench final, 2026-07-13)

Le calcul wasm **n'est pas** le goulot. C'est le **chemin de données**.

| | mesuré (M4, N=100k) | ce que c'est |
|---|---|---|
| `current()` | **45,4 ns par APPEL** | `new Float64Array(mem.buffer, off, 1)` — **pour lire UN nombre**. Le produit l'appelle **par barre ET par série** (flux-service:530) |
| `advance()` (le calcul) | **7,7 ns/barre** | le vrai travail du module |
| copie d'entrée (`run`) | **3,09 ns/barre** | les **6** colonnes recopiées à CHAQUE run, même pour un script qui ne lit que `close` |
| copie de sortie (`bitRead`) | non isolée | **alloue + copie** CHAQUE colonne de sink par run (11 × 800 Ko = 8,8 Mo/run pour le chart 11 plots à 100k) |

**Le chemin LIVE de flux est dominé 6:1 par une allocation de vue, pas par le calcul.** Sur un chart
à 11 plots, `current()` seul coûterait ~500 ns/barre — plus que tout le reste réuni. Ce n'est plus une
optimisation manquante : **c'est un défaut**.

Conséquence directe sur le bench : l'`advance` wasm perd aujourd'hui ×3,8 contre le stepper natif
(ema : 55,1 vs 2,07 ns/barre) — mais **45 de ses 55 ns sont l'allocation de `current()`**. L'avantage
réel de flux — **une seule passe pour N plots**, là où le natif fait tourner N steppers — est
INVISIBLE tant que le chemin de données alloue.

## 1. La clé architecturale : le buffer ne se détache JAMAIS

- La mémoire du module est **`min = max`** — le loader **rejette** toute mémoire croissante
  (`loader.ts:48` : « Q1 exige min=max »).
- **`memory.grow` n'est émis NULLE PART** (vérifié : 0 occurrence dans l'émetteur).
- Donc `mem.buffer` est **stable pour toute la vie de l'instance** : une `Float64Array` construite
  **une fois à l'attache** reste valide indéfiniment.

**Le flyweight n'est pas un pari : c'est une garantie structurelle du design actuel.** Nous ne
l'avons simplement jamais pris.

## 2. LA LOI DE CETTE TRANCHE (la leçon de P2.11 / Slice U)

> **Chaque item ci-dessous est une optimisation PERF-ONLY : les octets de sortie sont IDENTIQUES
> avant et après. C'est EXACTEMENT la classe que le scellage de P2.11 et de Slice U a prouvée
> INVISIBLE à toutes les gates de valeur** — tsc, test:flux, l'oracle byte 663 et la gate I7
> embarquée restent TOUS VERTS pendant que le gain disparaît. Trois fois de suite, un mutant d'un
> seul jeton a fait perdre −14 %, −39 % ou +12 % d'octets **sans qu'aucun test ne bronche**.

**⇒ AUCUN item de cette tranche ne sera livré sans son OBSERVABLE STRUCTUREL.** C'est non
négociable, et c'est le cœur du design ci-dessous. Le patron est établi : `unrolledScans` (É-U),
`fusedConds`/`fusedReads` (P2.11), épinglés **sur les voies servies** et **post-optimiseur**.

### 2.1 L'observable maître : le PIN ZÉRO-ALLOCATION

Un seul harnais garde P3.12, P3.2 et P3.13 d'un coup. Il compte les **constructions de TypedArray**
pendant une séquence de data-path :

```js
const orig = globalThis.Float64Array;
let allocs = 0;
globalThis.Float64Array = new Proxy(orig, { construct(t, a, n) { allocs++; return Reflect.construct(t, a, n); } });
try {
  mod.reset();
  for (let i = 0; i < 1000; i++) { mod.advance(bar(i)); mod.current(0, 0); }
  mod.run(data, 7);           // jeton Q1 : la copie est sautée
  mod.snapshot();
} finally { globalThis.Float64Array = orig; }
assert.equal(allocs, 0, 'le chemin de données n\'alloue RIEN');
```

C'est un pin **structurel**, **mutation-killable**, et il encode la politique en une ligne : *le
chemin de données ne produit aucun déchet*. Toute régression (un `new Float64Array` réintroduit
dans un accesseur) le tue **immédiatement**, alors qu'aucun test de valeur ne le verrait.

### 2.2 Le pin de PRÉCONDITION

La validité des vues repose sur « le buffer ne se détache jamais ». Cela doit être **épinglé**, pas
supposé : un test qui inspecte les octets émis et assert (a) la section Memory a `min === max`, et
(b) **aucune instruction `memory.grow`** n'apparaît dans le code. Si un jour quelqu'un rend la
mémoire croissante, ce pin rougit **avant** que les vues ne deviennent silencieusement invalides.

---

## 3. Les items — design SOTA, par phase

### PHASE 1 — le repas gratuit (interne, ZÉRO changement de contrat)

#### P3.12 — vues hôtes persistantes ⚑ *le plus gros gain de toute la campagne*

**Mécanisme actuel.** `current()`, `windowBars()`, `setParams()`, `snapshot()`, `bitCopy`, `bitRead`
construisent une vue TypedArray **à chaque appel**.

**Design SOTA.**
1. À l'attache, construire **UNE FOIS** : `const memF64 = new Float64Array(mem.buffer)` et
   `const memU64 = new BigUint64Array(mem.buffer)` (le second pour les opérations bit-exactes :
   canon-NaN, snapshot, copies).
2. Précalculer, à l'attache, un `Int32Array` **plat** des index de base par (sink, colonne) :
   `colBaseIdx[s * stride + c] = colOffsets[s][c] >> 3` (les offsets sont alignés 8 par
   construction du layout — division exacte, jamais de reste).
3. `current(s, c)` devient : `memF64[colBaseIdx[s * stride + c] + n - 1]` — **une indexation, zéro
   allocation, zéro branche**.

**Apport mesuré : 45,4 ns → ~1 ns par appel.** Sur le chemin live (par barre × par série), c'est le
plus gros gain identifié de toute la campagne — **plus que Slice U et P2.11 réunis**.

**Contrat : INCHANGÉ.** `current()` rend un **nombre**, pas une vue. Rien ne fuit vers l'appelant.

**Complexité : S** (quelques dizaines de lignes, un seul fichier : `wasm-run.ts`).
**Risque : quasi nul** (la précondition est structurelle et épinglée — §2.2).
**Observable : le pin zéro-allocation (§2.1)** + le pin de précondition (§2.2).

#### P3.1 — élagage des colonnes sources (`usedSources host pruning`)

**Mécanisme actuel.** `run()` copie **les 6 colonnes**, toujours :
`for (let k = 0; k < 6; k++) bitCopy(...)` — même pour `plot sma(close, 20)`, qui n'en lit qu'une.

**Design SOTA.**
1. L'émetteur **calcule DÉJÀ** `usedCols` (É1 : les colonnes source que le module lit réellement,
   après DCE). Il suffit de la **publier** dans `CompiledMeta` — en **masque de bits** (6 bits, un
   entier) plutôt qu'en tableau : zéro allocation, comparaison O(1).
2. `run()` n'itère que sur les colonnes du masque.
3. **MERGÉ** : le masque est l'**union** des colonnes utilisées par les scripts (mergeDags unifie
   déjà les sources — le masque tombe naturellement).

**Apport mesuré : 3,09 → ~0,5 ns/barre** pour un script mono-colonne ; **0** pour un script
full-OHLCV (il les utilise toutes — l'optimisation ne peut pas *nuire*).

**Contrat : INCHANGÉ.** Les colonnes non copiées ne sont **jamais lues** par le module (c'est la
définition même du DCE) ; leur région mémoire reste à zéro, sans effet observable.

**Complexité : S.** **Scope :** meta de l'émetteur + `run()`/`warmupRange()`.
**Risque : faible.** Le seul piège : ne pas oublier `warmupRange` (qui copie aussi).

**Observable :** un compteur `colsCopied` sur le handle (incrémenté par run) **+ un pin par
programme** (`plot sma(close,20)` → 1 ; `plot hl2` → 2 ; un composite OHLCV → 6). Sans ce compteur,
un refactor qui recopierait les 6 colonnes serait **strictement invisible** (mêmes valeurs).
**+ un test de POISON** : remplir `volume` de déchets pour un script close-only et vérifier que la
sortie ne bouge pas — il prouve que le module ne lit vraiment pas ce qu'on ne lui copie plus.

#### P3.13 — snapshot sans allocation

**Mécanisme actuel.** `snapshot(): Float64Array` alloue `new Float64Array(2 + cells)` à chaque appel
(un par checkpoint, soit toutes les K barres).

**Design SOTA.** Ajouter `snapshotInto(out: Float64Array): void` (remplit un tampon fourni) et faire
que le **store de checkpoints passe SON PROPRE tampon** — il en possède déjà un (il alloue par
`store.alloc(key, stateWidth)`). `snapshot()` reste en wrapper de compatibilité.

**Apport :** 8–64 Ko d'allocation par checkpoint → **0**. Pression GC supprimée sur le scrubbing.
**Complexité : S.** **Risque : faible** (le tampon est déjà possédé par l'appelant).
**Observable :** le pin zéro-allocation (§2.1) couvre `snapshot` dans sa séquence.

---

### PHASE 2 — changement de CONTRAT (audit d'aliasing obligatoire)

#### P3.2 — sinks en vues zéro-copie

**Mécanisme actuel.** `bitRead` **alloue** une `Float64Array(n)` **et copie** — pour CHAQUE colonne
de sink, à CHAQUE run. Pour le chart 11 plots à 100k barres : **8,8 Mo alloués et copiés par run**.

**Design SOTA.** Rendre `memF64.subarray(off >> 3, (off >> 3) + n)` — **une vue flyweight** dans la
mémoire du module. Zéro allocation, zéro copie.

**⚠ CHANGEMENT DE CONTRAT.** La vue est *« valide jusqu'au prochain `run`/`advance`/`reset`/
`restore` ; copiez pour retenir »*. Aujourd'hui, `run()` rend des tableaux **frais** : un
consommateur PEUT les retenir. Avec des vues, **une vue retenue changerait silencieusement sous le
run suivant** — c'est le seul vrai danger de la famille.

**Audit OBLIGATOIRE des consommateurs** (le catalogue le nomme : indicateurs, display, sink-f32) :
- la **gate** (compare interp vs wasm) : lit immédiatement, ne retient pas → OK ;
- le **service** (`flux-service`) : convertit vers les séries d'affichage — vérifier qu'il **copie**
  et ne retient pas la vue ;
- les **tests/bench** : lisent immédiatement.

**Design de sécurité (SOTA, à trancher au moment de l'implémentation) :** exposer une **génération**
(`mod.gen`, incrémentée à chaque run/advance/reset) et, en build dev, faire porter aux vues un
`Symbol` de génération ; un accès post-invalidation lève **en dev**, jamais en prod. On obtient la
performance du flyweight avec un filet qui attrape la faute d'aliasing **au moment où elle est
écrite**, pas six mois plus tard.

**Apport :** 8,8 Mo/run → **0** (chart 11 plots). Pression GC massive supprimée.
**Complexité : M.** **Scope :** `wasm-run` + **tous** les consommateurs.
**Risque : MOYEN** (aliasing silencieux). C'est pour cela qu'il vient APRÈS la phase 1.
**Observable :** le pin zéro-allocation (§2.1) + un pin d'**identité** :
`assert.ok(r.sinks[0].columns[0].buffer === mod.memoryBuffer)` — il prouve qu'on rend bien une VUE
et pas une copie. Sans lui, un retour à la copie serait invisible (mêmes valeurs).

---

### PHASE 3 — architectural (inverse la propriété des buffers)

#### P3.3 — écriture directe des colonnes à l'ingestion — ⛔ REJETÉ AU BENCH (2026-07-14, cf. DÉJÀ TRANCHÉS)
> Plafond mesuré 0,10 ns/barre (copie 1 colonne, run à données changées SEULEMENT — Q1 skip + advance) pour un risque de cycle-de-vie élevé. Section conservée pour l'archive.

**Design SOTA.** Les colonnes du bundle **deviennent** des vues (`subarray`) sur la région colonnes
du module mergé. L'ingestion décode les barres **directement dans la mémoire wasm** ⇒ **plus aucune
copie d'entrée**, jamais.

**Le piège, nommé.** Un **recompile** (nouveau bucket de capacité, changement de params) crée une
**NOUVELLE `Memory`** ⇒ toutes les vues doivent être **re-liées** et l'historique **migré** dans la
nouvelle mémoire. C'est le *view lifecycle* que le catalogue signale. Coût ponctuel, rare, mais la
gestion doit être **explicite et testée** (un oubli = des colonnes servies depuis une mémoire morte).

**Marginalité, honnêtement.** **Après P3.1**, seules les colonnes **utilisées** sont copiées. Le gain
résiduel de P3.3 est donc **faible pour les scripts typiques** (1–2 colonnes). Le catalogue le dit
déjà : *« only after P1.5 + a profile showing residual copy weight »*.

**⇒ RECOMMANDATION : faire P3.1, MESURER, et n'ouvrir P3.3 que si le poids résiduel de la copie le
justifie.** Ne pas payer un risque de cycle de vie pour un gain qu'on n'a pas mesuré.
**Complexité : M–L. Risque : élevé (cycle de vie).**

---

### PHASE 4 — chiffrés par la mesure, conditionnels

#### P3.6 — warm-run post-IDB — ⛔ REJETÉ AU BENCH (2026-07-14, cf. DÉJÀ TRANCHÉS)
> La mesure process-frais infirme le gain : le pic est OSR-couvert à l'échelle produit (×1,35 à
> 100 k barres) et le pré-chauffe coûte ~40–120× ce qu'il économise. Section conservée pour l'archive.

**Chiffré par ma télémétrie de cold-tiering** (`scripts/flux-tiering-probe.mjs`) : un module
ré-instancié depuis le cache exécute son **premier run en Liftoff** (×2,2–2,4 ; le run #1 d'un module
frais tombe PILE dans la bande Liftoff mesurée), et **UN SEUL run l'absorbe** (le tier est stable dès
le run #2). **Design SOTA :** après `new WebAssembly.Module(bytes)` depuis IDB, faire tourner ~5–10k
barres synthétiques sur une instance **jetable** (mémoire séparée ⇒ zéro état partagé) — de
préférence **dans le worker**, avant de servir. Le code TurboFan appartient au **NativeModule**, donc
il est partagé avec l'instance réelle. **Complexité : S. Risque : faible.** Supprime un à-coup
visible au premier affichage.
**Observable :** la sonde de tiering elle-même (committée) — le pic doit disparaître.

#### P3.19 — spécialisation `delay` n ≤ 2 — ⛔ REJETÉ AU BENCH (2026-07-14, cf. DÉJÀ TRANCHÉS)
> Coût actuel mesuré d'un delay-1 = 0,156 ns/barre ; P3.19 n'en enlève qu'une fraction (la part adresse) pour un bump SNAP_LAYOUT_VER standalone. Confirme « ne PAS bumper pour lui seul ». Section conservée pour l'archive.

Un délai d'1 barre est aujourd'hui un ring de 2 cellules ; **une seule** suffit (lire-puis-écrire —
exactement la sémantique du ring : `slotR(i)` est le slot écrit en `i−1`). **Mais** cela change la
**largeur d'état** ⇒ **bump de `SNAP_LAYOUT_VER`** ⇒ tous les snapshots en cache invalidés (miss
ponctuel, sans danger — le blob périmé est REJETÉ NET par `restore()`, jamais restauré de travers).
**Apport :** 0,1–0,3 ns/barre par délai-1 ; 0,5–2 ns sur les programmes riches en délais (ichimoku,
choppiness). **Complexité : S en code, M à cause du bump.**
**⇒ RECOMMANDATION : ne PAS bumper la version pour lui seul — l'embarquer si un autre item du lot
touche déjà le layout.**

#### P3.20 — canonicalisation NaN de l'état EN wasm
Exporter un `canonState` (~30 instructions : scan i64, NaN-bits → CANON_BITS **en place**) appelé
avant la copie hôte ⇒ le snapshot hôte devient un **pur memcpy**. ×3–6 sur gros états.
**Mais** les états sont **bornés** depuis reset-vif ⇒ **faible valeur aujourd'hui**. À garder au
chaud si les états grossissent. **Complexité : S.**

---

### PHASE 5 — décision, robustesse, hygiène (ce ne sont PAS des leviers de débit)

- **P3.17 — taux de hit du CSE.** Compter, sur de **vrais** modules mergés, les nœuds dédupliqués
  entre scripts et les cu/barre économisés. **Ce n'est pas une optimisation : c'est un ARBITRAGE
  D'ARCHITECTURE.** Si le taux est faible, les modules **par script** redeviennent attractifs
  (recompiles d'édition ÷16, pression sur les locals disparue, invalidation simplifiée). Si le taux
  est élevé, le monolithe mergé est confirmé et la canonicalisation commutative (P4) devient
  intéressante. **Complexité : S** (mergeDags connaît déjà le remap : `Σ nœuds_avant − nœuds_après`).
- **P3.15 — hygiène du tas du worker binaryen.** Le tas Emscripten est **monotone** (il ne rend
  JAMAIS la mémoire) : audit des `dispose`, watermark HEAP8, recyclage du worker au-delà de ~256 Mo
  ou N jobs. Le recyclage est **prouvé sûr** (le déterminisme de recompilation EST le test
  cross-process). **Empêche l'OOM mobile** sur recompiles massifs. **Complexité : S. Valeur :
  robustesse.**
- **P3.16 — ordonnancement idle** (`scheduler.postTask({priority:'background'})`) : supprime le jank
  pendant les recompiles. Se mesure en **p95 de frame-time**, pas en débit. **S.**
- **P3.14 — une instance libm par thread** : partager l'instance det-math entre modules co-actifs.
  Des dizaines de Ko × (modules − 1). **Valeur : mémoire.** **S.**
- **P3.7 — flags moteur serveur/CI** (`--no-liftoff`) : premier lot à pleine vitesse + recalibrations
  sans variance. **XS.** (Ma télémétrie de tiering **chiffre exactement** ce que ces flags donnent.)
- **P3.11 — padding anti-aliasing de stride** : bumper le stride quand `cap·8 ≡ 0 mod 4096`. **Pure
  assurance** contre une falaise de conflict-miss ; ≈0 sur les benchs actuels. **S.**

---

### DÉJÀ TRANCHÉS (ne pas rouvrir sans raison neuve)

- **P3.8** (boucle de reset déroulée ×4) — **caduc** depuis reset-vif (l'état est borné).
- **P3.9** (échelle de variantes pré-compilées) — **REJETÉ** (decision record).
- **P3.10** (`memory.fill`) — **hors enveloppe MVP** (owner-gated features).
- **P3.18** (run partiel par composante connexe) — ⛔ **REJETÉ (ruling owner 2026-07-17)** : le
  changement de CONTRAT sur la surface des sinks (les composantes sautées serviraient des colonnes
  contractuellement PÉRIMÉES — l'invariant « après run, tout est frais » casserait pour le display)
  n'est pas souhaité ; le levier est ABANDONNÉ, ne pas rouvrir sans raison neuve. **L'étape 0 RESTE
  en place** (télémétrie de visibilité, retrofits vague-2 — inoffensive, informative). Historique du
  dossier : potentiel estimé ÷2-4 du run/advance mergé si les layouts cachaient 50-75 % des scripts,
  le second plus gros levier batch. C'était le DERNIER levier débit encore ouvert ⇒ **le programme
  optim-débit est intégralement CLOS**.
- **P3.6** (warm-run post-IDB) — **REJETÉ AU BENCH 2026-07-14** (owner : « prove it's useful »). Le
  pic ×2,2–2,4 du catalogue était un artefact de **process froid, échantillon unique** ; en mesure
  process-frais-par-échantillon (`scratchpad/bench-p36-decisive.mjs`), le pic s'**effondre avec N**
  car `run()` boucle N barres en UN appel ⇒ **l'OSR ré-optimise le run #1 en vol** : ×4,52 à 500
  barres → **×1,35 à 100 k** (échelle produit). À N produit le pré-chauffe n'enlève que **0–7 %**
  (dans le bruit) et **COÛTE ~40–120× ce qu'il économise** (K passes jetables de N barres ≈ ms, pour
  ~17 µs sur le run réel, une seule fois). La sonde de tiering reste utile comme **justification du
  protocole du bench** (warmup ≥ 3) et **chiffre P3.7** (flags `--no-liftoff` CI) — mais ce n'est PAS
  un levier produit.
- **REORDER des kernels de fenêtre** (wma/cci/stderr : parcours slot-physique ascendant contigu +
  2-accumulateurs, au lieu du backward-wrap) — **REJETÉ (mesuré) 2026-07-14** (owner : « prove each
  gain », détail `DESIGN-flux-simd-kernels.md`). Insight unificateur : le reorder est une optimisation
  **grande-fenêtre UNIQUEMENT** — il casse la chaîne de dépendance d'adresse du backward-wrap (gain réel
  sur longue fenêtre) mais **perd sur petite fenêtre** : (a) sur le chemin UNROLL (p const, périodes
  courtes) le code backward déroulé est déjà optimal et le 2-acc n'ajoute que du surcoût ; (b) pour
  wma/stderr le poids/position, **constante compile-time** en ordre backward déroulé, devient **runtime**
  en ordre slot (≈5 ops ALU/élément non-foldables) et **domine** à petit p. A/B compilateur RÉEL
  (`scratchpad/bench-cci-real.mjs`, stable ×3) : **cci** P14 ×0.57 (perd), P20 ×1.20, P50 ×1.67, P100
  ×2.1 (croisement ~p15-20) ; **wma** unroll ×0.43–0.49 à p=9/14/20 (perd), gagne seulement ≥50 ;
  **stderr** perd sur TOUTE sa plage courante (×0.78–0.98, jamais de vrai gain ≤50). Usage VÉRIFIÉ
  (sources web) : CCI défaut 14/20, StdErr défaut 21, WMA 20 — **exactement la zone qui régresse** ; les
  gains ×2 ne vivent qu'en grande fenêtre, **rare pour CCI/StdErr**. Le byte-lockstep 4-évaluateurs
  interdit un gate par-p sans **doubler chaque kernel ×4 évaluateurs + seuil épinglé + mutants doublés**
  ⇒ trop de surface pour un gain minoritaire (contre « ne pas complexifier »). Spikes de preuve :
  `scratchpad/spike-{cci,wma,stderr}-unroll.mjs`, `spike-simd-ring.mjs`. Patch cci implémenté conservé
  `scratchpad/cci-reorder.patch` (si un usage grande-période cci/wma dédié émerge, gate CE kernel seul).
- **P3.3** (écriture directe des colonnes à l'ingestion) — **REJETÉ AU BENCH 2026-07-14** (owner
  « spike+benche »). Après P3.1 (FAIT), le levier ne supprime que le bitCopy des colonnes UTILISÉES.
  Mesure (`scratchpad/spike-copy-cost.mjs`, ancre 0,090 EN BANDE, coût ISOLÉ via le skip Q1
  rev-unique vs rev-identique) : **0,10 ns/barre** pour un script mono-colonne — ET seulement sur un
  run à **données changées** (les re-render même-données sont Q1-skippés `wasm-run.ts:462`, le
  streaming passe par `advance` sans bitCopy). Plafond dérisoire (~5 % d'un run sma de 2,08 ns) pour un
  **risque de cycle-de-vie ÉLEVÉ** (re-liaison des vues + migration d'historique à CHAQUE recompile).
  NO-GO net.
- **PACK column-pruning** — **REJETÉ AU BENCH 2026-07-14** (owner « spike+benche »). Le chemin PACK
  retombe au fallback-63 (copie 6 colonnes ; `writer.ts:201` strippe `usedCols`, le loader n'a pas le
  masque). Mesure (bitCopy direct, même spike) : **0,62 ns/barre** pour un pack mono-colonne (5 colonnes
  inutiles à 0,125 ns/col), **0** pour un pack full-OHLCV, et seulement sur un run à données changées.
  Gain étroit + basse fréquence pour le coût : extension du schéma FERMÉ `META_KEYS` + bump goldens
  packHash + **revue loader forge-sensible** (un `usedCols=0` forgé = lecture stale = la vuln A-LOW-2,
  « même travail »). Le strip `writer.ts:201` reste le design FINAL. NO-GO (rouvrir SEULEMENT si un
  profil de charge pack bas-colonne HAUTE-FRÉQUENCE l'exige).
- **P3.19** (spécialisation `delay` n≤2 : ring 2-cell → 1-cell fixe) — **REJETÉ AU BENCH 2026-07-14**
  (owner « spike+benche »). Mesure (`scratchpad/spike-delay-cost.mjs`, ancre 0,077 EN BANDE, pente sur
  0/5/10 delays-1 DISTINCTS non-CSE) : coût ACTUEL d'un delay-1 = **0,156 ns/barre** ; P3.19 n'enlève
  QUE la part calcul-d'adresse (`rem_u`/`shl`/`add` ×2, `wasm.ts:2428-2429`), garde load/store/select ⇒
  gain RÉEL = une **fraction** de 0,156 (~0,05-0,10 ns/barre/delay) ; ≲0,78 ns/barre même sur un
  programme riche en délais (~5). Coût : **bump `SNAP_LAYOUT_VER` STANDALONE** (invalide tous les
  snapshots cache) — aucun autre item en vol ne touche le layout. Confirme la reco pré-existante « ne
  PAS bumper pour lui seul » ⇒ NO-GO standalone ; à EMBARQUER si un futur lot touche déjà le layout.

---

## 4. Séquencement recommandé

1. **Tranche « chemin de données sans allocation, phase 1 » = P3.12 + P3.1 + P3.13.**
   Tout est **interne**, **sans changement de contrat**, et le harnais de garde (§2.1 + §2.2) est
   écrit **une fois** pour les trois. **Attendu : le chemin live passe de ~55 à ~10 ns/barre — un
   facteur 6 sur le chemin le plus chaud du produit.**
2. **Re-mesurer** (bench final, machine calme). C'est cette mesure qui décide de la suite.
3. **P3.2** (vues de sinks) avec son audit d'aliasing et son filet de génération en dev.
4. **P3.6** (warm-run) — indépendant, peut se faire en parallèle.
5. **P3.17** (taux de CSE) — informe l'architecture mergée avant d'y investir davantage.
6. **P3.3** *seulement si* le profil montre un poids de copie résiduel après P3.1.
7. **P3.18** — ⛔ **REJETÉ (ruling owner 2026-07-17**, cf. DÉJÀ TRANCHÉS) — plus AUCUN levier débit ouvert.
8. **PACK column-pruning** — ⛔ **REJETÉ AU BENCH 2026-07-14** (0,62 ns/barre pack mono-col, 0 si OHLCV, run à données changées seulement ; cf. DÉJÀ TRANCHÉS). Le strip `writer.ts:201` reste FINAL. — publier `usedCols` dans le pack pour que le chemin PACK élague AUSSI
   (aujourd'hui il retombe au **fallback-63** = copie des 6 ; seul LIVE/service, le §0 hot path,
   élague). **DÉCISION AU BENCH #13** (décidé par owner 2026-07-14) : ne l'ouvrir que si la mesure
   du poids de copie du chemin PACK le justifie. Coût : extension du schéma FERMÉ `META_KEYS` du
   loader + bump des goldens packHash + **revue loader forge-sensible** — car un `usedCols=0`
   **forgé** sur un module lisant `close` reproduit la lecture stale silencieuse de **A-LOW-2** :
   pruning-pack et durcissement A-LOW-2 sont le **MÊME travail** (le loader doit re-vérifier le
   masque, p.ex. via I7, ou le borner). Sinon le strip `writer.ts:201` reste le design FINAL.
   [Le strip lui-même est NÉCESSAIRE et FAIT — `verify.ts:85` jcs + `META_KEYS` fermé rejettent
   un `usedCols` embarqué ; c'est le PRUNING qui est différé, pas le strip.]

## 5. Ce que cette tranche change pour le BENCH

Le bench final (#13) devra être **re-couru après la phase 1** : ses chiffres actuels mesurent un
chemin de données qui alloue. En particulier, la table STREAMING (`advance` wasm vs stepper natif TS)
sera **renversée** : aujourd'hui le natif gagne ×3,8 sur `ema(20)`, mais **45 des 55 ns du wasm sont
l'allocation de `current()`**. Une fois la phase 1 faite, l'avantage structurel de flux — **une seule
passe pour N plots**, là où le natif fait tourner N steppers indépendants — redeviendra **visible et
mesurable**. C'est précisément ce que le bench existe pour dire.
