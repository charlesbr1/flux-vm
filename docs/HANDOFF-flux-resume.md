# HANDOFF — Reprise de session : retour au PLAN FLUX

But de ce fichier : refermer la piste WASM/perf (terminée) et **rebasculer le focus sur le plan Flux**. Le lire, puis lire à fond les docs Flux ci-dessous, **puis attendre les instructions de l'utilisateur**.

## 1. Ce qui vient d'être CLOS — NE PAS rouvrir
La piste **WASM / perf des indicateurs** est TERMINÉE, mergée dans `wyckoff-game-draft`, nettoyée (zéro scratch, zéro branche/worktree résiduels à moi) :
- **18 kernels « fenêtre » O(n·period)→O(n), byte-identiques**, en **pur JS** (l'optim algorithmique bat le WASM) — primitives partagées `indicators/lib/window.js` (`rollingMeanVar`/`rollingSum`/`rollingPosWeighted`) + déque + Fenwick (connorsRsi).
- **Déterminisme cross-machine** via WASM CIBLÉ sur les seuls transcendantaux : `indicators/lib/det-math.js` (source `det-transcend.ts`, régen `scripts/build-det-math.mjs`, gate `indicators/determinism.test.mjs`, CSP `wasm-unsafe-eval` sur chart/editor/training). 8 kernels (fisher/chopZone/choppiness/historicalVolatility/alma/hammingMa/mcginley + stepper LIVE) + kama `**2`→`*`.
- **Outils de dessin Wave 2** profilés : bien optimisés (sync <3 ms ; seule bande lourde = volcone ~290 ms **off-thread** ; port WASM coneCells testé = 1,23× → **NON intégré**, ROI nul off-thread).
- **Verdict général** : le blanket-port WASM n'est PAS rentable (~1,2× scalaire, le JIT V8 est compétitif, la byte-identité interdit le SIMD). WASM justifié uniquement pour le **déterminisme** (fait).
- Détail complet : **docs/HANDOFF-wasm-kernels.md** (bandeau « ÉTAT FINAL » en tête). **NON déployé** (deploy m1trading = go user). **Ne pas relancer cette piste.**

## 2. Objectif de la reprise : LE PLAN FLUX
Refocus sur **Flux** = le langage de script de chart (≫ Pine). La phase **DESIGN (P0) est COMPLÈTE + VALIDÉE + FIGÉE** ; l'implémentation (**P1**) est **séquencée EN DERNIER** dans la roadmap (après les 4 fondations natives). On veut re-charger le plan en tête, pas (encore) coder.

## 3. À FAIRE par la session fraîche — DANS L'ORDRE
1. **Lire À FOND, dans cet ordre :**
   - `docs/DESIGN-flux-lang.md` — **LA spec** (treillis de kinds dimensionnels, grammaire Lezer une-flèche, catalogue des 84, 3 planes ANALYSE/CANVAS/TRANSITION + firewall présentation→analyse, no-repaint par construction, contrats I1-I6 + byte-identité vs kernels natifs, §7.2 **compile→WASM via Binaryen**, §0 Produit/persona/v1).
   - `docs/DESIGN-flux-app-plane.md` — le **4ᵉ plane APP** (TEA : Model/update/view/Cmd/Sub ; capacités `net:fetch`/`app:launch`/`levels:write` ; « deux tiers d'apps » = sécurité par grant ; l'éditeur de niveaux Flux = app privilégiée NON optionnelle).
   - `docs/HANDOFF-flux-P1.md` — la **reprise d'implémentation P1** (cold-start, séquençage, preuve byte-identique Flux→indicateurs zéro-refactor, worktree isolé `m0trading-flux`/`flux`).
   - `docs/HANDOFF-flux-lang.md` + `docs/HANDOFF-flux-gaps.md` — historique des décisions + audit des 47 gaps (tous résolus).
   - Mémoire : `[[project_flux_lang]]` et `[[project_roadmap]]` (le séquencement maître).
2. **Intégrer le séquencement** (roadmap validée user) : **1.** terminer outils de dessin → **2.** terminer portage 3D du 2D restant → **3.** TOUS les types de tracés EN NATIF + fermer les 2 brèches → **4.** API layout avancée → **5. PUIS Flux**. Conséquence : les dépendances de Flux (2 brèches, représentations natives, API layout) seront pré-satisfaites par 1-4 ; le rôle de Flux devient « scripter/étendre/re-exprimer » une chart déjà riche. **NE PAS démarrer P1 avant la fin de 1-4** (sauf décision explicite de l'utilisateur).
3. **La spec P0 est FIGÉE** — ne pas la rouvrir ni la ré-annoter ; toute traçabilité va dans les handoffs, pas dans la spec ([[feedback_clean_spec_not_annotated]]).
4. **PUIS S'ARRÊTER et ATTENDRE les instructions de l'utilisateur.** Ne rien implémenter, modifier, ni lancer d'agent avant son go explicite. Résumer brièvement l'état compris du plan + poser les questions ouvertes éventuelles, et attendre.

## 4. Contraintes durables (rappel)
- **Worktree isolé OBLIGATOIRE** ([[feedback_separate_worktree_isolation]]) — jamais `git checkout/-b/reset` ni édition dans le dir partagé `m0trading-game-draft` ; `git worktree add` AVANT toute édition.
- **Agents Opus** (`model:'opus'`) pour toute revue/Workflow ([[feedback_opus_workflow_agents]]).
- **Docs spec « comme neuve »**, pas annotées ([[feedback_clean_spec_not_annotated]]).
- Flux **compile vers WASM** (Binaryen) ; rendu 2D = SVG/JS, 3D = GPU ; interpréteur du DAG gardé pour edit/debug/live-preview ; **byte-identité Flux→kernels existants = gate**.
