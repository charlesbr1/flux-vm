# HANDOFF — T7 (typage plein + registre T6R) : CLÔTURE — as-built 2026-07-24

Lane `t7-lane`, worktree `~/m0trading-t7`. **T7 EST CLOSE** : le registre §6sexies de
[HANDOFF-flux-p3-canvas-t6-runtime.md](HANDOFF-flux-p3-canvas-t6-runtime.md) est statué
**14/14**, plus T7.k (durcissement) et T7.h/i #2 (live-asof). Tranches : T7.a-e (ratifications,
frontières, anti-staleness, budgets, mix/fade 4-kernels), T7.f (conteneurs #7+#11), T7.j
(7 vives + #7-diag + #8.1), item #8 live() 4 sous-volets, T7.g (bench NO-GO ×2), T7.k, T7.h/i #2.
Chaque volet scellé en 2-streak adversarial Opus (A-par-volet) + union-gates aux clôtures.

## 1. LE REGISTRE §6sexies — STATUT FINAL (zéro item silencieux)

| # | Item | Statut |
|---|---|---|
| 1 | rot-labels-numériques-cluster | ✅ T7.c #1 (rotation autour de l'ANCRE, run+cluster, parité pixel) |
| 2 | F3-fx-conteneur | ✅ T7.c #2 (f32z résolveurs) + **T7.k** (clôture fenêtre COMPLÈTE, cf. §3) |
| 3 | scale-path-PER-ANCRE | ✅ T7.c #3 (sbAt, slot i_scale mesh, ×sb contour SYNC) |
| 4 | rot-per-ancre au SEG | ✅ T7.c #4 (i_anchor aux pushes seg — la borne synchronie levée) |
| 5 | fold-to-col per-barre | 🚫 **NO-GO owner 2026-07-24, chiffré** : sweep N∈{600..4096} = surcoût 7,3→16,2 ns/inst (cache-spill, plateau ~16), base ~40 % sous l'historique 23-28 ; tranche attaquable 66 µs/pack au plafond 4096 (0,4 % frame, repack-only). Ré-ouvrable sur profil réel. Évidence : scratchpad/t7gk-owner-package.md |
| 6 | overshoot pré-easé non-clampé | ✅ T7.d #6 (`ease: pre` = clock non-clampé miroir shader, CPU pré-ease springCurve/anticipation) |
| 7 | anim de prop de CONTENEUR | ✅ T7.f #7 (opacity fan-out ch0 + rotate/scale affine-VS ch12/13) |
| 8 | colorMix/paint-pairs | ✅ T7.e #8 (mixFill/mixStroke ch8/9, oklab, 4 kernels + T7EK seg/mesh/tex) |
| 9 | per-jambe opacité | ✅ T7.e #9 (alphaFillLeg/alphaStrokeLeg ch10/11 + terme de base T7.d d4) |
| 10 | K per-instance `amp: feed` | ✅ T7.d #10 (i_amp per-instance, tous kernels) |
| 11 | effet→CONTENEUR ciblé | ✅ T7.f #11 (descente keyOps→feuilles, CPU-only) |
| 12 | invalidation atlas→overlay | 🚫 **NO-GO owner** : fenêtre = >5k glyphes distincts vivants (usage réel = set numérique chaud), dp5 a adopté le même pager trunk-wide, compteurs additifs suffisent |
| 13 | ancre-pixel composite | ✅ T7.j #7 (RULING owner « laisser tel quel + erreur claire » — message coord-scopé infer ; SUPERSÈDE le DoD [Coord] du registre) |
| 14 | live() + pare-feu RÉEL | ✅ **item #8 COMPLET** (§2) + la bordure foreign-HTF-live refermée par live-asof (§4) ; DoD « page docs corrigée » soldé par VÉRIFICATION (book/04+cookbook corrigés upstream, time-and-state:619 ≡ clkaggfm, guarantees:174 = le badge #8.4) |

Aussi statués : **flake-class {AN-12, AN-19}** — les symboles module-scope incriminés
(animBakeMap/animAlphaPvs) n'existent plus dans le code non-test (refactorés) ; ~10 runs
full-suite SÉRIELS de la session de clôture, ZÉRO occurrence — à re-caractériser si re-fire.
**Multi-échelle Y** : le routage §4.5 (vol/pane) livré à T7.b (componentPx yAxis) ; solde
éventuel = registre post-T7.

## 2. Item #8 `live()` FEATURE-8-B — as-built (4 sous-volets, sur la lane depuis `1e01ab6a1`)
- **8.1 infer** : taint pur-flag `Synth.live` + host-symbol (defs shadow) + propagation
  pointwise (choke combineBinary) + pare-feu ErrFirewall fail-closed à TOUTE entrée d'analyse
  + `@`-clock-live ALLOW + affichage libre. (3 rounds, 4 trous fermés.)
- **8.2 lowering** : PASSTHROUGH pur (dag identique — hazard CSE nodeKey ⇒ JAMAIS un marqueur
  de nœud) + flag PROGRAMME `DagResult.hasLive` + own-HTF `liveClockToken` (ref+paren,
  tf-littéral) + transparence stampOf. I6/I7 par construction.
- **8.3b own-HTF forming** : op DISTINCT `clkaggfm` (même machine 3 cellules, émet cur
  post-fold ; fail-loud TOP_OPS⇐FIXED_ARITY) ; gate/bstart PARTAGÉS closed⊗forming ; borne v1
  g\* (op à état sous @ formant = unsup net) ; 3 moteurs byte-id ; **pin métamorphique
  closed[b] == forming[b−1] PROUVÉ exact**, 4 tokens dont 1w-mon.
- **8.4 badge** : fil hasLive sourceToDag→CompileResult→FluxDefMeta→register→preview →
  panneau de garanties `'⚠ contient live() → non-replayable'` (§10.2, la promesse
  guarantees.md:174 tenue) ; PACK rien-à-persister (verify re-lower).

## 3. T7.k durcissement — clôture de la fenêtre-magnitude f32 (7 rounds / 5 purges)
Lois finales, AU COMPOSE/WRITE (la leçon des rounds — « la classe composé » : opérandes
gatés, la somme/produit une op plus loin déborde) : **coordonnées OMISES** (pxOrNull fast-path
1-cmp + fround exact — coordData/componentPx/xfBase→null 8 sites/vertex contour/glyphes penX/
positions spark) · **tailles-rot COLLAPSE** (f32z pushShape funnel + writers propres) ·
**frontière HÔTE f32-finie** (spy-glyph — hosts.glyph(1e60) = raster-DoS) · **DoS bornés**
(MAX_SPARK_PX 8192). Catalogue châtié BIDIRECTIONNEL : sizeat-raw KILLED par scale-down
(f32z(a)·b ≠ f32z(a·b)) ; groupscale-raw ÉQUIVALENT par domination du belt (prouvé
structurellement ×2, re-dérivé indépendamment).

## 4. T7.h/i #2 live-asof — as-built (4 rounds / 3 purges)
Le live REC des defs à ACTIFS (lève D8) : staging per-barre `bar.assets` depuis les colonnes
alignées MEMOÏSÉES du batch (mêmes octets par construction) ; **l'invalidation au règlement =
le gen-fence EXISTANT de l'engine** — bump `__regSeq` NUMÉRIQUE FRACTIONNAIRE
`floor(base)+1−1/(2+gen)` (leçons r1 : isWarm consommé au PUT seul ; r2 : un string collapse
à 0 chez REG_SEQ_OF et FIGE la clé au settle 2) ⇒ cfgKey dérive à CHAQUE settle ⇒ rebuild à
froid. Preuve engine-RÉELLE AS-L5 (2 settles, ema récursif sur closes d'actif, ≡ engine frais
byte). **La bordure #8.4 « batch-seul » du foreign-HTF-live est refermée** (AS-L4 :
`series(K).close @ live(tf(…))` servi LIVE, forming ≡ batch). Bornes consignées : fenêtre
1-frame pré-sync · borne f64 du drift (~3M settles, gracieux) · warmup per-barre (chunk-ABI
+actifs = suivi O1) · rétention assetLiveDefs (morte, bornée).

## 5. TRANCHES SUIVANTES (nommées, turnkey)
1. **SAB-flotte (T7.h/i #1) — TRANCHE DÉDIÉE (RULING owner 2026-07-24)** : lever la garde
   amont D7 (hostColumnsToSab = 6 primaires) → SAB colonnes d'actifs alignées (layout keys×6,
   agen au jeton) + « ne pas kicker la partition » si mesuré ; bench M4 avant/après. Design :
   scratchpad/T7hi-design.md §#1.
2. **Registre O1 3-6** : caps séparés colsRevTokens (evidence-gated ⇒ NO-GO-par-défaut,
   classe T7.g) · validateMeta show() (= « prochaine tranche MOTEUR », pas T7) · saneBundle
   GIGO (record) · découverte manifeste (pas de demandeur).
3. **Consignés relaxables** : forming-kernel (g\* sous @ live = steppage spéculatif) ·
   chunk-ABI warmupRange+actifs · per-sink hasLive · dérive EN/FR guarantees.md (antécédente).

## 6. Gates finaux de la lane (tête `3d3d2e96d`, SYNC origin)
tsc ×3 0 · flux sériel 2780+→2793/0 · **gpu-oracle 104 byte-stables** · det-math 106 · e2e
flux-scene 4/4 · **mutate catalogue ENTIER 834→858 : 0-invalid, survivants = documentés seuls**
(adequacy 100 %) · occ 858/0 ×2-méthodes. Rebase tronc `d6afe2679` (+178, dp5 mergé) 0-perte.
**Garde-fou flux-mutate** (clôture) : flag inconnu ⇒ REFUS+usage (4 incidents de session —
un run non-scopé mute les sources in-place).

## 7. Discipline (léguée)
2-streak A-par-volet Opus (DIRTY⇒purge, jamais un tampon — les rounds 4-7 de T7.k n'ont châtié
QUE l'honnêteté du catalogue, dans les DEUX sens) · re-cibler JAMAIS drop (occ 2-méthodes) ·
jamais gate ∥ mutate · benches jamais simultanés · backups .patch par étape · push lane seule,
force-with-lease refspec explicite, JAMAIS wyckoff-game-draft sans GO owner.
