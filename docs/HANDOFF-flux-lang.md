# HANDOFF — Flux (langage de script de chart)

## ÉTAT (lire en premier)
- **P0 (DESIGN) COMPLET + ✅ VALIDÉ par l'utilisateur (2026-06-18)** : treillis §3.2 + catalogue §4.2 (84/84) + grammaire §4.1 (gelée, 6 propriétés §4.5) + 4 descriptors §8.1–8.4 + P&F sur le papier. **→ P1 (implémentation) AUTORISÉE** (gate franchi) — mais **SÉQUENCÉE EN DERNIER** par la roadmap maître (user 2026-06-19) : terminer d'abord **(1) outils de dessin → (2) portage 3D du 2D restant → (3) tous les types de tracés EN NATIF + fermer les 2 brèches → (4) API layout avancée**, PUIS Flux sur une fondation complète (ses dépendances sont alors pré-satisfaites). **Rien n'est encore codé.** Règle de travail : **worktree ISOLÉ** pour le code (dir partagé + agents concurrents — feedback durable) ; strangler-fig = **Flux→indicateurs d'abord** (zéro refactor, engine-core le supporte aujourd'hui). **→ Reprise de l'implémentation = [`HANDOFF-flux-P1.md`](HANDOFF-flux-P1.md)** (état + 13 étapes + règle worktree + cold-start prompt).
- **Source de vérité = [`docs/DESIGN-flux-lang.md`](DESIGN-flux-lang.md)** — tout le design y est. Ce handoff = comment reprendre + les garde-fous.
- **Audit de complétude (gaps) = [`docs/HANDOFF-flux-gaps.md`](HANDOFF-flux-gaps.md)** (2026-06-19, 7 agents, docs+code) : 47 gaps (2 bloquants P1 = **B1 récursion `def`**, **B2 forme du codegen interpréteur-pas-`new Function`** ; + I1/I2/I12/I10 load-bearing) + 9 faux-positifs. **Le treillis/grammaire/catalogue sont confirmés SOLIDES** — les gaps sont à la jointure v1↔implémentation, le pipeline de données, le process et le produit. Aucune réouverture du gel P0.
- **Cadre PRODUIT décidé (2026-06-19) = DESIGN « Produit » (en tête) ; décisions de l'audit intégrées dans leurs sections (§7.2 / §3.2.x / §8.1)** : persona = **langage GRAND PUBLIC / UGC complet** (destination ; **partage post-v1** ; sécurité UGC I20-I23/M13 load-bearing) · non-buts DURS = **AUCUN transpileur Pine (même best-effort ; doc = exemples de conversion à la main seulement)** + **screener-massif/portefeuille** (+ gels réseau/Turing/repaint/app) ; OUVERTS (non exclus, revisiter) = **courtage** (intention→hôte ocap, jamais le script) + **on-chain/fondamentaux** (garder le plan de données extensible) · **v1 = indicateurs + représentations + dessins** (P1→P6 ; sharing post-v1) · **BIG-BANG** (1 sortie polie) + **dogfood interne pendant le build** (ré-écrire le catalogue en Flux → génère exemples/doc) · effort = **projet MAJEUR multi-phases** (gros poteaux : IDE P2 > doc P6 > compilo P1).
- Issu d'une **session de design multi-tours** (oct.→ 2026-06-18) : feasibility → théorie (total vs Turing, causalité/no-repaint) → specs des 3 plans → intégration chart/extensibilité → éditeur + doc. Le doc DESIGN consolide TOUTES les conclusions.

## En une phrase
**Flux** = un langage de script de chart **total et causal** (famille dataflow synchrone), **nettement supérieur à Pine Script** (corrige ses défauts dès la base, cf. DESIGN §2), avec **3 plans** (analyse / canvas / transition), un **éditeur niveau IDE** (autocomplétion, diagnostics, live preview, vue dataflow… DESIGN §10), une **bibliothèque d'exemples exhaustive** (DESIGN §16) et des **pages de doc style-codex** (DESIGN §11). **Local only** (pas de partage v1).

## Comment reprendre
1. Lire `docs/DESIGN-flux-lang.md` en entier.
2. On est dans la **boucle de raffinement du plan** avec l'utilisateur. Prochain travail = **trancher les `⟦DECISION⟧` / décisions ouvertes (DESIGN §13)** une par une, en commençant par les **fondations** :
   - ~~Treillis de kinds + règles d'inférence~~ **= VALIDÉ P0 (DESIGN §3.2 + amendements §3.2.8, 2026-06-18)**.
   - **Grammaire gelée** + **catalogue** (noms Flux ↔ kernels `indicators/lib/*` + kind de sortie de chaque feuille).
   - **Les 4 verrous (DESIGN §8)** écrits noir-sur-blanc : contrat **clock/ordinal**, canal **depth**, **Representation descriptor** (6 membres), **Transition descriptor**.
   - ~~Nom~~ = **Flux** (figé 2026-06-18).
3. Ne **rien coder** avant que P0 (spec figée) soit validé par l'utilisateur.

## Garde-fous (LOAD-BEARING — ne pas violer)
- **No-regress (loi)** : les built-ins (candle render, indicateurs, morph) **restent natifs** ; Flux = surface d'**authoring/orchestration** ; convergence à la **frontière des registries/descriptors**, jamais en réécrivant un hot-path en Flux.
- **Total, PAS Turing complet** = choix de design (donne terminaison/bornes/causalité/sandbox). Ne pas ajouter de boucle libre par défaut ; non-borné = `unsafe` opt-in, déconseillé.
- **Pare-feu des plans** : présentation (canvas/transition) **lit** l'analyse, jamais l'inverse. Garde le no-repaint même à côté d'effets aléatoires/animés.
- **Local-only v1** : pas de backend, pas de partage. (Le DSL total **rend le partage futur sûr** sans changer le langage.)
- **Bâtir SUR l'existant** : compiler vers `indicators/engine-core.js` (`make/advance` recursive form), les registries, `candle-reflow.js`/`chart-3d morphInstances`, l'axe **ordinal** (`dataX` + `idxAt` binaire). Ne PAS inventer de nouveaux substrats.

## Substrats existants (cibles — ne pas réécrire)
| Besoin | Fichier(s) | Note |
|---|---|---|
| Moteur compute (make/advance + checkpoint/live) | `indicators/engine-core.js`, `engine-worker.js`, `registry.js` | cible de compilation de l'analyse |
| Kernels TA (~84) | `indicators/lib/*` | = les feuilles `ta.*` de Flux |
| Axe x ordinal / clock | `chart/time-axis.js`, `chart-render/bar-store.js`, **`./asset-series.js`** (RACINE ; `idxAt` binaire confirmé l.136-146) | déjà non-temporel |
| Types d'affichage (descriptor + 2 brèches) | `docs/DESIGN-price-representations.md`, `chart-render/chart-frame.js`, `lod-cache.js` | **réutiliser tel quel** |
| Morph / transitions | `chart/candle-reflow.js`, `chart-3d/*` (`morphInstances/morphSurplus`) | le morph par-primitive existe |
| Dessins (registry + cull/LOD/reconcile) | `chart-render/drawings/*`, `DRAWING-TOOLS-SPEC.md` | substrat dessins |
| 3D = projection | `chart-3d/overlay-source.js`, `DESIGN-3d-webgl-mode.md` | depth = un stream projeté |
| MTF causal (`@clock`) | `chart/indicators-mtf.js`, `DESIGN-mtf-indicator-lock.md` | resample sans lookahead |
| Popup params / éditeur | `chart-ui/indicator-param-popup.js`, `editor-*.js` | réutiliser pour l'UI |

## Les 2 brèches à fermer (P5, déjà scopées par DESIGN-price-representations)
1. **Hook `reduce` par-type** : `aggregateBarsColumnar` (défini **`chart-render/geometry.js:365`**, caché par `lod-cache.js`) est appelé **en aveugle** via le LOD de `chart-render/chart-frame.js` (~l.154-180, wrapper `CG.lodBuckets`) — Class B (Renko/P&F) a besoin d'un `reduce` custom.
2. **Persistance scopée par type** : `drawingsKey(asset,tf)` (**`user-annotations/persist.js:28`**, `KEY_PREFIX+asset+':'+tf`, **sans discriminant de type**) ; le `timeAt` d'une colonne Class-B est lossy → discriminant + scope.
> À faire de toute façon pour les types d'affichage ; Flux **roule dessus**.

## Roadmap (détail DESIGN §12)
**P0** spec figée → **P1** noyau analyse (→ `engine-core`, MACD bout-en-bout) → **P2** éditeur MVP → **P3** canvas → **P4** transitions → **P5** représentations (Renko/**P&F** en scripts + 2 brèches) → **P6** doc site (parallèle) → **P7+ différé** stratégies/backtest, transpileur Pine→Flux, **partage**.
**+ Plan APP (post-v1, ADDITIF)** = 4ᵉ plan « app » (TEA + capacités) : apps/harness **sandboxés**, **extension d'interface** (slots, co-design du **layout-manager réécrit**), **port des 7 jeux éducatifs** (incrémental/goldé/no-regress). Design = [`DESIGN-flux-app-plane.md`](DESIGN-flux-app-plane.md) (phases **A0–A9 + P-LM** ; **✅ GATE = GO validé 2026-06-19**, séquencé post-v1 : A0 après P1+ et le layout-manager réécrit).

## Définition de FINI de P0 (gate avant TOUT code)
- Treillis de kinds **fermé sous join/meet** ; **politique d'erreur** (dur vs warning) définie.
- **Chaque feuille du catalogue** a un kind de sortie ; **grammaire gelée** = **complète · correcte · 100 % cohérente · non ambiguë** (Lezer/LR, 0 conflit) · **parsing décidable** (linéaire/incrémental) · **sémantiquement cohérente** (inférence décidable + causalité Lustre + pare-feu) ; fond la dualité §4.1↔§13 en **une grammaire normative unique** (détail DESIGN §4.5).
- La **table kind → registry** `{mode, scale, refLines, params, cssClass}` écrite.
- ✅ Les **4 descriptors/contrats** (clock/ordinal, depth, Representation 6-membres, Transition, registries) **écrits noir-sur-blanc (§8.1–8.4, 2026-06-18)** + 2 brèches scopées (P5).
- ✅ **P&F exprimable en Flux sur le papier** (§8.4 ; brèches #1+#2 = seules modifs cœur).
- **Validé par l'utilisateur.** Tant que P0 n'est pas validé → **zéro ligne d'implémentation.**

## Livrables explicitement demandés par l'utilisateur
- Langage complet, **extensible**, **bien conçu**, **≫ Pine** (corrige les défauts dès la base, on n'imite pas).
- **Éditeur très évolué** (autocomplétion, diagnostics, etc.) + **gestion** des scripts (local).
- **Beaucoup d'exemples**, **tous les aspects** (DESIGN §16, cible 80–120).
- **Pages de doc** style-site, façon TradingView charting-library-docs, servant aussi de **check de complétude** (DESIGN §11).
- **Polish « top du top du top »** (DESIGN §17).

## Décisions à prendre au prochain tour (ordre suggéré)
~~0. Nom~~ = **Flux** (figé). ~~1. Treillis de kinds + inférence~~ **= VALIDÉ P0 2026-06-18 (DESIGN §3.2 + amendements §3.2.8)**. ~~2. grammaire + catalogue~~ **= FAITS 2026-06-18 (§4.1 grammaire normative gelée + §4.2 catalogue 84/84)**. ~~3. Les 4 descriptors/contrats~~ **= FAITS 2026-06-18 (§8.1–8.4) + P&F sur le papier ✅. P0 ✅ VALIDÉ par l'utilisateur 2026-06-18 → P1 (implémentation) en cours, plan découpé.** 4. UI : point d'entrée + ~~techno éditeur~~ (**= CodeMirror 6 + Lezer, validé 2026-06-18**) + persistance. 5. Doc : Supabase-codex vs learning statique + taux d'auto-gen.

## Notes
- Mémoire associée : `project_flux_lang.md` (pointeur). Branche : `wyckoff-game-draft` (worktree). Commits ciblés (`docs/DESIGN-flux-lang.md`, `docs/HANDOFF-flux-lang.md`).
- ⚠️ TradingView = **référence d'inspiration et de complétude, PAS de copie**. Chaque défaut Pine (DESIGN §2) doit devenir un argument « chez nous ce piège n'existe pas ».
