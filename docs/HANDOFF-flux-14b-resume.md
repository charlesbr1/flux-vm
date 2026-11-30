# HANDOFF — Reprise session fraîche : Flux #14b (sorte `color` end-to-end)

Cold-start. Worktree ISOLÉ `<worktree>/m0trading-fluxlang` branche `flux-lang` (HEAD `55613442`).
JAMAIS éditer `m0trading-game-draft` (partagé). CHEMINS ABSOLUS partout. Chat FR, code/docs EN.
Mémoire auto `project_flux_lang_impl` = trail complet. DESIGN = `docs/DESIGN-flux-color.md`.

> ## ⚠️⚠️ RELOCATION `flux/` → `src/flux/` (F3/P6, game-draft, 2026-07-06)
> **Le répertoire `flux/` A ÉTÉ DÉPLACÉ vers `src/flux/`** dans `wyckoff-game-draft` (chantier
> fondation F3 = arbre plat `src/` de `DESIGN-pro-restructure.md` P6 ; move PUR, comportement identique).
> **AVANT de reprendre le sprint flux : `git fetch` + rebase/merge `wyckoff-game-draft` dans `flux-lang`
> D'ABORD** (le sprint n'est pas commencé côté source — 0 commit flux-lang ne touche `flux/`, seulement des
> docs — donc le rebase est propre : git suit le rename). **Après sync, TOUT chemin `flux/X` de ces handoffs
> et du plan devient `src/flux/X`** (ex. `flux/lang/parse.ts` → `src/flux/lang/parse.ts`,
> `flux/display/flux-compiler-worker.ts` → `src/flux/…`). Recâblé en lockstep : `build.mjs`
> (TIER_A_WORKERS_BROWSER · WORKER_IMPORTERS · PRECACHE_EXCLUDED_WORKERS), `tsconfig.json` (26 chemins),
> `package.json` (`test:flux`), `scripts/{build-flux-parser,flux-cost-bench,flux-pack}.mjs`, `chart-boot.ts`,
> la spec `tests/chart/chart-flux-indicator.spec.mjs`. Le linter garde flux en T4-catch-all (inchangé ;
> flux=T5 « dernier » n'a jamais eu de règle dédiée, aucune violation montante). Imports SORTANTS de flux
> (→ `indicators/`, root) ont gagné un `../` ; imports INTERNES (`./`, `../lang/…`) inchangés. Les chemins
> ci-dessous n'ont **pas** été réécrits un par un (churn) — applique la règle `flux/` → `src/flux/` en lisant.


## ⚡ ACTUEL (2026-07-04) — MERGE FAIT, reste G + revue finale + deploy

**#14b COULEUR (A-F + C mix OKLab + construction dynamique) + ARC INPUT (~6 bugs pré-existants) =
SCELLÉS ≥2-CLEAN et MERGÉS dans game-draft `45331e17`** (0 conflit ; re-gaté tsc 0/0, layers 418,
test:unit **7959/0-fail**, build, browser 12/12). **NON DÉPLOYÉ** (recette `xmit`, GO owner).
Détail de l'arc + design SOTA période = section « ARC INPUT » + « ÉTAT #14b COULEUR » ci-dessous.

**RESTE (dans l'ordre)** :
1. **G — canal `{ color: <par-barre> }` d'un bloc `plot`** (colorer une SÉRIE tracée = « MACD hist
   coloré » §15). Intégration host DISTINCTE (`chart/indicators-host.ts`, PAS renderCandles ;
   précédent `histColorMode 'delta'` bucket-par-couleur). `present-override.ts` doit reconnaître
   `color:` (aujourd'hui EXCLU #14b) ; l'expr couleur = un DATAFLOW → colonne couleur au sink plot
   (champ `colorDep`) ; `indicator.ts` la porte ; host colore la série. **Continuer sur flux-lang**
   (add G) puis re-merger flux-lang→game-draft (owner). Puis revue 2-CLEAN.
2. **À RE-CONFIRMER** : le fix Paren+non-fini `f67e4621` (prescrit par 2 relecteurs + testé mutation,
   mergé, mais pas re-revu 2-CLEAN dédié) → couvrir dans la revue finale.
3. **Revue finale** de tout l'arc (couleur + input) — 2 CLEAN d'angles distincts.
4. **Optimiseur** = chantier PRIORITAIRE post-#14b (directive owner « prioriser TOUTES les optims » :
   CSE-global/fusion/DCE T0-T1 [bases déjà dag.ts] + T2/T3 agressif ; garde-fou O0≡O3 ;
   voir [[project_flux_optimizer_priority]]).
5. **Deploy** game-draft (GO owner, recette `xmit`).

## ÉTAT (2026-07-04, HEAD `dac9c950`)

**ARC « INPUT » (détour parti d'un `input(-5)` en écrivant les tests) — ENTIÈREMENT SCELLÉ.** ~6 bugs
RÉELS pré-existants trouvés + corrigés + revus ≥2-CLEAN : `input(-5)` défaut négatif ErrUnbound
(`fc0d147b`, grammaire `inputDefault { addExpr }` + ast `foldConst`) ; bornes de plage négatives
droppées au DAG (`55fc4a35`) ; **checkLen length-checkait les knobs-VALEUR** (`c2e4cf6a`, `checkLenSrc`
UNIQUEMENT slots-longueur) ; couverture HI (`a4245286`) ; défauts const CALCULÉS `input(1+2)`
(`18db8873`) + **foldConst ne déballait pas Paren** [MED trouvé par 2 relecteurs, fix prescrit
`f67e4621` : unwrap Paren mono-item + rejet non-fini `1/0`→ErrArg] ; **période FRACTIONNAIRE
design SOTA borne-vs-valeur** (`dac9c950`, 2-CLEAN) : BORNE=limite d'alloc `ceil` (§3.2.4c ;
`checkLenSrc` teste `ceil(bound)`) / VALEUR=période réelle ENTIÈRE validée à l'instanciation
(§3.2.7) — **bug CORE pré-existant : wasm-runtime ne revalidait pas la valeur du knob → tronquait
en i32 → garbage pendant qu'interp REJETTE** ⇒ `paramCells[].period` marqué (via `periodCells`
dans checkLenSrc) + `wasm-run.ts badPeriod()` (clamp+checkLen miroir interp) au run()/reset() ;
golden packHash bumpé `e6b65925…` (flag period = format meta). **⚠ `%` GARDÉ dans INPUT_ARITH**
(foldConst voit `Binary(%)` modulo espacé ; `10%`=Pct pourcentage jamais touché — l'ambiguïté est
LEXER). Gates au sceau : test:unit **7959**/0-fail, pack 33, layers 418, tsc 0/0, build. **`f67e4621`
Paren+non-fini = à re-confirmer dans la revue finale (prescrit par 2 relecteurs + testé mutation).**

## ÉTAT #14b COULEUR (2026-07-04)

**#14a (overrides métadonnées présentation) CLOSE + MERGÉE** dans wyckoff-game-draft (`83d6f528`,
GO owner, 2 CLEAN). Rien à faire.

**#14b (sorte `color` end-to-end, SOTA) — dans flux-lang, NON mergé :**
- **A–F SCELLÉ (2 CLEAN consécutives)** : `color` a un runtime déterministe (u32 RGBA `0xRRGGBBAA`
  porté en ENTIER f64 exact) + recolore les BOUGIES ENTIÈRES (corps+mèche) end-to-end,
  browser-prouvé. Design-clé : réutilise select/const/na/gate f64 gratis ; **la DÉCISION couleur
  par-barre = analyse (déterministe, gate I7 bit-exact) ; le rendu = présentation**.
- **C (mix OKLab) DONE** : interpolation PERCEPTUELLE. C1 `241cc0ba` (const-fold + `oklabMix` TS
  référence dans color-value.ts + `clamp8` ties-to-even) ; C2 `35880231` (sous-graphe DYNAMIQUE
  `dag.ts colorMix` ~240 nœuds = MIROIR EXACT d'oklabMix ⇒ byte-id interp≡wasm gratuite + const≡dyn).
  Gradients `mix(cold,hot,(close-low)/(high-low))` marchent, gate I7 PASS.

**Commits arc #14b** (tous flux-lang) : doc `5efbb810` · A `e86a9169` · D `55121f99` · B `67e7a90b`
· E `eff25ddd` · F `1cbda584` · wick `972e2e0a` · fixes-pass2 `1193951c` · guards-node `99494e62`
· C1 `241cc0ba` · C2 `35880231` · handoff `f8095b2a` · revue-C-vecteurs `29e01b46`.

## ⚠ REVUE DE C — 1re passe faite (1 finding FIXÉ), streak à ZÉRO

1re passe de revue de C (agent aff9478a, angle mutation/OKLab-indépendant/const≡dyn/gate/na) →
**1 finding LOW** (adéquation des tests, PAS un bug prod) : les vecteurs mix n'exerçaient ni le
clamp de gamut ni l'arrondi ties-to-even → 2 mutants survivaient. **FIXÉ `29e01b46`** (durcit les
vecteurs : débordement gamut `mix(green,blue,.25)` == oklabMix + tie alpha 126.5→126 ; les 2 mutants
MORDENT désormais, revertés propres). Le RESTE de la revue = SOLIDE (994/994 const≡dyn byte, OKLab
vs impl indépendante 0 erreur de canal, gate I7 6000 échantillons 0 bit-diff, totalité/na/coins).
**Le finding a remis le streak à ZÉRO ⇒ refaire 2 CLEAN CONSÉCUTIVES d'angles distincts** (le code
prod est inchangé depuis 35880231 ; seuls les vecteurs ont changé, donc la 1re nouvelle passe devrait
CLEAN). Angles suggérés : (a) re-vérifier que les vecteurs durcis tiennent + un balayage neuf du
sous-graphe ; (b) un angle e2e/host non couvert (le `color bars: mix(...)` rend-il bien au browser ?).

## RESTE de #14b (ordre)

1. **Finir la revue de C** (2 CLEAN).
2. **G — canal `{ color: <par-barre> }` d'un bloc `plot`** : colore une SÉRIE tracée (histogramme/
   ligne) par-barre = « MACD hist coloré » §15. Intégration host DISTINCTE (le host indicateurs
   `chart/indicators-host.ts`, PAS renderCandles ; précédent = `histColorMode 'delta'` bucket-par-
   couleur `indicators-host.ts:1285-1312`). Nécessite : `present-override.ts` reconnaît `color:`
   (aujourd'hui exclu #14b) ; l'expr couleur est un DATAFLOW → colonne couleur attachée au sink plot
   (nouveau champ `colorDep`) ; `indicator.ts` la porte ; host colore la série. Puis revue 2-CLEAN.
3. **Construction DYNAMIQUE** (`rgb`/`rgba`/`withAlpha`/`hsl` à canaux CALCULÉS, ex. `rgb(vol*255,0,0)`)
   — **GO OWNER (2026-07-04) : À FAIRE juste après le scellement de C.** Aujourd'hui unsupported nommé
   (`rgb(close,…)` → dag null, test étape B). Petit add via l'infra sous-graphe C2 : rgb/rgba/withAlpha
   = clamp8+repack (~30 nœuds, SIMPLES) d'abord, puis hsl = la roue piecewise (~60 nœuds, 6 secteurs).
   MÊME patron que mix : le sous-graphe MIROITE la fonction TS de color-value.ts ⇒ oracle
   `interp(sous-graphe) ≡ fonction TS`, byte-id interp≡wasm (gate I7), clamp/ties-to-even/na identiques.
   Câbler dans la branche ctor de dag.ts (là où COLOR_NUM_CTORS const-fold ; si un canal non-const →
   sous-graphe au lieu de `unsup`). Puis revue 2-CLEAN.
4. **Revue finale de tout l'arc #14b** (2 CLEAN d'angles distincts).
5. **MERGE flux-lang→game-draft** = **GO OWNER obligatoire** (branche partagée, comme #14a). Zéro
   conflit attendu (flux/ + chart-engine vs codex). Recette : cwd DÉFAUT = game-draft ;
   `git merge --no-ff flux-lang` ; vérifier tree tracké propre AVANT ; re-gate + browser des 2 côtés.
   **A-F+C sont déjà mergeables** si l'owner veut livrer tôt (G/dyn en follow-up).

## FICHIERS-CLÉS #14b

- `flux/lang/color-value.ts` : encodage u32 (packRGBA par MULTIPLICATION, jamais `<<24`), consts
  up=0x1FB68DFF/down=0xDB4B68FF/neutral=0x7D8696FF, rgb/rgba/hsl/hex/withAlpha (const-fold),
  semanticColorU32 (dir/signal→u32), **oklabMix** (détPow, ties-to-even), clamp8 ties-to-even.
- `flux/lang/dag.ts` : lower consts color (Ident) ; branche `call` mix (const→oklabMix / dyn→colorMix)
  + ctors color const-fold ; **`colorMix`** (sous-graphe OKLab) ; `presentOf` (SinkSpec.present #14a).
- `flux/lang/infer.ts` : HOST_REFS up/down/neutral=COLOR ; signatures rgb/…/mix[color,color,num] ;
  `presentOverrides` (#14a).
- `flux/lang/sink-f32.ts` : canal color → Uint32Array lossless (na→0).
- `flux/display/indicator.ts` : def `mode:'barcolor'` (barColors u32, compute:()=>({})) ; `applyOverride`
  (#14a).
- `chart-render.ts` : `renderCandles` fill/stroke INLINE (spécificité bat .body/.wick.up/down) —
  per-<g> + collapse bucket-par-couleur (`path.body/wick.flux-barcolor`) + dense ; `barColorAt(bi)=
  barColors[Math.round(bi)]` (LOD fractionnaire) ; na→0 transparent.
- `chart/render.ts` : thread `barColors` avant renderCandles + flag `lg.hasBarColors`→bail live.
- `chart/indicators-host.ts` : `barColors(series)` fusionne instances mode:'barcolor'.
- Tests : `flux/lang/color-value.test.mjs`, `flux/lang/color.test.mjs`,
  `tests/chart-render-barcolor.test.mjs` (node renderCandles, tue les mutants), spec
  `tests/chart/chart-flux-indicator.spec.mjs` (F4 recoloration + multi-instance).

## GOTCHAS payés cher

- `mix`/ctors dynamiques ≡ const-fold À L'OCTET ⇒ **ties-to-even PARTOUT** (clamp8) + **det_pow**
  (même routine) + **clamp par SELECT** (jamais min/max qui absorbent na) + ordre d'ops EXACT.
- `close / scalaire` = **quantity** (diviser un price-POINT), `high+low` = quantity (additionner des
  points) → REJETÉ par mix[num]. t sans-dim valide = `(close-low)/(high-low)` (level/level), `rsi/100`.
- Le sous-graphe = MIROIR d'oklabMix ; l'oracle de correction = `interp(sous-graphe) ≡ oklabMix`.
- `applyLiveBar` gates = **verified by inspection** (convention codebase, cf. livebar-fastpath spec).
- ⚠ JAMAIS 2 suites Playwright EN PARALLÈLE (port 4570 partagé → faux négatifs).
- tsconfig LISTE les fichiers un par un — un `.ts` neuf ABSENT = 0 typecheck (ajouter à tsconfig.json).
- Relecteurs : `model:'opus'`, background, ≤3/message ; reverte les mutants (git status propre).

## GATES à chaque commit (baselines flux-lang au sceau C)

`npm run typecheck` (0) + `tsc --noEmit -p tsconfig.worker.json` (0) + `node --disable-warning=
MODULE_TYPELESS_PACKAGE_JSON --test flux/lang/*.test.mjs flux/display/*.test.mjs flux/pack/*.test.mjs`
(**326**) + `node scripts/check-layers.mjs` (**418**, 0 upward) + `npm run build` (vert). Browser :
`npx playwright test tests/chart/chart-flux-indicator.spec.mjs tests/chart/renderchart-golden.spec.mjs
--project=chromium-desktop` (**1+8** flux + **4** golden byte-id ; suite node COMPLÈTE `test:unit` = 7953).

## PROMPT DE REPRISE (coller dans la session fraîche)

Reprise Flux #14b (sorte `color` end-to-end, SOTA). Worktree ISOLÉ <worktree>/m0trading-
fluxlang branche flux-lang, HEAD 29e01b46. CHEMINS ABSOLUS, chat FR code/docs EN, JAMAIS éditer
game-draft. LIS D'ABORD : (1) ce fichier docs/HANDOFF-flux-14b-resume.md INTÉGRALEMENT ; (2)
docs/DESIGN-flux-color.md ; (3) mémoire auto project_flux_lang_impl. #14a est MERGÉ (fini). #14b :
A–F SCELLÉ + C (mix OKLab) DONE, tout dans flux-lang NON mergé. ACTIONS : (1) SCELLER C = 2 CLEAN
consécutives fraîches (la 1re passe a trouvé 1 finding de vecteurs, FIXÉ 29e01b46, streak à zéro ;
prod inchangé donc la reprise devrait CLEAN) ; (2) G = canal `{color:}` plot (§15) + revue 2-CLEAN ; (3) construction
dynamique rgb/hsl (petit add C2 OU nommé — choix owner) ; (4) revue finale arc #14b ; (5) MERGE
flux-lang→game-draft sur GO owner (je m'arrête avant). RÈGLES : revue adversariale Opus background
2-CLEAN d'angles distincts par étape, re-valide après tout fix, fix-now, AUTO-AUDIT « pas de deferred ? »
après chaque passe, goldens review-gated, JAMAIS deploy/push/merge sans GO, commits granulaires FR
via heredoc. Gates : cf. section « GATES » ci-dessus. Rapporte à chaque livrable.
