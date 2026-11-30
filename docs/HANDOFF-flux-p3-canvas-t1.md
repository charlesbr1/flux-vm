# HANDOFF — P3 Canvas : **T1 (typage complet) SCELLÉE** · reprise T2 (lowering ScenePlan)

> Écrit le 2026-07-15, à la clôture de la tranche T1. Charge-moi avec la mémoire
> `m0trading-flux-program.md` (+ `m0trading-t1-seal-state.md`, journal du sceau). Remplace,
> pour la suite du chantier, le kickoff `HANDOFF-flux-lang-P3-canvas.md` (contexte d'origine
> toujours valable pour le CADRAGE : design, pare-feu, carte des fichiers).

## 0. TL;DR

Le plan P3 (7 tranches T1→T7, validé owner) est ENGAGÉ. **T1 « typage complet du plan
CANVAS » est LIVRÉE et SCELLÉE 2-CLEAN** (7 rounds adverses, 14 verdicts, 6 purges ; rounds
6+7 consécutifs CLEAN×CLEAN sur tip inchangé). **ORDRE OWNER en vigueur : PAUSE — pas de
nouvelle revue ni de T2 sans GO explicite.** Prochaine étape au GO : **T2** (lowering
ScenePlan + feeds + extension pack — items enrichis §4).

## 1. Invariants (inchangés, non négociables)

- Repo `<worktree>/m0trading`, branche `deque-extrema` (≡ wyckoff-game-draft), origin ancien serveur Git.
- ⚠ tag jumeau `p211-preintegration` (7f74d077e) JAMAIS poussé (push par refspecs de branche
  explicites ; audit B7 : push.followTags unset + twin non-atteignable depuis la branche).
- Mandat : MAX qualité/perf · PROUVER au bench · ne pas complexifier sans mesure · gates
  COMPLÈTES par étape · commits `-F` + trailer `Co-Authored-By: Claude Opus 4.8
  <noreply@anthropic.com>` · push rebase-aware · **2-CLEAN adverse PAR TRANCHE** (directive
  owner de session : ultrathink chaque étape, tests forts edge/corner/matrice) · mémoire à jour.
- Gates : `npx tsc --noEmit` · `npm run test:flux` · `npm run mutate` · oracle byte
  (`scripts/flux-byte-oracle.mjs . <dump> compare`, dump depuis worktree de la BASE) ·
  `npm run check` avant push. ⚠ **JAMAIS un gate concurrent à `npm run mutate`** (il mute la
  source EN PLACE — leçon vécue : un test:flux concurrent a lu une source mutée).
- **TRUNK HOT** : DP-4 display pousse sur wyckoff-game-draft — rebase avant push.

## 2. T1 — ce qui est livré (as-built)

**Contenu** (9 commits `b19ce2fab..332d055f9` au-dessus de la base `d53660770` ; 13 fichiers ;
source scellée au tip `38593a3ac`, +1 commit test-infra post-sceau) :

- **`src/flux/lang/canvas.ts` (NOUVEAU, pur — source unique typage T1 ⇄ lowering T2)** :
  CANVAS_BUILTINS (12 générateurs §5 : sweep/wave/spring/noise/ramp/throb/rand/pick/lerp/
  since/hold/now — `spring` MIGRÉ de BUILTINS, pin lockstep) · schémas de props CLOS
  (PRIM_PROPS/GROUP_PROPS/EFFECT_PROPS ; contentPrims + `content` ; SEGMENT_PRIMS line/rect
  → `at` pairable = segment/boîte) · enums au site (BLEND_MODES/WAVE_KINDS/EASE_NAMES+arités)
  · `splitAnchor` (ancre `dataExpr ± Npx` const, §4.5 — lit `raw` structurellement) ·
  `hasScreenLeaf` (provenance d'écran propagée à travers l'arithmétique/les porteurs) ·
  `sceneBudget`/`sceneValueBudget` (§7.3 display — ops/instances const-foldés, pools au
  PLAFOND, splice ×mult).
- **`infer.ts`** : coordonnées kind→axe (§4.5, formes (x,y)/(y)/y-nu [comète], espaces
  data/screen/neutre, mélange = ErrDim y c. inter-extrémités de segment) · pare-feu §3.2.5
  COMPLET 2-SENS (générateurs+tween refusés en ANALYSE au SITE de lecture, UFCS compris ;
  sinks d'ANALYSE refusés sous on/group/spawn ; déclarations hors-place) · **repeat =
  COMPRÉHENSION POLY-PLAN** (ruban 8-EMA §15 : `plot` sous repeat LÉGAL — T2 dé-roule) ·
  budgets `[ErrSceneBudget]` (const par-cas, CAPS à l'AGRÉGAT + à la synthèse des
  scène-valeurs [doctrine [Def] par site d'appel]) · tween/set → `self.*` · duplicats de
  props (ré-occurrence d'INCONNUE silencieuse) · z/paintOrder EXCLUSIFS · anti-cascade
  poison partout · cas Scene/TweenSig = DÉLÉGATIONS (marge de pile).
- **`limits.ts`** : MAX_SCENE_OPS 256 · MAX_SCENE_INSTANCES 4096 · SPAWN_POOL_CAP 256.
- **Tests** : `canvas-infer.test.mjs` (10 matrices, ~190 appels — galerie §15 INTÉGRALE
  clean, table générateurs testée MÉCANIQUEMENT 2-sens, budgets aux frontières exactes) ·
  goldens corpus diag re-pinés (6, revus pièce-à-pièce) · **catalogue mutate 57→65**
  (cluster CV-* : 8 mutants — pare-feu, sinks-sous-canvas, blend, provenance screen,
  pool-au-budget, lit-durée, signe d'ancre, kind d'emit-rate).
- **Docs** : HANDOFF-flux-P1-asbuilt « typé permissivement » SUPERSÉDÉ.

**Gates au tip `332d055f9`** : tsc 0 · test:flux **1077 = 1067+10 / 0** · mutate **65/65
(adéquation 100 %)** · oracle **663/0 BYTE-IDENTIQUE** (dump base d53660770 — le typage ne
touche pas un octet du codegen) · check **10622 = 10591+0** (au feat ; re-check complet dû
avant push).

## 3. Le sceau (journal complet : mémoire `m0trading-t1-seal-state.md`)

7 rounds A(code)×B(claims) Opus sur clones figés ; 6 purges toutes zéro-différé :
r1 A-F1 taint-arith screen + A-F2 budget scène-valeur + marge de pile (extraction
tweenSigSynth/sceneSynth — **leçon : ne JAMAIS grossir les frames de synthExprImpl**) ·
auto-finding alias/def du taint (pins « limite v1 », fix complet = strata T2) · r2 A2-F3
dup-inconnue · r3 A3-F1 **revert du cv Px** (fuyait dans l'ANALYSE : close[8px]/repeat 8px/
burst(8px) passaient — **leçon : jamais d'ajout spéculatif à Synth**) + z/paintOrder
exclusifs · r5 A5-F1 négatifs d'emit-rate + mutant CV-rate-kind · post-sceau A7-INFO
ceinture-bretelles (every(2.5)/burst(0)/repeat -3). **Rounds 6+7 = CLEAN×CLEAN ⇒ SCELLÉE.**
Records immuables consignés : B-F1, B2-F1, B3-F1 (convention = APPELS nets), B4-F1, B4-F2.

## 4. T2 — le plan enrichi (PROCHAINE tranche, au GO owner)

Lowering présentation→**ScenePlan** (nouveau `draw.ts`) + feeds + extension pack (décision
owner D1 : pack ÉTENDU dès v1) :
- IR : nœuds aplatis {tag,parent,key,props,when}, props Const|Token|Color|**Feed(sink)**|
  Anchor(feed+dxPx — consommer `splitAnchor.dxPx`, le mutant CV-anchor-sign l'épingle)|
  Cosmetic|Mod|Pair ; events ; pools ; budgets ; **encodage canonique** + goldens descripteur.
- **Classifieur de STRATES** (max-munch analyse→sinks) qui POSSÈDE : ① taint de NIVEAU
  VALEUR (**flipper les 4 pins « limite v1 »** alias/def/segment de canvas-infer.test.mjs
  en rejects) ; ② RE-COMPTE exact du budget post-inline (splice def) ; ③ re-vérification
  d'espaces post-inline.
- Sinks scène dans dag.ts (le compteur presentationStmts se SPLITTE : canvas abaissé,
  APP/TOOL/REPR/TRANSITION comptés) + **dé-roulage du repeat POLY-PLAN** (ruban 8-EMA →
  n sinks) ; défaut de position d'un shapePrim sans `at` (A-I5 — barre live ?) ; lowering
  des segments line/rect ; géométrie par-prim (`poly n:`/`path d:` = A0 à trancher, `d:` =
  surface d'injection → sanitizer T6) ; **comptes repeat/burst kind-aware comme every()**
  (A4-INFO-2 — Pct/Span entiers passent cv-only aujourd'hui).
- **Extension schéma pack** : ScenePlan au pack meta, META_KEYS élargi, goldens packHash
  re-scellés, revue loader-forge (couplage A-LOW-2 usedCols), validation structurelle au
  load ; **vérifier SNAP_LAYOUT_VER non-bumpé** (scripts analyse-only byte-identiques).
- Bench contrôle datapath (script analyse-pur : octets + ns INCHANGÉS) — politique §9 du
  BENCH (enrichir le banc à chaque tranche API).
- 2-CLEAN par tranche.

**T3 (après T2)** : AVANT tout code, émettre le **brief DP-4** (l'agent DP-4 est EN PAUSE et
attend les instructions — libre jusqu'à T3) : famille de draws flux-overlay, namespace
stream-keys, activation flat β=0, patron residency DP4 (clés MONOTONES, une pane ≠ un draw,
vOrigins mobiles — HANDOFF-dp4-display §2). Rendu = WebGPU DIRECT (décision owner D3),
strate-b = uniforms-temps in-shader.

## 5. Restant hors-P3 (consigné, intact)

`rand(seed)` ANALYSE = chantier PRNG épinglé · `norm(lo,hi)` 3-arg = surface compute ·
`live()` hors roadmap P3 · morph/focus/replay = P4 · hooks tool/repr (modèle clos + gén.
acceptés en prim-hooks) = P5 tranchera · Pct/Span const-foldables en DÉLAI = pré-existant
base (hors-périmètre T1, à revisiter avec le PRNG/compute).

## 6. PROMPT de reprise (session fraîche, au GO owner)

```
Reprends P3 Canvas — tranche T2 (lowering ScenePlan). AVANT toute action lis
docs/HANDOFF-flux-p3-canvas-t1.md (§4 = le plan T2 enrichi) + la mémoire
m0trading-flux-program.md. Repo <worktree>/m0trading, branche deque-extrema.
Respecte le mandat owner (gates complètes, 2-CLEAN adverse par tranche, commits -F,
jamais le tag jumeau, rebase avant push, mémoire à jour, ultrathink + tests matriciels).
Commence par CADRER le design de draw.ts (IR + classifieur de strates + extension pack)
et PROPOSE le découpage avant de coder.
```
