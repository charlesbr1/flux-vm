# Liquid Layout Engine — couche de présentation/interaction de P-LM

> **Réalise** le contrat de slots de [`DESIGN-flux-app-plane.md §4`](DESIGN-flux-app-plane.md). Ce §4 reste la **SSOT du contrat LOGIQUE** (slots, `contribute/revoke`, `UiTree`, PORT, invariants I-LM1..4, neutralité). Le présent document spécifie la **matière, la profondeur et les interactions** : ce que voit et touche l'utilisateur quand le layout manager devient visible.
>
> Cible roadmap : **phase P-LM** (4ᵉ fondation native), avant Flux. Neutre : sert d'abord les widgets natifs (tf-widgets, drawing-tools, legend, jog-wheel, order book, watchlist), Flux n'est qu'un contributeur de slots ordinaire (le pont `flux-layout-bridge` relève du chantier Flux, hors périmètre P-LM).
>
> **Doctrine display porteuse** (`DESIGN-display.md`, résolue) : UN snapshot de frame immuable pilote chrome SVG ET séries GPU (§10.2 le définit par-cellule) · GPU display-only, CPU/WASM décide · défaut plat = **zéro depth buffer, zéro MSAA** (relief-only, armé au gesture-intent, relâché avec hystérésis) · budget **médiane ≤ 8 ms / p99 ≤ 16 ms** frame TOTALE chart live comprise, ≤ 128 Mo GPU au repos · easings en **forme close** de t (jamais de dt-blend) · **WebGPU obligatoire** (un appareil sans WebGPU voit une chart non supportée — il n'existe **pas** de palier de peau dégradé ; le mode dégradé est « Calme »/solide, décision user 2026-07-05).

---

## Implémentation récupérée

Le moteur hôte TypeScript se trouve dans [`src/layout/`](../src/layout/). Ses modules exposent les descripteurs applicatifs, les slots et les ports, le modèle et le solveur de placement, le montage DOM, le hub multi-fenêtre et le rendu des interactions. Les composants DOM utilisent [`chrome.css`](../src/layout/chrome.css). L’hôte fournit le contenu des panneaux et les surfaces de rendu. Le pont entre les programmes Flux du plan APP et ces interfaces reste à réaliser.

La base récupérée est le tronc intégré `cf910e808`. Elle inclut les derniers changements du moteur générique retrouvés sur les branches suivantes.

- `p7-xwindow` (`09695576e`) apporte le redimensionnement local à la fenêtre et l’annulation par commandes inverses ciblées.
- `liquid-analysis` (`e1f8c3814`) apporte le placement spatial, le premier plan et le maintien des flottants dans la zone accessible, le retour visuel des refus et la politique de verre pilotée par le gouverneur.

Le code de montage de la page d’origine reste dans le dépôt source. Les tests du moteur et de la géométrie spatiale se lancent avec `npm run test:layout`.

---

## 0. Principe directeur

Un pane n'est pas « un rectangle avec des effets ». C'est un objet qui traverse **quatre états de la matière** — SOLIDE, LIQUIDE, FLOTTANT, SPATIAL — chacun choisissant un **substrat de rendu** et un **budget physique** différents ; le détachement multi-fenêtre n'est **pas** un cinquième état mais un **placement** (§13bis : « la fenêtre n'est qu'un attribut de placement ») — le pane détaché vit dans la fenêtre enfant avec son propre FSM à quatre états. Le FSM des états est simultanément le modèle d'UX (sensation de matière/profondeur), le modèle de performance (coût nul au repos), et le modèle d'accessibilité (réduire les animations = forcer l'état solide). Tout le reste du document découle de ce choix.

Deux couches se composent :

- **Couche logique** (`§4` du doc parent) : registre de slots, contributions révocables, `UiTree` déclaratif, PORT par slot, persistance du placement. Neutre, testable node, sans pixel.
- **Couche viscérale** (ce document) : les états de la matière, la peau fluide, la profondeur 3D, les splits, le corner-resize, le détachement. Pilotée par la couche logique, jamais l'inverse.

---

## 1. Les deux régimes de nœuds (fondation non négociable)

L'invariant « **le LM est le seul à toucher le DOM** » (point 3 du contrat de slots) ne peut **pas** tenir littéralement : la chart est montée **impérativement** par `createChart` (elle stampe sa géométrie sur un `<svg>` DOM dont dépendent le crosshair et les drawings), et il en va de même pour `paneView`, `mascot`, `revealStage`. On déclare donc explicitement **deux régimes** :

| Régime | Exemples | Qui peint | Géométrie / live |
|---|---|---|---|
| **Chrome diffable** (UiTree) | chrome du LM (boussole, barres d'onglets, tray de stash, cartes d'erreur, placeholders), panneaux Flux sandboxés, défs natives **simples** (`spacer`, `fit`, `scale-mode`, `drawing-chrome`, `chart-overlays`) | le LM (réconcilie un `UiTree`) | trivial (DOM) |
| **Substrat monté opaque** (îlot) | `chartView` (createChart), `paneView`, canvas 3D, `mascot`, et les défs natives **à interaction riche** (`tf-control`, `rotate-3d`, `drawing-tools`, `drawing-group`, `asset`, `indicators`, `flux-script`, `selection-settings` — pointer-capture, portails `<body>`, machinerie testée) | le contributeur (impératif, monté dans un slot LM keyé) | délégué à un **PORT géométrie** |

Le LM **place et dimensionne** les deux ; il ne **peint** que le chrome diffable. Pour un substrat opaque, il fournit un PORT (`rect()`, `onResize`, `geometry()`) et le contributeur peint dedans. C'est la seule lecture cohérente de I-LM4 (ownership strict) : *le LM possède la disposition ; le substrat possède ses pixels.* **Le régime se choisit par nature de la déf, pas par dogme** (décision user 2026-07-06) : le déclaratif là où il rend le design meilleur (sanitisation, capabilities, diff d'arbres inconnus, moins de code que des strings innerHTML), l'îlot là où vivent pointer-capture/portails/canvas ; une déf peut migrer îlot→UiTree quand ça la simplifie, et la **vraie** réécriture déclarative des défs riches est leur portage **Flux** (roadmap verrouillée), jamais un port vnode intermédiaire.

Conséquence directe : la **capture en texture** (§5.4) est indifférente au régime — elle rejoue les **boxes mesurées du DOM monté**, quel que soit qui l'a peint.

---

## 2. Les états de la matière (le FSM)

```
        SOLIDE          LIQUIDE         FLOTTANT        SPATIAL        [placement : FENÊTRE]
       (docked)      (drag/resize)    (sticky/lift)    (Ctrl+drag /    (détaché — ÉVAPORATION
                                                        appui long)     = transition, §13)
   ┌───────────┐   ┌~~~~~~~~~~~┐    ┌───────────┐    ╔═ ╗ dans la      ┌──────────┐
   │  DOM/SVG  │   │ DOM suit  │    │  DOM +    │    ╚══╝ scène 3D     │ fenêtre  │
   │   net     │   │ +peau GPU │    │ frost     │    quad WebGPU       │  enfant  │
   │ 0 physics │   │ (bande)   │    │ statique  │    profondeur réelle │ FSM local│
   └───────────┘   └~~~~~~~~~~~┘    └───────────┘    occlusion bougies └──────────┘
       repos          interaction      survol/pin     molette/Ctrl      multi-écran
```

**Cycle de vie du PORT (étendu).** Le contrat actuel d'un item (`create / sync / reconcile / dispose`) ne sait pas suspendre un nœud vivant. On l'étend :

```
mount(port)            → SOLIDE
suspend()              → fige le contenu, libère le DOM lourd, garde l'état    (stash/cull ; l'instance WASM d'une pane app se libère ICI, jamais sur onVisible)
serialize() / hydrate()→ sérialise l'état métier pour persistance/détachement
migrateSubstrate(kind) → DOM ↔ texture ↔ quad-3D (le contenu ne le sait pas)
resume()               → SOLIDE (re-monte le DOM, ré-abonne le live)
dispose()              → teardown définitif                                    (fermeture explicite)
```

**Coût nul au repos (I-LM3).** Au repos, *tout état est à 0 frame* : SOLIDE = DOM/SVG net, zéro physique, zéro draw chrome ; un FLOTTANT/épinglé **settlé** = DOM + frost/ombre CSS **statiques** (pas de texture résidente, pas de rAF) ; un SPATIAL **parqué** = un quad texturé re-dessiné **uniquement** quand la scène chart redessine (aucun rAF propre). La texture et le compositeur n'existent qu'entre gesture-intent et settle+hystérésis. Un slot vide = 0 DOM, goldens stables.

**Réduire les animations.** `prefers-reduced-motion` (ou le bouton « Calme », **interrupteur binaire**) = **swap du jeu d'effets vers néant** : pas de capture, pas de physique, snaps instantanés, pas de réfraction, frost aplati en opaque. La couche logique (docking, splits, slots) fonctionne à l'identique ; un seul chemin de code. **Le placement n'est pas un effet** : un pane parqué en SPATIAL **reste en profondeur** sous Calme (géométrie + occlusion conservées ; DOF/ombre/ripple coupés) — un toggle d'a11y n'évacue jamais du layout. **Override par pane** : `alwaysSolid` (ex. order book à données rapides) → son Matter FSM reste SOLIDE-only, indépendamment du bouton « Calme » ; la propriété est portée par le **pane** (`panes{}` §14), elle survit au docking.

---

## 2bis. Machines à états & type-state (le cœur technique, conçu pour TypeScript)

Le moteur est bâti en **TypeScript** ; la robustesse vient d'un statechart typé + du type-state là où il paie.

**Trois machines distinctes — ne JAMAIS les fondre (piège n°1) :**
- **Matter FSM, une par pane** : `SOLIDE ↔ LIQUIDE ↔ FLOTTANT ↔ SPATIAL` (`matter-state.ts`) ; l'**évaporation** (détachement) est une *transition* annulable vers un autre **placement**, pas un état.
- **Gesture FSM, globale** : `idle → press-pending → (tap | drag | resize | lift-spatial | kbd-lift) → dock-preview → settle` (+ `dbl-clic`, + ligne wildcard `pointercancel/blur/hidden/Escape → idle`, effets avortés) (`interaction-controller.ts`) ; elle route ses events vers le pane focalisé. **Slop unique** : le modèle arcade (euclidien, 4 px souris / 8 px tactile par pointerType, `arcade/constants.ts`) avec ses trois gardes (filtre pointerId mono-driveur, check `e.buttons` anti-ghost-grab, comparaison de distances NaN-safe) — le slop Chebyshev 5 px de zone-editor est retiré. Le kbd-lift (roving tabindex) est une ligne de table ; la règle « le pointeur supplante le lift clavier » devient une transition, plus un garde épars.
- **Le layout (arbre de splits + placement + stash) = un STORE de données, PAS une FSM** (`layout-store.ts`, reducer pur, undo-able). Confondre structure et matière = l'erreur classique.

**Statechart maison, typé, ~150 l + `effect-runtime.ts` ~100 l, zéro dépendance** (pas XState — incompatible no-lib ; on en garde les bonnes idées) :

```ts
createMachine({ id, initial, context, states, guards, actions }) → service
service = { state, context, send(event), can(event):boolean, is(state):boolean, subscribe(cb):()=>void }
```

**Sémantique écrite (SCXML run-to-completion) :** un `send()` pendant le traitement d'une transition est mis en **file FIFO interne** et drainé avant notification des abonnés — la ré-entrance synchrone est le cas COMMUN sous « Calme » (settles à durée nulle), pas un cas d'erreur. Les machines sont **plates** — à ce compte d'états (Matter 4 × Gesture ~8), hiérarchie/régions parallèles/history n'apportent rien ; `is(state)` = égalité plate (pas de `matches(path)` : une sémantique de chemin impliquerait une hiérarchie qu'on n'a pas et ne doit pas croître).

- États + events = **unions discriminées**. **Portée honnête de l'exhaustivité compilateur** : le `Record` de table est total **sur les états** (ajouter un état force sa ligne) et les reducers passent par `assertNever` ; la couverture **par event** n'est PAS un fait compilateur (ignorer est légitime) — chaque état porte donc une ligne **wildcard `'*'` explicite** (aucun drop implicite), et des **lints de table** (node, la table est de la data) vérifient : chaque event apparaît dans ≥ 1 ligne non-wildcard, chaque état est atteignable depuis l'initial, chaque cible existe. `can(event)` est **faux** sur une ligne wildcard-ignore.
- Transition = **table pure (data)**, node-testable (I-LM2). Les **effets** (capture, ressorts, fades) sont **déclarés** en entry/exit et **exécutés par `effect-runtime.ts`** : un `AbortController` **par entrée** (recréé à l'entry, avorté à l'exit, au plus un vivant par instance) ; tout callback rAF en file vérifie `signal.aborted` en première ligne ; l'abort GPU est **coopératif à frontière d'étape** (une copie de texture partie n'est pas annulable — on n'`await` jamais une complétion GPU pour transiter). **Continuité des ressources** : les ressources de pane (texture, anneau soft-body) appartiennent à un **set par pane avec hystérésis de relâche** (le patron display §7.3), pas à l'effet — re-saisir mid-settle **réutilise** texture et ressorts (aucun pop, aucune re-capture) ; l'effet avorté ne détruit que ce qu'il possède.
- **Settle = commit-at-release.** La cible d'un settle/throw est résolue en **forme close au pointerup** (§12) et commitée au store ; l'animation rejoint une cible déjà décidée. Jamais « animer puis docker où ça s'arrête » — sinon déterminisme, sémantique hub « settled-only » (§13bis) et undo vacillent. Les états transitoires (`settling`) émettent leur event de fin depuis leur effet (pas de `setTimeout` enterré).
- **Guards réactifs + éviction.** Un état peut déclarer `requires:(ctx)=>boolean` + `onViolate:Event` : le runtime s'abonne aux clés `context-bus` référencées à l'ENTRY, se désabonne à l'EXIT, et auto-envoie `onViolate` à la violation (réactif, jamais du polling ; SOLIDE ne déclare rien → zéro coût au repos). Quatre lignes : SPATIAL requiert `hostChartCell` (cellule chart hôte présente — « 3D active » n'existe plus comme mode sous WebGPU-obligatoire) → `SURFACE_LOST` (remonte en FLOTTANT) ; LIQUIDE/FLOTTANT requièrent `!reducedMotion` → settle immédiat ; tout état de geste requiert `!document.hidden` → cancel.
- **`.can(event)`** : le chrome interroge la machine pour ses affordances (grise « profondeur » si `!can('LIFT_TO_SPATIAL')`) → zéro logique dupliquée.
- **Règle des domiciles de données** : DURABLE → store (pinned, placement, anchorMode — jamais dans un contexte machine) ; AMBIANT → context-bus (`3dActive`, `reducedMotion`, `focusedPane`, `linkGroup`) ; contexte machine = **transitoire d'interaction seul** (downX/downY, pointerId, vélocités). Pas de `snapshot()/restore()` sur le service : l'état machine se **reconstruit du placement du store** à l'hydratation (`initialMatterState(placement)` pure dans `matter-state.ts` — `{cells|floats(+pinned)|spatial|stash} → état settlé initial`) ; les états mid-geste ne se persistent jamais. Un seul SSOT.

**Type-state (là où il paie — et pas ailleurs).** TS n'a pas de move semantics et le LM **préempte** (cull/stash/migrate) : un `MountedPort` détenu par un contributeur est une claim compile-time qui peut devenir fausse au runtime. Donc :
- **Surface contributeur du PORT** = union discriminée + **révocation runtime** comme mécanisme primaire : chaque méthode vérifie un compteur de génération ; lecture (`rect()`/`geometry()`) sur port suspendu/disposé → `PortStateError` déterministe ; les souscriptions sont détachées à la révocation. `UnmountedPort` n'existe **que** côté LM (le contributeur reçoit le port via `mount(port)` — il ne peut pas tenir une référence pré-mount).
- **Type-state compile-time** réservé aux **builders** (étapes requises avant `.build()`) et aux transitions **internes au LM** (écrivain unique).
- **Facades par état** : `SolidPane | LiquidPane | FloatingPane | SpatialPane` — `setDepth(z)` n'existe que sur `SpatialPane`, `pin()` que sur `FloatingPane`. **`match(pane, {solid,liquid,floating,spatial})` est l'UNIQUE pont** : les facades sont **éphémères** (fenêtre de validité = le handler synchrone ; jamais stockées, jamais tenues à travers un `await`), chaque méthode vérifiée-génération (transition entre-temps → no-op/throw déterministe). Pas de type-guards publics autonomes (`isSpatial` — fabrique de narrowing périmé sous transitions async) ; `isDetached()` se lit sur le **placement** du store.
- **Règle anti-friction** : type-state aux bords (builders/LM-interne), **union discriminée au centre** (machine + store). Ne jamais threader un `Pane<S>` générique partout.

Tests du statechart : §22.

---

## 3. Keystone — `UiTree` → DOM, capture = replay mesuré

Le réconciliateur est **single-target** : `UiTree → DOM/SVG`. **Canvas2D n'est pas une cible de réconciliation** — un vnode `{tag, props, children, key}` ne porte aucune géométrie et Canvas2D n'a pas de moteur de layout (flex, text-wrap, tailles intrinsèques) ; le seul moteur de layout du système est le navigateur, sur le DOM monté. La **capture** est donc un module distinct :

```
UiTree (déclaratif) ──► reconcile ──► DOM/SVG (net, accessible)          — l'état de repos, seul target du diff
capture (§5.4)      ──► replay des boxes MESURÉES du DOM monté ──► Canvas2D ──► GPUTexture
                        (getBoundingClientRect + styles calculés + Range.getClientRects par nœud,
                         relevés PENDANT que le DOM est monté — il l'est toujours au pointerdown —
                         puis peinture absolue ; ~250-400 l, fidèle au pixel parce que le navigateur
                         a fait le layout ; capture la VÉRITÉ, y compris l'état mid-geste des widgets)
```

La capture marche sur **n'importe quel sous-arbre monté** — chrome diffable ET îlots (§1) — sans `html2canvas`, sans taint de polices. Sa fidélité est un **contrat** : un **lint de sous-ensemble de styles capturables** (le painter déclare ce qu'il sait peindre ; un style hors-set dans le chrome du LM = erreur de build) + des goldens SSIM capture-vs-screenshot (§22). Le rendu texte Canvas2D étant per-plateforme, les goldens de capture sont **à tolérance par machine** (doctrine display §4), jamais byte-identiques cross-OS.

**Le réconciliateur (`reconciler.ts`)** — diff de vnodes **keyés**, DOM-only, ~300-500 l honnêtes (le « ~150 l double-cible » était 3-4× optimiste) :
- Contrat vnode : `{tag, props, children:(VNode|string)[], key}` + patch de nœuds texte ; `props.on` = events **délégués** à la racine du pane pour les vnodes LM (liste fermée de types ; `focusin/focusout`, pas `focus/blur`) ; **feuilles îlot** `{kind:'island', mount, unmount}` (le LM crée le slot keyé, l'îlot se monte dedans ; ses events et portails restent directs — un panneau portalé sur `<body>` ne bulle pas par la racine, il est **exempt** de la délégation et **exclu de la capture** : les popups se ferment au grab) ; namespace SVG par sous-arbre (icônes).
- **Identité** : chaque entrée de slot porte un **uid persistant** (les entrées `wos-zones` n'en ont pas ; `drawing-group` est répétable — sans uid le diff keyé des répétables est indéfini ; migration §14).
- Reorder = key-map + `insertBefore` (le LIS minimal-move est sur-dimensionné à 2-8 entrées par zone — rejet écrit) ; style d'implémentation le plus proche du `reflect()` maison : parts à la lit-html. **Aucun diff dans la boucle de frame** (le diff est piloté par les commits du store/context-bus, jamais par rAF).
- **De-risk** : prouvé sur le chrome LM réel du palier 2 (boussole + barre d'onglets) + 1 déf simple portée (`scale-mode`) avant tout déroulé.

**Ce que le déclaratif couvre** (décision user 2026-07-06, « deux régimes par nature ») : tout le chrome possédé par le LM, les panneaux Flux (obligatoire — sanitisation/capabilities), et les défs natives simples (`spacer`, `fit`, `scale-mode`, `drawing-chrome`, `chart-overlays` — moins de code que leurs strings innerHTML). Les défs riches restent des îlots (§1) **sans perte de capacité produit** (dockables/flottables/capturables à l'identique) ; leur forme déclarative finale est leur portage **Flux**.

---

## 4. Découpage en modules

> **Implémenté en TypeScript dans `src/layout/`** (la restructure pro+TS établit `src/` + la frontière chart-lib). Les noms sont **illustratifs** ; extension réelle `.ts` (et `.wgsl`). API statechart/type-state/réconciliateur = §2bis/§3.

```
LOGIQUE (réalise §4 du doc parent — neutre, sans Flux)
├─ slots.ts            SSOT registre de slots NOMMÉS (régions du contrat parent ; généralise zones.ts)
├─ layout-model.ts     état réactif EN MÉMOIRE : placement, taille, z-order, depth, tabs, split-tree — porte I-LM1 (fold sériel épinglé)
├─ layout-store.ts     reducer pur sérialise/restaure le schéma (§14) + historique undo + stash (§12bis) ; commandes AUTO-CONTENUES (§12bis)
├─ layout-manager.ts   orchestrateur : contribute/revoke/query, reconcile UiTree→DOM, boucle réactive unique
├─ reconciler.ts       diff UiTree → DOM keyé, single-target (§3)
├─ capture-replay.ts   le painter de capture : boxes mesurées → Canvas2D (§3/§5.4) + lint de styles capturables
├─ context-bus.ts      contexte observable (when:) — généralise le fan-out dataChanged/rendered de chart-controls.ts (2 events aujourd'hui → clés typées)
└─ ports.ts            PORT par slot (set canonique ci-dessous) ; révocation par génération (§2bis)

GÉOMÉTRIE (pur, node-testable — I-LM2)
├─ layout-solver.ts    rects docked/stack — bords device-px par sommes préfixes SÉRIELLES (§10.1) ; le stack chart-interne préserve I-LM1 (chart/panes.ts absorbé en slot pane.below[*])
└─ split-tree.ts       arbre de splits N-AIRE (§10.1) : branches {weight,node}[], orientation par parité de profondeur, mins, canonicalisation, insertion/fermeture, templates (§12bis)

INTERACTION (leçons tap-vs-drag arcade + pattern pointer-capture bindSplitter)
├─ interaction-controller.ts  Gesture FSM pointeur/clavier (§2bis) : slop arcade, hit-test bord/coin/header sur GÉOMÉTRIE SETTLÉE, Ctrl/appui-long→spatial, dbl-clic, kbd-lift
├─ resize-controller.ts       8 poignées (4 bords + 4 coins) + header (pointer-capture+CSS-var+clamp+persist)
├─ drag-controller.ts         drag + résolution drop déterministe (boussole §12) + snap par zones (§12bis) + throw commit-at-release
├─ resize-scheduler.ts        UN SEUL ordonnanceur de resize (le LM possède le tick) — anti bug multi-ResizeObserver (documenté editor.ts:3955)
└─ detach-controller.ts       pop-out fenêtre, hub (§13bis), drag-back (§13)

MATIÈRE (CPU, zéro coût au repos)
├─ matter-state.ts     le Matter FSM 4 états + initialMatterState(placement) (§2bis)
├─ effect-runtime.ts   exécution/annulation des effets + sets de ressources par pane à hystérésis (§2bis)
├─ soft-body.ts        solveur masse-ressort de périmètre à pas fixe + settle forme close (§5.1, ~250-300 l)
├─ ripple-field.ts     impulsion frame-only sur les anneaux des panes traversés (§6)
└─ quality-manager.ts  gouverneur à hystérésis du budget frame D4 (§16.1)

SUBSTRATS DE RENDU
├─ substrate-dom.ts    UiTree → DOM/SVG (net, accessible) — l'état de repos
├─ substrate-texture.ts  capture-replay → Canvas2D → GPUTexture (copyExternalImageToTexture, premultiplied/srgb, pool §16) ; sert aussi les vignettes (§14.1)
├─ chrome-compositor.ts  2ᵉ famille de messages sur le RENDER WORKER de la chart (même GPUDevice — §16) : peau, ombres, réfraction ; armé à l'interaction, single-sample, sans depth
└─ skin-renderer.ts    frontière/ménisque/highlight : chemin WGSL UNIQUE (§5.2 — le palier LITE est supprimé, décision user 2026-07-06)

CHART (le cas spécial : scène WebGPU + base SVG)
├─ chart-view.ts       une VUE dans le moteur chart (chartCoords/caméra/scaleMode/indicateurs propres) — sur la base multi-instance LIVRÉE (§10.3)
└─ chart-split-controller.ts  N ChartViews → liste de cellules du snapshot de frame (§10.2) ; le pass unique itère ENGINE-SIDE

EXTENSION chart-3d/ (mode spatial)
├─ shaders/panequad.wgsl   quad texturé (biseau, mip, frost bande) ; existe dans LES DEUX familles de pipelines (plat sans-depth / relief — §7) ; bind group dédié (réutilise le layout fire : uniform+texture+sampler)
└─ (β=0 : tri peintre exact ; β>0 : depth de la classe relief déjà armée — §7)

TRANSVERSAL
└─ a11y-layout.ts      docking clavier (roving tabindex de zone-editor), reduced-motion, catalogue d'annonces SR (§17), focus/z-order
```

**`layout-model` vs `layout-store`** (frontière nette) : `layout-model.ts` = l'**état réactif en mémoire** (la boucle unique le lit/écrit, le z-order y vit) ; `layout-store.ts` = le **reducer pur** qui sérialise/désérialise ce modèle (§14), tient l'**historique undo** et le **stash** (§12bis). Une transition d'UI = une commande sur le store → modèle muté → rendu. Toute lecture de « placement/depth/tabs/split-tree/stash » passe par cette paire (jamais deux sources).

**`context-bus.ts`** : un contexte **observable** (clés : `asset`, `tf`, `focusedPane`, `hostChartCell`, `reducedMotion`, `linkGroup`, `visibility`…) qui généralise le fan-out `dataChanged`/`rendered` de `chart-controls.ts`. Les **guards** des machines et les **contributions conditionnelles** (`when:`) le lisent ; un changement de clé re-évalue les abonnés (boucle réactive unique).

**PORT — set canonique** (identique côté `ports.ts`, §15.1, §2bis) :
`rect()` · `onResize(cb)` · `onVisible(cb)` · `requestFocus()` · `geometry()` (= le **snapshot de frame par-cellule** §10.2, dont les `CHART_GEOMETRY_FIELDS` sont le sous-ensemble hérité, étendu de `paneH` et `scaleMode` — §15) · `safeArea():{top,right,bottom,left}` (insets par bord, §15.1) · `obstacles():Rect[]` · `onLayoutChange(cb)` · `notifyPaint()` (le substrat opaque signale « j'ai repeint » — le détecteur de re-capture, §5.4) · cycle de vie `mount/suspend/resume/dispose` · `serialize()/hydrate()` · `migrateSubstrate(kind)` · `onStateChange(cb)`. *(`setDepth`/`pin` ne sont PAS sur le PORT générique — opérations des facades `SpatialPane`/`FloatingPane`, §2bis. L'instance WASM d'une pane app suit `suspend()/resume()`, jamais `onVisible` — un pane simplement occulté ne détruit pas son module.)*

**Terminologie** (uniforme) : **pane** = l'objet-matière (contenu) ; **slot** = une région NOMMÉE du registre `slots.ts` ; **zone** = une région d'un template de grille (§12bis) ; **cellule** = une feuille de l'arbre de splits qui héberge un groupe d'onglets (§10.1). Les templates affectent des panes à des **cellules**, pas aux slots nommés.

**Réutilisé (pattern, pas fichier)** : `chart-ui/zones.ts`+`zone-host.ts`+`chart-controls.ts` — régions + montage par slot + boucle réactive unique + **isolation d'erreur par item** (généralisée §17) ; ce qui survit de `zone-host` est le **contrat** (`sync/reconcile/isInteracting` fan-out, rôle toolbar/aria-orientation), pas son render wipe-and-recreate que le diff remplace. `zone-editor.ts` — le modèle d'interaction WYSIWYG (drag, popover, roving-tabindex, lift/Arrow/drop) est repris ; **son chemin de save meurt** (il écrit `wos-zones`, la SSOT que §14 retire — deux sources de vérité sinon). `toolbar-items.ts` (13 défs : 8 îlots + 5 portées UiTree — §1/§3), `tf-widget-registry.ts` (**4 styles** : slider/gauge/rings/wheel), `item-preview.ts`+`schema-form.ts` (previews inertes + formulaires — schémas réutilisés tels quels). Le **pattern** pointer-capture de `editor.ts:bindSplitter` (:3909). `chart/panes.ts` (absorbé en slot `pane.below[*]`, I-LM1 préservé). `chartCoords()` + `CHART_GEOMETRY_FIELDS` (`chart-render/geometry.ts:273`) — le contrat de projection stable que le snapshot §10.2 étend.
---

## 5. Effet fluide — déformer la *matière*, jamais la *lecture*

Décision cardinale (raffinée, user 2026-07-06) : **on ne déforme jamais les GLYPHES ni les widgets** — texte, prix, bougies, contrôles gardent des boîtes **rigides**, axis-aligned, nettes. Mais **l'espace vide du pane est de la matière** : le fond/matériau entre les boîtes s'étire et se compresse avec le champ (un coin saisi comprime ses espaces), et les boîtes de contenu **se DÉPLACENT rigidement** avec lui — translation échantillonnée du champ à leur ancre, amplitude clampée pairwise pour que deux boîtes ne se chevauchent jamais. La matière bouge, la lecture jamais — c'est ce qui sépare un effet crédible d'un gadget illisible. Critique en trading. Deux **modes de composition**, un seul shader de peau (§5.2) : **mode live** (le défaut LIQUIDE/FLOTTANT — le contenu est du DOM vivant qui suit en `transform` rigide global ; en étirement, les enfants top-level peuvent recevoir une **translation rigide par-widget** du même champ — ≤ ~40 écritures de style/frame, borné ; la peau GPU dessine la **bande** de bord + le matériau par-dessus/dessous) et **mode capturé** (SPATIAL + vignettes — le contenu est composé **par boîtes mesurées**, chaque boîte un quad rigide translaté, le matériau déformable entre elles).

### 5.1 Solveur soft-body (`soft-body.ts`)

Anneau de N points (16-32) sur le périmètre du rounded-rect, chacun ancré par ressort à `rest[i]` = le **rect cible courant** (mis à jour quand le pane redimensionne, §9) + tension de surface entre voisins. **Contrat d'intégration (D6 — indépendance au frame-rate)** :

- **Pas fixe** `h = 1/120 s` via accumulateur (« Fix Your Timestep », Fiedler) ; **max 4 sous-pas par rAF** (le reste est jeté — garde anti-spirale-de-mort, un hitch de capture ne détonne pas la trajectoire) ; état rendu = `lerp(prev, curr, acc/h)` **sauf les sommets pinnés**, rendus à la cible pointeur brute (préserve le « 1:1 sous la main »).
- Intégrateur semi-implicite avec amortissement **exponentiel** `v *= exp(−c·h)` (jamais `(1 − c·h)`, qui devient négatif dès `c·h > 1`) ; **enveloppe de stabilité assertée** en test : `ω·h < 0,5` (raideur), paramètres exposés en **ω/ζ par type de pane** (pulsation/amortissement — pas le triplet redondant k/c/m ; seule une preset-map par kind est publique).
- **Pins durs à vitesse gérée** : un sommet saisi a `w=0` (masse infinie), position = `pointeur + (rest[g] − rest[anchor])`, **vitesse imposée = vitesse du pointeur** (estimée fenêtre glissante) — au release, la vitesse héritée est réelle, jamais l'accumulation périmée des forces sous le pin ; le terme `drive[]` disparaît (un seul mécanisme d'entraînement : le pin).
- **Clamp de déplacement par sous-pas** `|Δp| ≤ r_corner/2` — l'anneau ne peut pas se replier/s'auto-intersecter sous un drag violent (le SDF §5.2 resterait sinon inversible).

**Phase split — le levier n°1** : l'anneau n'est **simulé que saisi**. Au `pointerup`, on échantillonne `(p[i], v[i])` et chaque sommet bascule sur l'**oscillateur amorti en forme close** `x(t)` vers `rest[i]` (classe react-spring/UIKit ; offsets de phase radiaux optionnels pour la saveur onde-voyageuse et le splash de dock §12). Déterministe, golden-pinnable (D6), et **finit bit-exact sur `rest[]`** → le crossfade texture→DOM du settle ne peut pas popper. Coût : 32 pts × 2 sous-pas × ~15 flops ≈ négligeable ; la frontière upload = les 32 points (256 o/frame), pas de tessellation CPU.

### 5.2 Rendu de la peau (`skin-renderer.ts`) — chemin WGSL unique

*(Le palier LITE SVG est **supprimé** — décision user 2026-07-06 : WebGPU est obligatoire (D9), son audience n'existait plus, `feDisplacementMap` rasterisait 4-16 ms CPU main-thread ET déformait le texte. Le mode dégradé est « Calme »/solide + frost CSS statique §5.5 — ce n'est pas un second renderer.)*

**Formulation du champ (le cœur, enfin réel)** : « une SDF rounded-rect évaluée depuis les p[i] » n'existe pas en forme close pour un anneau déformé. La peau est un **champ de distance à porteuse** :
- **LA formulation (GELÉE) — SDF de base + déplacement 1D** : le CPU packe `δ[i] = (p[i] − rest[i])·n̂` (+ courbure `κ[i]`) dans un ring de 32 floats (128 o/frame) ; le fragment évalue `d(x) = sdRoundBox(x, rect, r) − δ(t(x))` où `t` = paramètre périmétrique du plus-proche-point. **Lookup du ring : Catmull-Rom 4 taps PAR DÉFAUT** (propreté absolue — résidu de facettes un ordre sous le perceptible) ; **repli gouverné : linéaire 2 taps** (sub-perceptuel prouvé sous la rampe d'AA — un repli sûr sous pression de budget, jamais en-dessous ; c'est le pattern grade/gouverneur de §16, pas une option de build). Champ **intérieur complet** pour ~15-23 ALU/fragment ; exact au 1er ordre pour de petites déformations — exactement le régime « peau ». **Deux extensions adaptatives SCELLÉES couvrent les régimes extrêmes où le 1D cesse d'être une distance** : CORNER-2D (les coins quand |δ| ~ rayon — champ exact par fenêtres de polyligne densifiée, contrat = DESIGN-corner-2d-impl.md, scellé 12 passes) et FOLD-FIELD (le pli quand max|δ| ~ min(ih)/2 — polyligne fermée du contour entier, winding non-zéro, contrat = DESIGN-fold-field.md, scellé 8 passes). Les deux sont dormantes au repos (masques planFrame, coût zéro hors régime). L'AA du rim porte le plancher `aa = max(fwidth(d), 1)` — le fwidth s'effondre aux selles du champ (naissance de ménisque §12) et y ferait naître les ponts « durs ».
- L'alternative capsules-smin (`smin_i(sdSegment)`) a été **écartée** par l'arbitrage du skin-lab : facettes au-delà de la barre et coût au-delà de ×2 — le champ déplacé ci-dessus gagne sur les deux axes (protocole et chiffres : `docs/SKIN-LAB-REPORT.md`).

**Ce que le champ débloque** (la raison du choix) : **rim/ménisque** = bande de la même valeur de distance (`smoothstep` sur `d`), éclaircissement type Fresnel le long de `∇d`, **spéculaire** où `κ` est forte — cinq lignes de shader, pas des humeurs ; **lensing classe Liquid-Glass** = offset de réfraction ∝ `∇d` (la recette de référence du matériau) ; **ombre de contact analytique** (§6) dans le même draw ; **fusion de gouttes §12** = `smin(d_A, d_B, k)` — une ligne, inécrivable sous une SDF-spline floue ; **gutter liquide §10.2 et boussole §12** = la même famille de shaders-bande. Un seul shader sert peau + ombre + ripple + gutter + merge — le budget se consolide.

**Grade-1 auto-frost = lensing bande + espace vide déformable.** La fenêtre de distorsion `w(d)` porte la bande de bord ; à l'**intérieur**, le **matériau** (fond de verre, séparateurs, zones vides — dessiné procéduralement par le shader de peau, pas capturé) se déforme librement avec le champ, et le **contenu capturé** se compose **par boîtes mesurées** (la capture §5.4 les connaît déjà) : chaque boîte = un quad rigide translaté de `δ(ancre)` — **les UV internes d'une boîte ne sont JAMAIS déplacés** (glyphes pixel-rigides ; invariant testé H3), clamp pairwise anti-chevauchement calculé au moment-capture. (L'ancienne lecture « distordre les UV de la propre texture » entière déformait le texte — supprimée ; l'exclusion uniforme de tout l'intérieur était, elle, trop large — l'espace vide est de la matière, décision user 2026-07-06.)

**Surface du compositeur** : single-sample, **sans depth** — arêtes = AA analytique de couverture (fwidth, premultiplied), ordre peintre par la pile z §6 — doctrine display §7.2/§7.3 ; ne JAMAIS hériter le pattern toujours-MSAA×4+depth de `surface.ts` (état pré-D3). Espace couleur : on blende dans le srgb non-linéaire du canvas, comme tout le site — dit une fois, clos.

**SKIN LAB — 5 harnais jetables (`_harness_*.html`), à passer AVANT de geler §5/§7** :
| Harnais | Mesure | Barre |
|---|---|---|
| H1 field shoot-out (déplacement vs capsules-smin) | ms/pane @1440p mid-GPU, facettes à 32 pts, stabilité coin à δ=bande | ≤ 0,3 ms/pane, zéro facette |
| H2 smin merge (pont de ménisque) | onset, continuité, coût | onset ≤ 2×bande, aucun pop, ≤ 0,05 ms |
| H3 lensing + rigidité des glyphes | pixel-diff PAR BOÎTE après recalage de sa translation ; chevauchement de boîtes | = 0 dans chaque boîte ; 0 chevauchement |
| H4 backdrop sur chart live : CSS backdrop-filter vs dual-Kawase compositeur | ms navigateur vs ms budget, à 100 ticks/s | tient D4 (§16) |
| H5 occlusion spatiale (tri peintre β=0 vs depth β>0) | parité d'image + coût | image identique, 0 octet à β=0 |

### 5.3 Réfraction — deux grades, modèle d'échantillonnage honnête

Ce qu'un pane grade-2 peut « voir derrière lui » dépend de QUI possède les pixels du dessous — le tableau remplace le mythe « pré-pass du dessous, 2 passes / 2 submits » (réfuté par le POST-pass livré, `renderer.ts:171-209` : écrire-texture-puis-échantillonner tient en DEUX passes UN submit) :

| Grade | Mécanique | Coût | Usage |
|---|---|---|---|
| **1 — auto-frost bande** (défaut) | lensing bande-limité de la **propre** texture/bande du pane (§5.2) | single-pass, ALU-cheap | tous les panes en interaction |
| **2a — backdrop DOM** | **CSS `backdrop-filter`** sur le cadre de verre (le navigateur composite à travers canvas+DOM — la seule voie qui voit le DOM) | hors boucle JS, DANS le budget GPU (§16) | flottants au focus sur fond mixte |
| **2b — backdrop GPU (réfraction/blur WGSL)** | le compositeur peint déjà les panes back-to-front dans une **texture d'accumulation** (patron POST livré) : un pane 2b échantillonne un instantané `copyTextureToTexture` du dessous-déjà-peint (~0,15 ms/couche de chevauchement @1440p) + **UN blur dual-Kawase partagé** (Kawase 2003 / Bjørge ARM 2015 ; demi-résolution, ~0,2-0,5 ms, partagé par tous les panes 2b non-chevauchants) ; la **chart** sous le verre passe par la **redirection offscreen au gesture-intent** (elle rend vers une texture + blit swapchain — le POST-pass exact ; même GPUDevice, même worker §16) | ~0,5-0,8 ms TOTAL, **un submit** | réfraction vraie sur le(s) pane(s) **focus** |

Ce que 2b ne verra **jamais** : le DOM composité par la page (approximation nommée : le frost 2a le couvre). Le cap « 2-4 panes focus » **reste** — hiérarchie visuelle produit (verrouillée), plus une contrainte perf ; le repli sous pression = grade-1 (gouverneur §16.1, chevauchement ≥ 3 ⇒ repli).

### 5.4 Le handoff *rasterize-on-interaction* (le secret perf, corrigé du slop réel)

Le slop est une **distance** (4/8 px, pas ~100 ms) : un flick le traverse en 3-27 ms — « capture pas prête au drag-confirm » est le cas **NORMAL**, pas l'exception. Le flux :

```
pointerdown ─► armer le compositeur + LANCER la capture (annulable ; un tap l'avorte)
slop franchi ─► drag confirmé : le CONTENU suit en DOM VIVANT (transform rigide — la règle
               live-pane généralisée à TOUS les panes) ; anneau SDF non distordu dès la frame 1
capture posée ─► la bande de rim/auto-frost fonde en douceur (le verre « prend »)
… frame loop : ressorts (pas fixe §5.1) ─► upload 32 pts ─► draw peau (bande) par-dessus le DOM
pointerup   ─► settle forme close (§5.1) finit bit-exact sur rest[] ─► fondu bande out
            ─► texture au pool (hystérésis §16) ; le DOM n'a jamais quitté l'écran
```

- **Un seul régime de contenu** : LIQUIDE/FLOTTANT = DOM-follow toujours (les prix tickent, la peau seule se déforme) — le régime « contenu FIGÉ en texture » n'existe **qu'en SPATIAL** (où le quad est la seule réalité), avec badge « live » si le budget de re-capture sature (§7). Moins de chemins, a11y triviale (§17), zéro copie par frame en drag.
- **Re-capture** : uniquement les panes dont le contenu a changé — détecteur = **commit du réconciliateur** (chrome diffable : le LM peint, donc il SAIT) ou **`port.notifyPaint()`** (substrat opaque : son propre render loop l'appelle — mode3d a déjà les call-sites renderFull/redrawCamera). `MutationObserver` est **rejeté** (bruit non-visuel — geometry.ts stampe des dataset par render —, aveugle aux paints canvas, tempêtes de microtâches à 100 ticks/s). Jamais `getImageData` (readback sync 5-20 ms) : `copyExternalImageToTexture` prend le canvas, `ImageBitmap` seulement pour le saut de thread.
- **Invalidation** : DPR/thème/resize-pendant-drag ⇒ stretch de la texture courante (la bande absorbe) + re-capture au checkpoint (gouverneur §16.1 : seulement si la dernière frame < 0,6 × budget).

### 5.5 Frost docké (statique) vs peau liquide (interactive)

Le **look retenu** = verre dépoli translucide + léger blur sur **cadres + coutures (gutter)**, dockés + flottants + spatiaux. Deux mécaniques, et une **règle conditionnelle** (l'ancien « peint une fois » était auto-contredit par §16 : `backdrop-filter` re-filtre à chaque frame où son backdrop est endommagé — une chart live dessous = re-blur à la cadence chart) :
- **Fond STATIQUE prouvé par le LM** (gutters/cadres dockés sur fond de page) → `backdrop-filter` CSS : là, « peint une fois » est vrai (compositing piloté par le damage).
- **Chevauche un canvas LIVE** (flottant épinglé sur la chart) → **frost cuit non-échantillonnant** par défaut (matériau une-fois, rafraîchi aux moments-matière : settle, resize — visuellement identique sur thème sombre à 6-16 px de cadre) ; le vrai backdrop-échantillonné (2a/2b) **au focus/geste seulement** [AMENDÉ, ruling owner 2026-07-30 : échantillonné pour TOUT flottant sur live tant que le gouverneur l'autorise — le rung ≥ 1 re-cuit tout au recompute settled], compté au budget (harnais H4, mesure mono-vitre).

Le frost va sur les **cadres de conteneurs**, pas chaque micro-bouton. **Jamais sur le contenu** (translucide sur les bougies = flou au dézoom, banni). « Calme » aplatit en opaque.

### 5.6 Le sandwich de surfaces & le routage pointeur

*(Nouveau — le z-model était non spécifié. Référencé par §6, §12, §16, §17.)* Bandes de z, du fond vers l'avant — l'ordre par-cellule adopte display §2.3 (le z-4-au-dessus-du-SVG de mode3d actuel est l'état ANCIEN à migrer) :

| Bande | Couche | pointer-events | Notes |
|---|---|---|---|
| Z0 | fond de page | — | |
| Z10 | cellules dockées : **canvas GPU chart → chrome SVG (crosshair/drawings) → HUD local** | SVG : oui (hit-test main-thread) ; canvas : `none` | ordre interne par-cellule display §2.3 |
| Z20 | gutters/coutures (chrome SVG/CSS — veines §11bis, splitters) | splitters : oui ; veines : `none` | |
| Z30+k | flottants (DOM ; au repos = frost/ombre CSS statiques) | oui | pile z-order §6 |
| Z40 | **canvas chrome-compositeur** (peau/effets, armé au geste) | **`none`, toujours** | ne mange JAMAIS un pointeur |
| Z50 | boussole de drop, aperçus, proxys de drag | `none` (visuels purs) | |
| Z60 | popups/portails (`<body>` — flyouts, combos) | oui | fermés au grab, exclus de capture |

**8 règles de routage** : (1) le hit-test de drag/drop tourne en **JS sur les rects SETTLÉS du store** (jamais `elementFromPoint`, jamais les rects animés d'aperçu — boucle de rétroaction sinon, §12) ; (2) `setPointerCapture` sur la poignée/header saisi (pattern bindSplitter) — les events continuent de couler quel que soit ce que le DOM devient dessous ; le contenu mid-drag reste `visibility:visible` (DOM-follow §5.4), le header reste du DOM vivant ; (3) le compositeur est `pointer-events:none` inconditionnel ; (4) pendant un drag, les couches sous le pane porté passent `pointer-events:none` SAUF pour le hit-test JS (qui n'en dépend pas) ; (5) wheel pendant drag = ignoré (pas de zoom chart sous un pane porté) ; (6) crosshair sous un flottant : la cellule chart reste survolable là où elle n'est PAS couverte (le flottant capture au-dessus de lui — modèle d'empilement simple §6) ; (7) `pointercancel/blur/visibilitychange` ⇒ ligne wildcard Gesture (§2bis) — settle immédiat commit-at-release ; (8) l'appui long tactile (400 ms) est désambiguïsé du scroll par le slop tactile 8 px AVANT le timer (un mouvement > slop annule le candidat long-press).

---

## 6. Profondeur & layering

`zones.ts` est un modèle **ordonné-plat par zone** — zéro z-index, zéro « bring to front ». On ajoute :

- **Pile de z-order** (`layout-model.ts`) : ordre de profondeur des flottants, focus-follows-click, bring-to-front au grab, **retour de focus** à la fermeture (généralise le `returnFocus` de `zone-editor.ts`). Les flottants se placent **librement au pixel** + **aimantation douce** aux bords/voisins (distincte des rails magnétiques opt-in du §21).
- **Priorité flottant-sur-chart** : **z-order simple** — le flottant est au-dessus, la chart **esquive** (légende/labels se replacent ; le plot s'insère par le haut via safe-area §15.1). Aucun chrome ne « perce » à travers les flottants.
- **Ombre de contact — analytique, dans le draw de peau** : la formule fermée du rounded-rect flouté (Evan Wallace, recette Figma — erf séparable) évaluée dans le même quad de peau élargi de `(offset + 3σ)` ; offset/σ croissent avec la hauteur Z (physiquement correct). **Zéro passe de blur, zéro texture** — et l'ombre **suit la déformation soft-body** via le terme SDF (`alpha = 1 − smoothstep` sur `d` élargi), ce qu'un sprite pré-flouté ne peut pas. Au repos (flottant settlé) : la même forme en `box-shadow`/SVG statique (0 frame).
- **Réfraction** : §5.3 (grade-1 par défaut, 2a/2b sur le focus).
- **Creux/onde sur les panes traversés** (`ripple-field.ts` — ON subtil, verrouillé ; périmètre « tous les panes traversés », décision user 2026-07-06) : **frame-only** — le pane dessous ne migre JAMAIS de substrat (zéro capture) ; son **anneau de cadre 32 pts** reçoit l'impulsion radiale par le même solveur (bande de rim qui ondule dans le pass compositeur déjà armé) + **dépression rigide** subtile (1-2 px, transform CSS, sans warp de contenu). ~0,1 ms/pane traversé ; « Calme » coupe.

---

## 7. Mode spatial — `Ctrl+Drag` / appui long (le joyau)

Le pane **quitte l'écran et entre dans la scène WebGPU de sa cellule chart hôte**. Unique **franchissement contrôlé** de la frontière chrome↔canvas, explicite et réversible : **`Ctrl+drag`** (souris) ou **appui long header ~400 ms** (tactile) ; retour par double-clic.

1. Le pane est déjà capturé (§5.4 — la capture du pointerdown précède le lift) ; en spatial il devient un **quad texturé** (`panequad.wgsl`), **mips générés à la capture** (WebGPU n'a pas d'auto-mipmap : une passe de downsample explicite, au moment-capture, jamais par frame).
2. Position monde (CSS-px, l'espace des bougies) = `(x_écran, y_écran, z)`, `z = depthMap(distance_drag)` clampé `±cam.zLim` (la caméra **expose** `zLim = 0,6·d` mais ne l'impose pas — le panequad clampe lui-même ; vérifié `camera.ts:108`).
3. **On réutilise la caméra de la cellule hôte** (`makeCamera`, `M = O·P·R·T`) : mêmes perspective/parallaxe que les bougies ; quand la chart tourne, le pane tourne avec la scène.
4. **Occlusion — deux régimes, zéro classe de ressource nouvelle** (résout la friction avec display §7.2/§7.3) :
   - **β=0 (le repos, ~99 % du temps)** : tout quad spatial est un **plan parallèle à l'écran à profondeur œil `zR` constante** (billboard viewport-anchored par construction ; chart-anchored non incliné aussi). Un **tri peintre strict back-to-front par `zR`** (N ≤ 8, trivial) produit l'**image exacte** du depth-test pour **0 octet** — bougies plates à z=0 entre les quads derrière/devant. Le panequad tourne dans la **famille de pipelines du défaut plat** (sans depth, sans MSAA, AA de couverture).
   - **β>0** : l'interpénétration par pixel redevient possible (prismes 3D) — précisément quand la **classe relief** (depth+MSAA, gesture-intent, hystérésis) est déjà armée par le tilt. Le panequad y tourne dans la famille relief (`depthWriteEnabled:false`, blend premultiplied, dessiné après les opaques, `depthCompare:'less'`).
   - Le multisample du pipeline **égale la config courante du pass** (paramètre de build par famille — `buildPipelines(device, format, sampleCount, depthFormat)` est déjà paramétré ainsi) ; l'ancienne contrainte « doit déclarer count:4 (l'attachment est à 4, cf. surface.ts) » décrivait l'état pré-D3 et disparaît. **Soulever un pane n'alloue rien** ; un pane **parqué au repos ne coûte que sa texture** (~9,6 Mo à 800×600@2, 2 niveaux de mip) — le budget ≤ 128 Mo au repos tient.
5. **Bind group dédié** : le layout partagé n'a qu'un uniform dynamic-offset — `panequad` réutilise le **layout fire** existant (uniform + `texture_2d` + sampler).

**Pane live en spatial** : le quad est la seule réalité → re-capture **par rects sales** : le diff du réconciliateur (ou `notifyPaint`) fournit les bboxes modifiées → `copyExternalImageToTexture(origin/extent)` sous le contrat texture rangé display §14 D4 (sub-write si < 50 % sale en < 10 rects, sinon full) — ~2 Mo/s au lieu des ~460 Mo/s d'une re-capture naïve plein-pane ; cadence plafonnée par le gouverneur §16.1 ; budget saturé → snapshot + **badge « live »** (un prix n'est jamais figé en silence).

**`depthMap()`** : `z = clamp(drag_px · k, −zLim, +zLim)`, `k` tel que ~300 px atteignent le clamp ; easing optionnel (forme close, D6).

**Plancher de lisibilité (impératif trading)** : critère **UNIQUE avec hystérésis** — proxy quand l'**axe mineur projeté** < 0,5 × taille de repos (subsume distance ET inclinaison : cos 55° ≈ 0,57), retour plein > 0,6 — l'échelle d'impostors classique (billboards/impostors RTR ; Cesium en prior art livré). Sous le plancher : **snap** sur un plan (HUD/médian/arrière), **billboardé**, ou **proxy** (titre + sparkline). **Depth-of-field des lointains — borné par la lisibilité (décision user 2026-07-11)** : biais de mip par pane (`textureSampleBias ∝ |zR|`, **clampé ≤ +1,0 niveau**) + légère atténuation alpha. Le contenu d'un pane enfoncé reste **net et lisible** : au-dessus du plancher de lisibilité, le voile ne dépasse jamais UN cran de mip (le rapetissement perspectif + le filtrage trilinéaire portent déjà l'essentiel du réalisme — le bias n'est qu'un soupçon d'atmosphère, jamais un flou de texte) ; le pane **focalisé/survolé rend à bias 0** (netteté exacte) ; sous le plancher, c'est le **proxy** (titre + sparkline) qui remplace le contenu — on ne montre JAMAIS du texte flouté. Le look reste verrouillé : **0 passe de blur**, pas de ligne au gouverneur.

**Pré-requis** : un **device WebGPU** (sinon la chart elle-même est non supportée — D9) + une **cellule chart hôte** (le pane lève DANS la scène de sa cellule, ride sa caméra, son region()/scissor et son tri ; le guard `.can('LIFT_TO_SPATIAL')` grise l'affordance sans cellule hôte). « La 3D active » comme mode n'existe plus.

### 7.1 Ancrage d'un pane spatial : viewport vs chart (toggle par pane)

| | **Ancré viewport** (défaut) | **Ancré chart** (data-pinned) |
|---|---|---|
| Scroll / pan | planté à l'écran (bougies défilent derrière, occlusion par zR) | défile avec sa bougie T (parallaxe due à Z) |
| Zoom | inchangé (taille + position écran fixes) | l'ancre (T,P) suit la grille ; le contenu grandit avec les données + LOD |
| Rotation | repère stable, billboard (lisible) | orbite/s'incline avec la scène |

**Design efficient — le chemin de rendu n'inverse rien** : en **ancré chart**, `worldPos` vient du mapping data→monde (une bougie). En **ancré viewport**, le VS **construit le clip directement** depuis les scalaires du snapshot caméra : `w = 1 − zR/d` ; `clip = ((ndcAncre ± ndcDemiTaille)·w, 0,5·(m·zR+n)+0,5·w, w)` — ~10 flops/pane, stationnarité ET taille fixes **exactes par construction**, fonction pure du snapshot (D5). `camera.unproject(cameraConfig, px, py, zR)` existe (F4) comme **fonction pure de module** dans `chart-3d/camera.ts` — analytique (`s = d/(d−zR)` puis rotations signées transposées ; jamais d'inverse 4×4 générique, l'objet Camera n'expose d'ailleurs pas `sinYaw`) — mais ne sert qu'aux **événements** : lift, drop, bascule de toggle, hit-test. Zéro inverse par frame. Dans les deux cas : un quad/pane, dans le pass existant, zéro pass en plus ; basculer le toggle anime le quad de « data » vers « écran ».

**LOD du pane ancré-chart (coût nul au loin).** Échelle pilotée par la **taille projetée** du pane (axe mineur projeté, recalculé au changement de snapshot caméra — pan/zoom/rotation —, 0 coût au repos ; *pas* par `lod-cache`, qui est un accélérateur d'agrégation à qui l'on TEND un K — le signal chart est `coords.lodK`, `chart-frame.ts:199`, et il ne s'applique qu'à une mini-chart hébergée, dont la décimation est déjà gratuite par ce canal) : plein → **proxy** (titre + sparkline) → **point/marqueur** → **culled + `suspend()`** (seuil pixels ou frustum-cull) = ni DOM, ni Worker, ni live, ni draw → coût nul ; `resume()` auto au retour. Le pane culled **reste PLACÉ dans `spatial[]`** — il n'entre jamais dans le stash visible ni son MRU (§12bis) ; seul le **cycle de vie** suspend/resume est partagé. Option « rester actif si culled » (alertes), défaut OFF. L'ancré-viewport est taille-fixe, pas de LOD-cull.

---

## 8. Sticky / ancré + cellule fantôme

État FLOTTANT « épinglé » : `pin()` (facade `FloatingPane`) = **fait de layout au store** (reste-au-dessus, pas d'auto-redock) — pas un régime de rendu. Le **freeze** (double-tap mid-drag) est **le même concept par une autre entrée** : la table Gesture route `DOUBLE_TAP@drag → PIN`, un seul chemin. Mécanique visuelle : stopper la sim et fondre l'anneau courant vers sa forme figée en rampe forme-close ~150 ms (le « gel → verre » est la saveur, pas le mécanisme — « viscosité→0, élasticité→∞ » littéral est le régime instable de l'intégrateur et ne s'implémente pas). **Un pane épinglé settlé est un état de REPOS** : DOM + frost/ombre CSS statiques, **0 frame, 0 texture résidente** (I-LM3 + l'invariant AT §17) ; texture et effets n'existent que pendant que le pin/freeze s'anime.

**Cellule fantôme** : lever un pane hors de sa cellule dockée laisse un **contour fantôme** à l'origine (les voisins ne se referment pas tant qu'on n'a pas droppé ailleurs). Drop ailleurs → la cellule d'origine se referme (redistribution §10.1) ; relâché sur le fantôme → retour en place sans changement.

---

## 9. Corner resize (8 poignées)

`resize-controller.ts` : **4 bords + 4 coins + header**, sur le **pattern** pointer-capture + CSS-var + clamp + persist (`editor.ts:bindSplitter`, :3909 — et non son instance 1-D, qui connaît ses gouttières nommément). Un resize **met à jour l'anneau `rest[]`** vers le rect cible ; le(s) sommet(s) saisi(s) sont pinnés à `pointeur + offset-rest` (§5.1). Un **coin** pince rigidement **tout l'arc de sommets du coin** (la règle 2-sommets est le cas k=2) — le pin préserve la **corde** du coin, l'angle est émergent de ω/ζ ; ménisque concentré au coin.

**Reflow du contenu quantifié — l'espace vide porte l'entre-deux** : re-layouter le DOM d'un vrai pane par frame de resize explose le budget — le contenu reflow à pas quantifiés (~8-10 Hz, aux paliers de taille) ; entre deux paliers, le **coin saisi étire/comprime les ESPACES VIDES** (matériau déformable + translations rigides par-widget, §5) — les widgets glissent, jamais ne se plient ; la peau + l'espace portent la continuité (c'est exactement leur raison d'être) ; reflow final exact au settle.

**Un seul ordonnanceur de resize** (`resize-scheduler.ts`) : le LM possède le tick. Plusieurs `ResizeObserver` concurrents tirent dans un ordre non déterministe (bug réel documenté — `editor.ts:3955`) ; le LM observe une fois, ordonne, projette — comme `chart-controls` possède déjà l'unique boucle réactive.
---

## 10. Splits de la chart principale (arbre n-aire + sous-viewports)

Splitter la chart ≠ splitter un pane : la chart est *la scène WebGPU + base SVG*.

### 10.1 Modèle de données — arbre de splits N-AIRE (`split-tree.ts`)

Pas une généralisation des 8 zones (fixes et plates), et **pas un arbre binaire strict** : tout produit de docking livré est n-aire (VS Code SerializableGrid, golden-layout, dockview, i3, Zellij) — le binaire produit des chaînes dégénérées, des gouttières à profondeur variable, un mauvais toucher de sash à N ≥ 3 (tirer la couture b|c de `((a|b)|c)` rescale a) et force l'absorption-voisin à la fermeture. Modèle (SerializableGrid) :

- **Branche** = liste ordonnée d'enfants `{weight, node}` (poids bruts, normalisés au solve) ; **feuille** = une cellule = **un groupe d'onglets** `{members: paneId[], active}` (un pane seul = groupe de 1, pas de barre rendue). L'**orientation n'est pas stockée par nœud** : elle alterne par parité de profondeur depuis `rootOrientation` — l'imbrication même-axe est **inreprésentable** (canonicalisation par construction).
- **Opérations** (3 lignes chacune sous ce modèle) : *insertion* = épissage d'un enfant dans la branche (bord parallèle → frère adjacent à poids = moitié de la cible ; bord perpendiculaire → la feuille s'enveloppe dans une branche neuve `[nouveau, cible]` à poids égaux — seule création de branche ; gutter → insertion entre les deux frères, part `s = min(défaut, 1/3)` du nœud de couture, A/B gardent leur ratio mutuel sur `1−s` ; inverse = la redistribution de fermeture) ; *fermeture* = retrait de l'enfant + renormalisation **proportionnelle** des poids frères (jamais absorption-voisin) ; *voisinage* = requête pure dérivée `(branche, index)` — pas un état à maintenir ; *sash drag* = transfert de poids entre les deux frères adjacents seuls.
- **Contraintes min** : chaque type de pane déclare `minW/minH` dans son descripteur de contribution (data, jamais lu du DOM). Agrégation bottom-up (min de branche le long de l'axe = Σ mins enfants + gutters ; en travers = max), solve top-down en cascade (déficit prélevé proportionnellement sur les cellules au-dessus de leur min) ; sash au taquet = **chaîne de poussée** (pousser dans un voisin à son min pousse le sash suivant — comportement gridview VS Code) ; drop refusé si les mins ne passent pas (la boussole grise la zone).
- **Propriété du pixel (la règle anti-couture)** : le solver possède l'arrondi, en **pixels device** — bords = sommes préfixes **SÉRIELLES** arrondies `edge_i = round(dpr · Σ_{j<i} span_j)` (séquence entrelacée [cellule, gutter, …], `gutterPx` entrée du solver) ; spans device = **différences de bords** (Σ exacte, ni trou ni chevauchement à DPR 1,25/1,5/2,6) ; les rects CSS en dérivent (`/dpr`). Deux cellules adjacentes **partagent le même bord entier**. `region()` (§10.2) reçoit des entiers contractuels et ne re-arrondit jamais.
- **Déterminisme** : solve pur, ordre de fold des poids **épinglé** (gauche→droite, l'esprit I-LM1 généralisé) — requis par le rebase optimiste §13bis (deux fenêtres doivent solver bit-identique). I-LM1 proprement dit (soustraction sérielle de `chartH`) borne le **stack chart-INTERNE** (`chart/panes.ts`, golden `panes.test.mjs`) — le BSP fenêtre n'entre jamais dans ces goldens ; la raison du solver JS n'est pas I-LM1 mais **D1** (rects JS autoritaires pré-paint ; des rects CSS exigeraient un readback DOM — le thrash documenté du donor `editor.ts:3916`) + I-LM2 + la consommation par `region()`.
- **Templates** (§12bis) = arbres n-aires à poids figés, **référencés par id** (les 1/2/3/4/6/8-up sont des constantes du registre — jamais persistés par workspace) ; l'orientation de branche de chaque template choisit la couture **la plus tirée** comme couture partagée ; l'alignement croisé inter-rangées est un **non-but** déclaré.

### 10.2 Orchestration de rendu (le pass unique tient — engine-side)

Le renderer WebGPU garde son encodeur de pass **privé** et n'expose que des méthodes de dessin nommées ; il expose déjà UN scissor public (`setClip`, `renderer.ts:216-224`, clampé à l'attachment — footgun documenté : `setClip(null)` ne reset pas) — **`region()` le SUBSUME** : viewport+scissor ENSEMBLE, entiers contractuels, clamp conservé, reset plein-attachment explicite en fin de séquence cellules. Mais le rendu tournant **dans le render worker** (sink `postFrame/postRedraw`, `mode3d.ts` ; le worker possède LE GPUDevice — chemin par défaut), un appel `region()` par-frame côté layout ne peut pas atteindre le pass : **la boucle cellules est ENGINE-INTERNE**, consommant le snapshot de frame.

```
// ENGINE-SIDE (chart-3d, dans le worker) — drawScene factorisé de mode3d (renderFull/redrawCamera) :
beginFrame(tier)                                  // UN pass ; depth+MSAA attachés SEULEMENT au palier relief
for (const cell of snapshot.cells) {
  setRegion(cell.rectDev)                         // viewport+scissor internes (entiers device du solver)
  drawCell(makeCamera(cell.camera), cell.packs)   // caméra par cellule (pure fonction d'un rect — vérifié makeCamera(f))
}
setRegion(fullAttachment)                         // reset explicite avant les draws FX plein-écran
endFrame()                                        // UN submit ; resolve seulement en relief
```

**Le snapshot de frame par-cellule (définition — c'est le D1 étendu)** : UN objet immuable par frame, lu à l'identique par le chrome SVG et le GPU :

```
FrameSnapshot = { dpr, canvasDev, tier: 'flat'|'relief',        // tier = max sur les cellules — UNE cellule inclinée arme le relief PLEIN-CANVAS (~118 Mo transitoires, gesture-intent, hystérésis)
  cells: [{ id,                                                  // = la feuille de l'arbre = la clé svg.id du chrome (§15)
            rectDev,                                             // ENTIERS device px — bords quantifiés UNE fois par le solver (§10.1)
            rectCss,                                             // dérivé (= rectDev/dpr)
            camera: CameraConfig,                                // cw/ch/pads/beta/yaw — makeCamera + unproject purs dessus (D5)
            coords,                                              // les affines chartCoords de la cellule (le sous-ensemble CHART_GEOMETRY_FIELDS + paneH + scaleMode — §15)
            safeArea, obstacles }],                              // §15.1
  floats: […], spatial: […] }                                    // pour le compositeur chrome (§16)
```

Plain-data (il traverse le protocole worker). **`RendererHost.region()`** (le port D5, interface ≤ T1, implémentée par chart-3d) = l'**assignation de la liste de cellules** au changement de layout (pas un appel GPU par frame) ; le port reste `invalidate · region(cells) · resize-notify · destroy`.

**Deux coûts engine que `region()` seul n'achète pas** (travail nommé du palier 6) : (1) **streams cachés par cellule** — les streams de vertex cachés du renderer deviennent `Map<cellId, streams>`, sinon le reroute du set `written` ré-uploade ≤ 320 Ko × (N−1) par frame et tue le chemin skip S5 sous splits live ; (2) l'**invariant single-draw-per-pass des FX** (particules/trails : un seul draw par stream et par pass) survit à la boucle cellules — les FX dessinent après le reset plein-écran. Côté SVG : chaque cellule = son `<svg>`/groupe clippé consommant **son** `coords` (le keying `svg.id` est déjà multi-instance-ready — §15). Le gutter est un splitter liquide (famille de shaders-bande §5.2). Chaque cellule chart porte **ses axes** (per-pane Y compris — `DESIGN-axes.md` §3/§8).

### 10.3 Pré-requis — base multi-instance : LIVRÉE

La dé-globalisation est **shippée sur cette branche** (HANDOFF §1, commits `9cb03f69`, `1c831be4`·`3d44ca8f`, `391e7530`·`4eef8c0d`, `81a582f9` : verrou mono-instance levé, `createChartRender()` par instance — `_main` **par-instance** est l'état FINAL, il ne « tombe » pas —, `createInstanceModel()` per-vue, `scaleMode` per-instance, flux live ref-compté, dessins SYNC same-symbole, arcade per-pane). Restent **deux** vrais items : (a) retirer le **singleton de module par défaut** (`export const ChartRender = createChartRender()`, `chart-render.ts:1511`) au profit d'instances possédées partout ; (b) statuer `renderSecondary()` (`chart/index.ts:625` — vivant, déjà per-instance, consommé par le MINI de l'éditeur : le migrer sur une seconde instance ou le garder comme couture legacy nommée). Par-dessus : `chart-view.ts` + `chart-split-controller.ts` + `region()` + le **factoring de drawScene hors de mode3d** — un item nommé du palier 6 avec ses quatre tentacules (hoist du frame-bracket hors renderFull/redrawCamera ; état de cache S5 par cellule ; `GpuFrame.cells[]` dans le protocole worker ; axes par cellule + fork β par cellule).

---

## 11. Double-clic contextuel

- **Pane en plan écran (SOLIDE/FLOTTANT)** → **maximise plein écran** par animation **FLIP** (mesure rect départ → rect cible → anime le transform ; la peau morphe le chemin de frontière). Contenu reflow à l'arrivée. L'état est persisté (`maximized: paneId|null`, §14) — leçon golden-layout (`maximisedItemId`) : un reload restaure maximisé, Échap/double-clic restaure la grille.
- **Pane en profondeur (SPATIAL)** → **« remonte à la surface »** : le quad s'anime de son `zR` vers le plan avant (z→0, face caméra), sortant de la scène vers l'overlay écran. Symétrie exacte de l'entrée ; accessible clavier (§17).

---

## 11bis. Vues liées (crosshair-sync, link groups, conduit)

Comportement **committé** (pas une option) :

- **Crosshair-sync auto même-asset** : les panes du même asset partagent le crosshair — **temps** toujours, **prix** quand l'échelle est identique. Un split N-up même-asset est un multi-TF synchronisé d'emblée.
- **Groupes de lien colorés** (façon TradingView) pour lier cross-asset ou délier. Le **symbol-link** suit le groupe.
- **Conduit liquide** (visuel, committé — gardé avec **trois caps contraignants**) : une **veine** discrète entre panes liés ; la donnée « coule » à l'update. (1) **Chrome SVG/CSS de gutter (Z20)**, pulsé par lot de ticks coalescés — **jamais un draw compositeur** (le flux de données n'arme JAMAIS le compositeur GPU : il resterait armé en permanence sous live) ; (2) **coalescing** : décroissance ≥ 250 ms, sature en flux continu à 100 ticks/s ; (3) **topologie en épine par groupe** (N veines, jamais N² paires) + rung gouverneur (§16.1 : dégrade en couture colorée statique sous pression ; dort caché). **Cross-fenêtre** : la veine dégénère en **pulsation de bord** sur l'arête tournée vers l'autre fenêtre, même tick de bus que le crosshair.

Le `context-bus` porte `linkGroup` ; la sync passe par lui (pas de couplage pane↔pane).

---

## 12. Comportements au drop (boussole 5 zones + cibles de bord de conteneur)

Quand un pane survole une cellule cible, une **boussole de drop à 5 zones** s'illumine (aperçu **avant** relâche). **Géométrie déterministe** (normalisée `u=x/w, v=y/h` sur la cellule survolée) :

- **Centre → onglet** ssi `min(u, 1−u, v, 1−v) ≥ 0,25` (bande extérieure 25 %).
- Sinon **split vers le bord** dont la distance normalisée est la plus petite — la **partition diagonale** (diamant VS Code / segments golden-layout) résout les coins **par construction** (aucune ambiguïté aux recouvrements de bandes).
- **Gutter** entre deux cellules → **insertion** à la couture (réécriture d'arbre §10.1 ; propriété du seam : le nœud de la couture ; à un T-junction : distance perpendiculaire la plus proche, puis nœud le plus profond, puis ordre d'axe fixe).
- **Bords du conteneur** (extension additive au modèle verrouillé) : une bande fine au bord de la zone charts = docker en **colonne/rangée pleine hauteur/largeur** (enfant de la branche racine) — sans elle, une watchlist pleine-hauteur ne se crée pas au drag (VS Code/dockview la livrent tous deux).
- **Dégradation 3 zones** : en dessous de **4× la cible de hit** (176 px tactile / 96 px souris — en px par pointerType, jamais en fraction), la boussole se réduit à centre = onglet + moitiés = split sur l'axe dominant.
- **Hystérésis de zone** : la zone active ne bascule qu'après sortie d'une bande gonflée de **2× le DRAG_SLOP** du pointerType (Schmitt) — zéro flicker au bord de bande.

**Tension de surface** : à l'approche de deux bords, le **pont de ménisque** se forme et les panes « fusionnent » comme des gouttes — mécanique réelle : quand l'écart < 2×bande, UN quad de coque commune shade `d = smin(d_A, d_B, k)` (smin polynomial Quilez, k ≈ 16-24 px, k animé pour le splash de dock) — une ligne sous la formulation champ §5.2, la raison pour laquelle la SDF-spline floue est morte. Les cibles se résolvent par **proximité** (argmin one-shot — le « gravity well » committé est un score de proximité au relâché, jamais un champ de force par frame).

**Aperçu + settle** : l'aperçu (voisins qui cèdent près de la cible) est un **solve fantôme** (solver pur sur un arbre hypothétique — ne mute JAMAIS le store) ; le **hit-test tourne toujours sur la géométrie SETTLÉE** du store, jamais sur les rects animés d'aperçu (boucle de rétroaction pointeur-statique sinon). Le pane survolé est au-dessus (z-order) ; ce qu'il couvre n'est pas interactif là où couvert.

**Onglets** : le drop centre fusionne en groupe d'onglets (feuille §10.1) — **fusion animée sobre** ; le **depth-swap gel** est l'animation **PAR DÉFAUT** du changement d'onglet (décision user 2026-07-06, honore le verrou « Onglets = feuilles de gel » : ~1 capture + 2 draws de quad ~250 ms ; « Calme » coupe) ; §21 ne garde que la variante exagérée (pile de feuilles visible) en opt-in.

**Throw inertiel (on, subtil — commit-at-release)** : au `pointerup`, la Gesture FSM calcule `v₀` par moindres carrés fenêtrés sur `getCoalescedEvents()` (≤ 100 ms, `event.timeStamp` — jamais les deux derniers samples ; le modèle VelocityTracker Android), l'atterrissage **en forme close** `p_land = p₀ + clamp(v₀/λ, maxGlide)` (λ ≈ 2 s⁻¹ classe UIScrollView ; maxGlide ≈ 40 % de la diagonale), résolu par **LA MÊME fonction 5-zones** que le drop au survol → **commit au store à la release**, puis la glide exponentielle anime VERS la cible décidée, éclaboussure smin à l'arrivée. Jamais « la physique décide puis on lit » (contrainte 2 + D6).

**Sélection** : single par défaut ; group-move = enhancement différé.

---

## 12bis. Templates de grille, snap par zones, et stash de contenu

Au-delà du drag freeform (§12), un **mode snap par zones** et des **templates** (1/2/3/4/6/8-up) basculent instantanément le nombre de charts.

**Snap par zones.** Maintenir **Shift** (au doigt : appui long près d'un bord, ou bouton « grille ») fait apparaître le **calque de zones** du template courant (patron FancyZones). Lâcher dans une zone y place le pane (bord = moitié, coin = quart). Complémentaire du drag freeform.

**Templates.** Arbres n-aires à poids figés, appliqués au **conteneur de charts** (le chrome docké persiste autour). Bascule = *cascade-in*.

**Persistance du contenu sous changement de nombre (le point dur).** Layout ⟂ contenu : le template définit des **cellules à identité déclarée** ; les **panes** ont une identité stable ; l'affectation les relie. **Identité de cellule (enfin définie)** : `cellId` = id **déclaré par le template** (canonique row-major : `t8:c0..c7`) pour les cellules de template ; ids **opaques mintés AU DISPATCH** (compteurs préfixés `ctxId`) pour les cellules nées d'un split freeform. Réconciliation au changement de template : égalité de `cellId` d'abord, puis appariement **géométrique** (chevauchement maximal des rects résolus — IoU glouton, patron SORT, trivial à n ≤ 8), puis MRU, puis le **défaut**. Un pane qui perd sa cellule part au **stash** (`suspend()` libère le DOM lourd, garde l'état + vignette, dé-souscrit le live ; l'entrée porte `lastRect` **normalisé** au conteneur + `lastCellByTemplate`) ; l'**ordre du tableau stash EST le MRU** (pas de champ `mru` séparé — deux encodages dériveraient).

**Commandes AUTO-CONTENUES (la règle de sourcing — §13bis en dépend).** La `paneFactoryPolicy` (le « défaut = clone du symbole focalisé à un autre TF, auto-lié ») est fournie par l'app et **tourne au DISPATCH** : chaque commande embarque ses seeds matérialisés `{asset, tf, linkGroup}` et **tous les ids fraîchement mintés** ; le reducer est une fonction pure de `(state, command)` — sinon replay/rebase/undo divergent en silence. Undo = log + snapshot (§13bis).

Mémoire-de-position + MRU rendent les cycles 8→2→6 **stables et non-destructifs**. Le **stash est visible** (tray de vignettes ~160 px, draggable, décodage paresseux, virtualisé au-delà de ~20). **`close` (croix) ≠ stash** : seule la fermeture explicite détruit (fermer la **dernière** ChartView est bloqué — toujours ≥ 1). La **vignette est capturée AVANT `suspend()`** (le DOM doit encore être monté) ; staleness acceptée entre les points de capture. Le stash fait partie du snapshot de workspace ; chaque transition est **undo-able**. Les panes LOD-cullés du spatial (§7.1) n'y figurent **jamais**.

**Frontière (I-LM4).** Le `layout-store` possède templates/cellules/affectation/stash (data pure) ; le **pane possède son contenu** ; `suspend()/resume()` = cycle de vie PORT. Le snap = le `drag-controller`.

---

## 13. Détachement multi-fenêtre

`window.open()` une fenêtre enfant hébergeant un **LayoutEngine local** (effets locaux, contexte WebGPU propre — un satellite est un client de rendu complet). Le détachement est un **changement de placement** (`placement:{cell} → placement:{window:ctxId}`) sur l'état partagé du hub (§13bis) ; **l'évaporation est la transition** (annulable), pas un état de matière. Déclencher : drag au-delà du bord d'écran OU menu du pane (`serialize()` → ré-`hydrate()` dans l'enfant). **Drag-back** : Window Management API + proxy visuel léger quand disponible ; sinon l'action fiable « Re-docker → fenêtre principale » (§13bis UX). Sous-phase tardive (palier 7 — trivial à couper), dégradation gracieuse.

---

## 13bis. Le modèle multi-contexte (fenêtres & onglets)

> **Principe.** La frontière fenêtre/onglet (OS) est **orthogonale** à la session logique (workspace). Un workspace peut s'étaler sur N fenêtres ; plusieurs workspaces coexistent dans plusieurs onglets. Tous les contextes même-origine partagent **un** plan de données. L'identité d'un pane est `(workspaceId, paneId)` — **la fenêtre n'est qu'un attribut de placement**. Détachement et « second onglet » = le même mécanisme à un rôle près.

### Le graphe de sessions

```
ctx = { ctxId, workspaceId, role: 'root'|'satellite', parentId? }
```

| | **Root** (onglet) | **Satellite** (pane détaché) |
|---|---|---|
| `workspaceId` | nouveau | celui du parent |
| Possède | un workspace complet | un pane (sous-arbre projeté) |
| Contexte (asset/UT/crosshair) | le sien (link-group §11bis) | miroir du parent par défaut |
| Fermeture | session dormante | pane → stash du parent |

### Le hub — Worker autoritaire, écrivain unique

**Un hub logique par origine** : **`SharedWorkerHub` est le SEUL backing v1** — SharedWorker est disponible desktop, iOS 16+, Firefox Android, **et Chrome Android depuis Chrome 148** (réactivé par défaut, origin trial 140-144 ; « n'a jamais eu de SharedWorker » est périmé). Le hub **survit** à la fermeture de n'importe quelle fenêtre, et **la plateforme est son keeper** : N fenêtres appelant `new SharedWorker(url, name)` sont dédupliquées par spec vers UN worker — la reconnexion de n'importe quel client le respawne, il **réhydrate d'IndexedDB** ; aucun rôle « hub-keeper » distinct n'existe. **Mode dégradé sans SharedWorker** (embeds exotiques, vieux Android) : Worker dédié par onglet (feed+compute locaux), persistance à écrivain unique par le **lock `wos-db-writer`**, barre de dédup inchangée — pas de hub ré-hébergé par un leader (le `LeaderWorkerHub` à pleine parité est **démis en contingence** : la machinerie de failover la plus dure du plan pour une audience en voie de disparition ; §16.2 aplatit déjà l'UX multi-fenêtre mobile). *(Note d'exécution : re-vérifier les baselines à l'implémentation — MessagePort `close`, SharedWorker Android — comme pour toute claim plateforme.)*

Trois responsabilités :
1. **Feed singleton** — **migration** du feed SharedWorker 5m **déjà livré** (`chart/live.ts` : `window.LiveCandles`/`LiveReconcile` — dont le retrait des deux ponts `window.*` par la même occasion, invariant fondation 5).
2. **Compute + cache d'indicateurs partagés** — hérite le mur documenté du client livré (`chart/indicator-engine.ts:17-24`) : `series.timeAt` est une fonction **non structured-cloneable** → les types **ancrés-session** (les 4 pivots) ne traversent pas le worker et retombent sur l'engine sync in-page ; le « Nᵉ chart même (asset, UT) = cache hit » vaut pour les types worker-safe, la classe timeAt est **exclue nommément** (résolution — sérialiser le calendrier, pas la fonction — hors périmètre P-LM).
3. **État de workspace autoritaire** — le `layout-store` (reducer pur) tourne dans le hub : applique les commandes, estampe `rev` monotone, diffuse `{state, rev}`. Persistance **IndexedDB** en **log de commandes append-only + snapshot compacté** sur idle (jamais un dump par delta) ; vignettes dans un store binaire séparé. **Protocole de compaction épinglé** : append log → écrire snapshot(revS) → tronquer log ≤ revS ; crash entre deux = rejeu du tail (idempotent). **Écriture sous lock** : un hub n'écrit IDB **que détenteur du lock `wos-db-writer`** (fencing — écrivain unique par plateforme, pas par supposition).

**Durabilité à deux niveaux (IDB relaxed est le défaut Chromium)** : le hub émet `applied(rev)` immédiatement et un filigrane `durable(revD)` après chaque tx ; les fenêtres ne purgent leur file en-vol qu'à `≤ revD` et gardent un anneau applied-not-durable ; à toute (re)connexion où `hub.rev < lastSeenRev` (respawn sur snapshot plus vieux — perte OS possible), elles **re-soumettent en ordre** leurs commandes retenues+non-ackées → l'état converge, jamais de rollback silencieux. « Le rev durable = vérité » vaut **avec** ce chemin de régression.

**Rebase optimiste par-fenêtre** : le reducer pur tourne aussi en copie optimiste locale (interaction instantanée ; une session solo n'attend jamais le hub). À réception de `{state, rev}` : reset sur le canonique + rejeu des commandes en vol. **Modèle de portée d'op** (le « par-pane » nu était faux pour les ops structurelles — le drop phare EST structurel) : chaque commande déclare `scope {paneIds[], structural:boolean}` ; les ops pane-locales (move/resize float, pin, setDepth, anchorMode, alwaysSolid) commutent sur des pane-sets disjoints (cas commun → zéro saut visible) ; les ops **structurelles** (split/insert/close/tab/template/stash/drop) **sérialisent contre l'arbre** — un drop multi-panes est UNE commande atomique ; un vrai rejet du hub s'**anime** (settle) au lieu de téléporter. C'est le patron server-authoritative + client-prediction + reconciliation (Gambetta) ; le « pas de CRDT » est **fondé** : même-origine à écrivain unique + ordre total par `rev` est strictement plus simple que les systèmes qui en ont besoin.

**Version-skew au déploiement** : handshake de build-id à chaque connexion de port ; un client plus neuf déclenche le **drain doux** : le vieux hub flushe, **relâche `wos-db-writer`**, diffuse `hub-superseded` ; les clients suivent le successeur ; les vieux onglets affichent la bannière « version obsolète — recharger » (jamais de force-reload d'une fenêtre de trading ; le fencing garde la correction dans tous les cas).

> **L'interaction ne traverse jamais la frontière de fenêtre.** Physique/peau (§5) et deltas par frame restent **locaux** ; seul le layout **settlé** (commit-at-release §12) atteint le hub. Invariant testé, pas prose : le plan multi-contexte est à ~0 ms du budget frame par construction.

### Présence & liveness — déterministe, sans heartbeat

Mécanisme nommé par direction : (a) l'événement **MessagePort `close`** (spec HTML 2024, Chromium 126+ ; Firefox/Safari à re-vérifier à l'exécution) tire dans **les deux sens** — mort de fenêtre vue du hub ET mort du hub vue des fenêtres — sur close()/document détruit/worker tué/crash ; (b) le filet **universel** : **un Web Lock nommé par fenêtre** (`wos-win:<ctxId>`, tenu à vie) — le hub (ou n'importe qui) pose un waiter dessus ; la libération à la mort **EST** le signal, même sur crash (le patron nœud-éphémère ZooKeeper, généralisation du truc déjà employé pour le leader). Roster autoritaire rediffusé au changement ; **zéro heartbeat normatif** (un watchdog debug optionnel peut exister, il n'est pas le mécanisme). L'élection de **leader-fenêtre** (Web Locks) désigne la porteuse des singletons document-scoped (placement Window-Management, badge, **relais d'alarmes**) ; elle **préfère une fenêtre visible** via la re-candidature sur `visibilitychange` ; **leader gelé** : release du lock dans le handler `freeze` (Page Lifecycle, re-request au `resume`) + reprise dure `navigator.locks.request({steal:true})` après k signaux de vivacité manqués (le volé traite son éviction comme démission). Pas de fallback sans-Web-Locks (Baseline depuis 2022 — la branche heartbeat-BroadcastChannel est supprimée).

### Fermeture — propre, sale, orpheline
- **Propre** (`pagehide`) : la fenêtre annonce ; l'état étant au hub, on retire son placement.
- **Sale** (crash/kill) : filet déterministe = `close` event + tombstone de lock. Aucun adieu requis.
- **Orpheline** (le parent ferme, un satellite survit) : défaut = **survie** — le satellite **se promeut root** (flip de `role`, même `workspaceId`), re-settle + toast « espace continué ici » ; le retour-au-stash est un opt-in par pane, jamais le défaut.
- **Hub mort** (SharedWorker tué sous pression mémoire) : les fenêtres le voient (close event / tombstone) → n'importe quelle reconnexion le respawne (plateforme-keeper) → réhydrate IDB → resync des copies optimistes (protocole de régression ci-dessus).
- **Origine vide** : dernier port fermé → le hub s'éteint, feed clôturé.

### Transports — durable au hub, éphémère au bus
| Canal | Rôle | Nature |
|---|---|---|
| **Hub** (SharedWorker) | feed + cache indicateurs + état workspace + présence | durable, sérialisé, IDB (log+snapshot, lock-fenced) |
| **BroadcastChannel** (`wos-bus:link:<group>`) | crosshair + surlignage du link-group, annonces | éphémère, fire-and-forget |
| **Web Locks** | leader + tombstones par-fenêtre + `wos-db-writer` | liveness/fencing, auto-libéré à la mort |

Le crosshair passe par le **bus** : granularité **bucket** (colonne/temps, pas le pixel), **coalescé rAF** émetteur, **un canal par groupe actif** (une fenêtre sans pane du groupe ne reçoit ni ne paie rien — BroadcastChannel ne livre qu'aux abonnés du nom). Reçu → **écho passif** : ligne de temps seule, atténuée, sans ligne de prix (le pointeur n'est pas là). Anti-écho par `srcCtxId` ; l'ordre du durable vient du `rev` du hub.

### Ce qu'on en tire
- **Workspace multi-écran** : agencement cohérent multi-moniteurs, crosshair-synced, un seul moteur de données ; `getScreenDetails()` replace les fenêtres à la restauration.
- **Persistance sans race** : écrivain-unique-hub + lock fencing.
- **Alarmes** : le hub *détecte* (il a la donnée) ; l'affichage passe par le **leader** qui relaie vers `registration.showNotification` avec `tag = alertId` (la plateforme déduplique — single-fire même sous double-tir ; `navigator.serviceWorker` DANS un worker est un trou d'implémentation connu, on ne suppose jamais l'appel direct hub→registration). Le hub est le foyer naturel des singletons de type alarme ; l'UX complète (bannières « tout fermé ») appartient au chantier alertes, pas au layout.
- **Undo multi-fenêtre — portée par-acteur** (modèle Figma) : piles d'undo **par `ctxId`** de commandes **inverses**, chaque undo re-soumis comme commande ordinaire (ordonnée, rebasée, durable, animée) ; l'historique global du hub sert la timeline/restauration de workspace, pas Ctrl+Z. Ton Ctrl+Z défait TON dernier geste, jamais celui d'une autre fenêtre.
- **Coût nul hors-focus** (prolonge I-LM3) : la suspension locale se clé sur `document.visibilityState` (synchrone, survit au hub mort) ; la fenêtre **publie** sa visibilité dans la présence pour l'agrégation cross-fenêtre (débit du feed, préférence de leader). *Coût nul au repos* devient *coût nul onglets cachés*.
- **Dédup** : même workspace ouvert ailleurs → **barre 3 voies non-bloquante** (Basculer / Étendre ici / Vue indépendante) ; informe et route, ne bloque pas.

### UX cross-fenêtre (affordances & feedback)
Le modèle est **invisible par défaut** — « root/satellite/ctx » ne touchent aucun label. L'utilisateur voit *un espace* et *des fenêtres* ; un satellite promu garde le nom de son espace (une seule entrée dans le sélecteur §14.1).
- **Restaurer un espace multi-fenêtre** : un geste n'ouvre qu'une fenêtre (activation consommée) → au cold-boot la fenêtre-leader rend **tout le layout chez elle**, puis bannière « Cet espace s'ouvrait sur N fenêtres — [Rétablir] » ; chaque clic rouvre la suivante (limite plateforme), Window-Management replace (sinon cascade). « Rétablir au lancement » s'arme au 1ᵉʳ geste.
- **Re-docker un pane poppé** : action explicite « Re-docker → fenêtre principale » (fiable, indépendante du drag) ; le stash liste aussi les panes poppés. Là où la Window Management API expose le drag cross-fenêtre, le proxy visuel (§13) est un bonus ; la fenêtre **d'arrivée** affiche la boussole.
- **« Calme » & thème** : réglages de **présentation de session** — annonce de bus (éphémère, hors snapshot), appliqués localement, persistés en préférence utilisateur ; `prefers-reduced-motion` OS reste par-appareil (le max des deux gagne, par fenêtre).

### Pop-pane vs onglet indépendant — la réponse nette
**Mécaniquement aucune différence** : même origine, même hub, même bus, chacun son `GPUDevice`. **Logiquement un champ** : pop-out = satellite même `workspaceId` (ferme → stash parent) ; nouvel onglet = root nouveau `workspaceId` (ferme → session dormante). `promote`/`adopt` rendent la frontière franchissable à chaud.

### Dégradation & contraintes (un seul chemin de code)
- **Même-origine** obligatoire. Décider explicitement le mode cross-origin-isolated (COOP+COEP — requis SAB ; **COEP s'applique aussi au script du worker**) : le bootstrap par URL+hub y est insensible (`?role=satellite&ws=…&parent=…&handoff=<nonce>` — l'identité dans l'URL, l'état récupéré du hub par nonce ; rien ne dépend d'`opener`).
- **GPU par contexte** : pas de partage de textures cross-fenêtre — données partagées (hub, CPU), rendu local.
- Pas de Window Management API → placement par défaut, drag-back par ré-ouverture via le hub.
---

## 14. Persistance & workspaces (schéma neuf)

`wos-zones` (`{zone:[{item,options}]}`, 2D-plat, 8 clés fixes, `normalizeZones` droppe tout champ inconnu) ne peut pas exprimer un layout viscéral. Schéma neuf, versionné (`layout-store.ts`) :

```
{ version,
  workspaces: [ { name, thumbRef, layout: WS } ],   // vignettes = store binaire séparé (§13bis), jamais d'octets inline
  activeWorkspace }

WS = {
  slots: { <slotId>: [{ uid, item, options }] },     // contributions par slot nommé — chaque entrée porte un uid persistant (§3)
  panes: { <paneId>: { type, contentRef, linkGroup?, alwaysSolid? } },   // l'identité CONTENU — les flags de pane vivent ici, pas sur un placement
  floats:  [{ id, x,y,w,h, z, pinned }],                                 // placement pur
  spatial: [{ id, anchorMode:'viewport'|'chart', pose:{ zNorm, billboard },
              anchor: {cellFrac:{x,y}} | {bar, price}, keepAliveIfCulled }],   // zNorm = z/zLim ∈ [−1,1] (réhydraté z = zNorm·zLim(cw)) ; l'ancre chart est en DONNÉES (bar, price) — sans elle le mode était irréstaurable
  tabs: (dans l'arbre : une feuille EST un groupe d'onglets),
  activeTemplateId,                                   // les templates d'usine sont des constantes du registre — jamais copiés par workspace
  cells: (dans l'arbre : feuille = { group: { members: paneId[], active } }),
  stash: [{ id, lastRect, lastCellByTemplate?, thumbRef }],   // ordre du tableau = MRU ; lastRect normalisé au conteneur
  splitTree: { children: [{ weight, node }] } | { leaf: { group } },  rootOrientation,
  maximized: paneId | null,
  focused?: paneId }                                  // optionnel — restaure le pane actif au reload (modèle VS Code)
}
```

Migration : à la 1ʳᵉ ouverture, l'agencement `wos-zones` est consommé par `loadZones(storage)` (héritant fold LEGACY 4-clés, validation, dé-dup singletons, défauts — `zones.ts:99-130`), précédence `wos-zones` > `wos-toolbar` > défauts, mappage zone→slot explicite, **uids mintés** aux entrées ; le workspace « Défaut » = l'allure actuelle à l'identique (golden de migration §22). **Le chemin de save de `zone-editor` vers `wos-zones` meurt** (une seule SSOT). Règle d'or maintenue : **disposition = LM, contenu = app**.

### 14.1 Workspaces nommés

- **Portée = disposition SEULE** (asset/UT orthogonaux — changer BTC→ETH ne change pas le layout).
- **Auto-save continu** du workspace actif (façon Figma) ; opérations : nouveau / dupliquer / renommer / supprimer.
- **Sélecteur + vignettes** : rendu réel downscalé (chemin capture §5.4 : replay mesuré pour le chrome + `drawImage(canvas chart)` en ordre d'empilement + SVG inline via Image blob-URL — asynchrone OK au save ; fallback schématique headless).
- **Bascule** = cascade-in. **Livrés d'usine** : « Défaut » (migré) + 2-3 presets (« Scalping », « Macro », « Multi-TF »).
- **Restauration sur viewport différent** (leçon FancyZones — le size-keying est l'impasse prouvée) : **passe de contraintes au restore** — re-solve avec clamps min (§10.1), flottants re-clampés au viewport (reposition proportionnelle), `z` spatial re-clampé au `±zLim` courant, template dégradé si des cellules tombent sous le seuil §12. Un workspace n'est jamais « cassé » par un écran plus petit.
- **Pane-type disparu** (après une maj) → **placeholder gracieux** qui **préserve l'état sérialisé byte-à-byte** pour le round-trip quand le type revient ; le reste du workspace intact.

---

## 15. Géométrie hors-DOM (le trou crosshair/drawings)

Le crosshair et les drawings sont **déjà keyés par `svg.id`** (multi-instance-ready) **mais** lisent la géométrie **stampée sur le `<svg>`** (`readChartGeometry(svg)` — `chart-render/geometry.ts:307` ; plus deux lectures que la spec initiale manquait : `paneH` via dataset et le **scale mode**). En substrat texture/quad, pas de SVG stampé → cassure.

**Solution — le PORT géométrie EST le snapshot.** `port.geometry()` retourne le **snapshot de frame par-cellule** (§10.2 — l'objet D1), dont `CHART_GEOMETRY_FIELDS` est le sous-ensemble hérité, **étendu de `paneH` et `scaleMode`** ; `project`/`unproject` purs dessus (D5). Pas de « re-projection » : le producteur construit déjà l'objet gelé à chaque render — le port l'**aliase** (un second chemin de projection serait une source de divergence, pas une feature). Décision : crosshair et drawings consomment le **snapshot**, pas le SVG stampé. Transitoire tant que non câblé : ils restent SOLIDE-only **au sens étroit** — pendant qu'un pane est mid-geste (LIQUIDE) ils s'estompent et reviennent au settle ; un **flottant épinglé settlé** (DOM vivant, snapshot valide) les **conserve** — la dégradation ne s'applique qu'aux substrats sans snapshot frais (SPATIAL), jamais indéfiniment à un pane au repos.

### 15.1 Occlusion & safe-area — les overlays ancrés-écran esquivent les panes

Patron **safe-area-insets** (le LM = l'« OS » qui annonce la zone sûre ; `chart-ui/bottom-inset.ts` en est la version 1-D livrée et testée — `computeSafeBottom` généralisé ×4), frontière nette (I-LM4) :

- **Le LM fournit** : `safeArea(): {top, right, bottom, left}` (**insets par bord**, px CSS pane-locaux, arrondis entiers — le « plus grand sous-rect libre » était ambigu à ≥ 2 obstacles et sans consommateur) et `obstacles(): Rect[]` (**ordre canonique** : z décroissant puis x,y ; clippés au pane ; même espace de coordonnées), recalculés sur `onLayoutChange` — **pas par frame** (pendant un drag, l'esquive attend le settle : le flottant est au-dessus en z, le chevauchement transitoire est le modèle d'empilement voulu). Getters O(1) (le crosshair polle par pointermove).
- **Le consommateur réagit** :
  - **légende + labels** : placement anti-collision **déterministe** — chaîne de candidats FIXE (HG → sous-l'obstacle-HG → HD → sous-HD → BG → …), premier-qui-tient, fonction pure de `(paneRect, obstacles, labelSize)` ; état terminal à l'épuisement = **SUPPRIMER** (et restaurer dès qu'un slot se libère). Même philosophie que l'axes-thinning.
  - **plot** : un overlap en **haut** = **fold caller-side dans `opts.padT`** — l'entrée d'autoscale **existe déjà** (`chart/render.ts:198` : `opts.padT` alimente `buildChartFrame`, le band scan/`py` sont paramétrés dessus → le refit est automatique au render suivant) ; la chaîne sérielle I-LM1 est **intouchée** (l'inset, entier, se fond dans `padT` AVANT la chaîne, jamais en terme appendu). Neufs : le déclencheur (`onLayoutChange` → re-render) et le **seuil ~30-40 % de h** (au-delà, le flottant chevauche et l'utilisateur le déplace). Latéral/central → esquive des labels seulement.

**Distinction** : un pane **docké** *réduit* le rect (déjà `onResize`) ; seuls **flottants/épinglés** chevauchants (et le spatial pour les overlays 2D) déclenchent l'esquive. `safeArea()`/`obstacles()` sont génériques (tout pane).

---

## 16. Performance & WebGPU

**Doctrine (directive user 2026-07-06)** : *chaque microseconde compte*. La première réponse à un budget raté est **un meilleur algorithme** (skin-lab, dossiers, escalade design) — jamais une coupe de qualité silencieuse. Les barres du skin-lab (§5.2) sont des planchers **à battre**, pas des cibles à atteindre ; toute dégradation **par défaut** (décider qu'un effet ne tient pas sur le matériel de référence) est une **décision utilisateur**, à remonter — le gouverneur §16.1 ne couvre que la surcharge **transitoire mesurée**, avec restauration automatique.

**Modèle de coût (piloté par le FSM — avec la colonne AU REPOS et la colonne CAPTURE, les deux qui décident)** :

| État | Substrat | CPU / frame (interaction) | GPU / frame (interaction) | Capture | **Au repos** |
|---|---|---|---|---|---|
| SOLIDE | DOM/SVG (+ frost statique §5.5) | 0 | 0 | — | **0 frame** |
| LIQUIDE | DOM-follow + bande peau | ressorts (≈ 0,01 ms) | 1 draw bande | au pointerdown, puis rects sales coalescés | — (transitoire) |
| FLOTTANT (en geste) | DOM-follow + bande + ombre analytique | ressorts | 1 draw (peau+ombre même pass) | idem | — |
| FLOTTANT settlé/épinglé | **DOM + frost/ombre CSS statiques** | 0 | 0 | — | **0 frame, 0 texture** |
| SPATIAL | quad 3D | solve billboard ~10 flops + tri zR (N≤8) | 1 draw panequad (< 0,05 ms) ; occlusion : tri peintre β=0 (0 octet) / depth relief β>0 | rects sales plafonnés (D4) | texture ~9,6 Mo/pane parqué ; redraw seulement quand la chart redessine |

**Compositeur chrome = 2ᵉ famille de messages sur le RENDER WORKER de la chart** (le worker possède LE `GPUDevice` de la page — même-device ⇒ même thread ; un canvas compositeur main-thread ne peut pas partager ce device) : `register-compositor / arm / disarm / skin-frame / capture-in {ImageBitmap, paneId, rev} / pool-flush`, canvas `transferControlToOffscreen`. Ce placement **débloque** le grade-2b : l'échantillonnage de la chart est same-device, zéro copie cross-contexte (§5.3). **Cycle de vie** : `ctx.configure()` au gesture-intent, `ctx.unconfigure()` après settle+hystérésis (**0 octet GPU au repos** — un swapchain configuré plein-écran ≈ 40 Mo sinon) ; surface **single-sample, sans depth, toujours** (§5.2). rAF coalescé, armé à l'interaction seule (le flux de données ne l'arme jamais — veines §11bis).

**Capture texture** (`copyExternalImageToTexture`) : format `rgba8unorm` porteur de valeurs sRGB, **premultiplied à la copie**, blendé en espace encodé (= byte-match du compositing navigateur — la condition du fondu de settle sans couture) ; `alphaMode:'premultiplied'` ; **arrondi de pool 64 px + sous-rect UV** (jamais pow2 : jusqu'à +107 % de mémoire) ; pool LRU ~6 entrées / 64 Mo, **vivant pendant l'interaction seulement** (relâché à l'hystérésis — D4 : ≤ 128 Mo au repos) ; plafonds : résolution de capture ≤ 2048 px device grand côté en mouvement ; re-capture ≤ 30 Hz par pane (défaut ratifié par la mesure B2 — cycle complet p95 5,2 ms, marge ×6 au cap ; 60 Hz par-pane possible via minRecaptureMs + budget), coalescée par le gouverneur, rects sales canvas-side. (`importExternalTexture` est vidéo-only.)

**Budget (D4, résolu — remplace les comptes en fps/panes)** : frame TOTALE (pass chart + compositeur + effets CSS) **médiane ≤ 8 ms / p99 ≤ 16 ms** sur la scène de référence, chart live 100 ticks/s comprise. Table de composantes (mid-GPU 1440p ; à valider aux harnais H1-H5) :

| Composante | Coût visé |
|---|---|
| peau bande grade-1, 8 panes | ≤ 0,15 ms (mid) / ≤ 1 ms (faible) |
| capture d'un pane sale (raster + upload, coalescée) | 0,5-2 ms CPU — ≤ 1-2 panes/frame |
| grade-2b (snapshot chevauchement + dual-Kawase partagé + reroute chart) | ~0,5-0,8 ms total, un submit |
| fusion smin / gutter liquide / boussole | ≤ 0,05 ms |
| ombre analytique, ripple frame-only, DOF mip-bias | ~0 (même draw / biais d'échantillonnage) |
| frost CSS sur fond statique | 0 (damage-driven) ; sur live = cuit (0) ou échantillonné compté (H4) |

Les anciens « 8-16 panes à 60 fps / 2-4 panes » survivent comme **conséquences dérivées** (et le cap 2-4 du grade-2 comme hiérarchie produit), plus comme spec.

**DPR** : caméra/projection en CSS-px ; backing-store et `region()` en pixels device (bords entiers du solver — §10.1).

### 16.1 Gestionnaire de qualité adaptative (`quality-manager.ts`)

Un **gouverneur à hystérésis** (patron dynamic-resolution-scaling console/UE), PAS un `if` réactif — et un **dernier recours transitoire**, jamais une politique : fenêtre glissante de 30 frames sur le **temps de frame TOTAL** (rAF-delta du compositeur + PerformanceObserver longtask en signal grossier ; le pass chart est DANS la mesure ; l'oracle perf display est la source de calibration) ; **DÉGRADE** si médiane > 8 ms sur 2 fenêtres consécutives OU > 16 ms deux fois par fenêtre ; **RESTAURE** si médiane < 6 ms sur 4 fenêtres (seuil de remontée strictement sous celui de descente + temps de séjour — zéro oscillation). **La restauration est obligatoire** : le gouverneur ne peut pas retirer durablement les défauts full-liquid verrouillés — un cliquet unidirectionnel est un bug ; **toute dégradation est télémetrée et visible** (compteur + indicateur discret), et une dégradation **récurrente sur la scène de référence** est un échec de gate de build à remonter à l'utilisateur (on cherche alors le meilleur algorithme, on ne ship pas la coupe — doctrine §16).

Échelle ordonnée par **effet-par-ms** (du plus cher au moins identitaire) : grade-2b → DOF spatial (déjà ~0 : biais) → cadence de re-capture (panes live texturés → snapshot+badge) → veines (→ couture statique) → ripple → ombre en geste → grade-1 bande → plat opaque (dernier rung, jamais atteint sans télémétrie). Distinct de « Calme » (choix utilisateur binaire). Second consommateur : le **gate de checkpoint de re-capture** (§5.4 — ne re-capture que si la dernière frame < 0,6 × budget). La scène « drag-in-flight » rejoint le harnais beat-apichart conservé.

### 16.2 Présentation réduite (petit écran)

Sous un **breakpoint de largeur**, le LM bascule en présentation réduite — **onglets plein écran + maximise** + peau légère, sans flottants/splits/spatial libres (peu utilisables au pouce). **Même logique de slots, même store, pas de fork** : le drag-controller masque split/float, le template se force en 1-up tabulé. La topologie multi-fenêtre (§13bis) s'aplatit : gestes de détachement retirés, un workspace multi-fenêtre se restaure en 1-up tabulé (crosshair-sync inter-onglets conservé). *(Le palier LITE qui vivait ici est supprimé — il n'y a qu'un chemin de rendu ; le dégradé est « Calme ».)*

---

## 17. Accessibilité

- **Reduced-motion** : mode solide-only (cf. §2 — le placement spatial est préservé, les effets coupés). **Prominent** : bouton « Calme » visible (binaire ; respecte `prefers-reduced-motion`).
- **DOM-au-repos + DOM-monté-en-geste (invariant d'AT)** : en LIQUIDE/FLOTTANT le DOM du pane **reste monté** (DOM-follow §5.4 — l'arbre AT et le layout survivent, re-mesurables) ; le **header/cadre n'est JAMAIS capturé** et reste du DOM vivant visible (focus clavier + pointer-capture survivent au geste) ; la région live SR est hors capture. La texture n'existe qu'en transitoire (sauf SPATIAL) ; au settle le DOM est déjà là. Un pane SPATIAL n'est pas focusable en 3D **mais garde une entrée chrome dans le cycle roving** qui annonce son état et offre « Remonter » (Entrée) — le clavier a toujours un chemin de retour.
- **Docking clavier** : roving tabindex + lift/Arrow/drop (hop cross-cellule sur le graphe de voisinage de l'arbre — porté du 8-ring fixe de `zone-editor`). **Catalogue d'annonces** (aria-live) : lift (« Pane X soulevé — flèches pour cibler, Entrée pour déposer ») / move (cible + action prévisualisée : « à gauche de Y — split vertical », polite) / drop (assertive, résultat) / cancel (assertive) — patron WAI-ARIA drag ; **drop dans une AUTRE fenêtre** : le focus suit vers la fenêtre cible, l'origine annonce le départ.
- **Tactile** : la boussole a un mode de sélection **sans hover** — pendant l'appui long, glisser SUR la zone la sélectionne (les 5 zones sont ≥ les cibles 44 px), le relâché dépose ; pas de second doigt requis.
- **Erreur/chargement par pane** : le réconciliateur **contient** les throws par contribution (render/update → carte d'erreur pane-locale : titre, réessayer, log — layout et voisins intacts ; généralise l'isolation d'item de `zone-host.ts:63-64`) ; squelette générique pour les montages async (primitive unique ; la chart garde ses états display).
- **Focus** : `requestFocus()`, focus-follows-click, retour de focus à la fermeture ; `focused?` persisté (§14).
- **Lisibilité** : contenu jamais déformé (peau-only, bande §5.2) ; plancher §7 en spatial ; contraste WCAG sur texte (le translucide ne passe jamais sous les seuils).
- **i18n/RTL — non-but déclaré** : produit FR/LTR. Si `dir=rtl` un jour : deux points miroirs seulement (sémantique gauche/droite de la boussole §12, côtés de dock par défaut) ; l'ordre des onglets suit le DOM.
- **Latence** : feedback instantané (point saisi 1:1, DOM-follow frame 1) ; le live n'est jamais figé sans indication.

---

## 18. Dépendances & frontière technique

**Aucune API externe, aucun service réseau, aucune nouvelle dépendance npm.** Tout est plateforme :

| Besoin | Moyen natif |
|---|---|
| Rendu peau / quads / splits | **WebGPU** (le render worker existant, `chart-3d/webgpu/`) |
| Capture de contenu | **Canvas2D** (replay mesuré) + `copyExternalImageToTexture` + `ImageBitmap` (saut de thread) |
| Multi-fenêtre (§13bis) | `window.open`, **BroadcastChannel**, **SharedWorker** (+ Worker dédié en dégradé), **Web Locks** (leader/tombstones/fencing), **MessagePort `close`**, **ServiceWorker** (notifications via leader), **Window Management API** (optionnelle) |
| Persistance | **IndexedDB** (hub, lock-fenced) + **localStorage** (legacy `wos-zones`/`wos-toolbar`, migration one-way) |

**Choix délibérés de NE PAS prendre de lib** :
- Pas de `html2canvas` → replay de boxes mesurées maison (~250-400 l), fidélité sous lint (§3).
- Pas de moteur physique → le soft-body fait **~250-300 l** (pas fixe, pins à vitesse héritée, settle forme close, gardes) ; XPBD (Macklin 2016) = chemin de migration nommé si des contraintes s'ajoutent un jour.
- Pas de lib de docking (golden-layout/dockview) → elles possèdent leur DOM et leur persistance (incompatibles réconciliateur + substrats texture/spatial + hub), et **D1 exige des rects JS autoritaires pré-paint** (jamais de readback DOM — le thrash documenté du donor `editor.ts:3916`). *(I-LM1 n'était pas la vraie raison — son golden borne le stack chart-interne.)*
- Pas de XState → statechart maison typé ~150 l + effect-runtime ~100 l (§2bis).

**Hors périmètre** : les flux de données (order book, watchlist) sont du **contenu de pane** (I-LM4) ; le pipeline candle live existe (`chart/live.ts` — migré AU hub, §13bis).

**Dépendance plateforme forte** : WebGPU — sans lui la **chart** est non supportée (D9) ; le layout SOLIDE/DOM reste fonctionnel mais le produit ne l'est pas. Window Management API = optionnelle (dégradation gracieuse §13bis).

---

## 19. Où se concentre la complexité

La difficulté est **concentrée et isolable**. La pièce genuinement nouvelle n'est pas le diff (keyed, borné, DOM-only) : c'est le **contrat de fidélité de la capture** (replay mesuré + lint de styles + goldens SSIM — §3) et la **glu de threading** (compositeur sur le render worker, §16). Le reste généralise du livré : le 8-zones est un prototype fonctionnel (montage par slot, boucle réactive unique, isolation d'erreur), la caméra est une pure fonction d'un rect (`makeCamera` — splits = zéro math nouvelle), la base multi-instance est **livrée** (§10.3), `setClip` est la graine de `region()`, le POST-pass est la graine du grade-2b, l'arbre n-aire rend ses opérations triviales (§10.1), et le soft-body en deux phases est golden-pinnable. Les contraintes transverses sont résolues par conception : perf via DOM-follow + capture coalescée + gouverneur ; a11y via DOM-monté-en-geste ; déterminisme via commit-at-release + commandes auto-contenues. **Tout est phasable** (§20).

---

## 20. Échelle d'implémentation (mappée sur P-LM)

> Bâti en **TS dans `src/layout/`**, sur le tronc post-restructure. Cores PURS d'abord (node-testables), intégration ensuite. **Palier 0 (transversal)** : le lock `wos-db-writer` + le schéma §14 versionné — la persistance a un écrivain unique dès le premier octet écrit, même mono-fenêtre.

1. **P-LM cœur (logique)** : `slots` + `contribute/revoke` + **réconciliateur** (diff keyé + feuilles îlot + uids §3) + PORT (révocation) + statechart + effect-runtime + context-bus + store/persistance (§14, migration goldée) — en généralisant le 8-zones. *Zéro viscéralité.* La suite de propriétés du diff est le gate.
2. **Docking solide** : `split-tree` n-aire + mins + solver device-px + `resize-controller` + `resize-scheduler` + drop déterministe (boussole §12, snaps nets sans physique) + templates/stash (§12bis) + le premier chrome LM en vnodes (boussole, barre d'onglets). Déjà > l'état actuel, accessible.
3. **Couche liquide** : `matter-state` + `soft-body` (pas fixe + settle forme close) + `capture-replay` + `substrate-texture` + compositeur sur worker (armé/désarmé) + peau bande grade-1 + gouverneur (§16.1). **Le skin-lab H1-H5 passe AVANT le gel de §5/§7.**
4. **Profondeur** : ombre analytique + fusion smin + grade-2a/2b + frost conditionnel (§5.5) + gel depth-swap onglets.
5. **Spatial** : `panequad` deux-familles + tri peintre β=0 + `camera.unproject` (pure, event-time) + ancrages + LOD projeté + plancher + re-capture rects sales + « remonter ».
6. **Splits chart** : `chart-view` + `chart-split-controller` + `region()`/snapshot cellules + factoring drawScene (4 tentacules §10.3) + streams par cellule — sur la base multi-instance livrée.
7. **Détachement** multi-fenêtre (§13/§13bis — hub complet, présence, rebase). Trivial à couper si non voulu.

Chaque palier est **déployable et utile seul** ; les effets s'ajoutent sans jamais bloquer la lecture.

---

## 21. Idées additionnelles (genuinement optionnelles, off par défaut)

- **Forces organiques & clustering** : magnétisme doux entre panes affins ; double-secousse = auto-arrange force-directed.
- **Onglets — variante exagérée** : la pile de feuilles de gel **visible** (le depth-swap sobre est, lui, le défaut committé — §12).
- **Profondeur sensible à la pression** (stylet/trackpad force) : presser un pane *dans* la chart (z−).
- **Rails magnétiques** sur les cibles de dock (l'attraction continue pendant le drag — distincte du score de proximité committé §12, qui garde seul le nom « gravity well »).
- **Reflow live** (variante du défaut aperçu+settle §12) : la grille se ré-agence en continu sous le curseur — opt-in.
- *(calme trading)* viscosité adaptative à la vélocité du marché ; ripple discret sur gros tick.

---

## 22. Stratégie de test (par module — les gates du chantier)

| Module | Tests (adversariaux inclus) |
|---|---|
| layout-store | goldens de commandes ; propriétés : apply/invert round-trip, rebase idempotent, undo-redo-undo, commandes auto-contenues (replay bit-exact d'un log avec policy mockée ≡ live) |
| statechart | lints de table (§2bis : couverture events, atteignabilité, cibles) ; never-check compile-time sur les états ; ré-entrance RTC + chaîne « Calme » (settles durée 0) ; abort-après-rAF-en-file ; fuzz arms==aborts+complétions + zéro-pending-après-idle ; continuité de ressources (re-grab garde texture/ressorts) + hystérésis ; facade périmée → no-op déterministe ; les 4 évictions ; matrice de révocation PORT ; double-fire ; kbd×pointer supersession |
| réconciliateur | propriétés (paires d'arbres aléatoires bornés, mutations keyées → patch → deep-equal) ; idempotence zéro-mutation (MutationObserver) ; reorder keyé ; feuilles îlot (mount/unmount, jamais re-créées sur reorder) ; uid des répétables |
| capture-replay | goldens SSIM capture-vs-screenshot (texte wrappé, DPR 1/1,5/2, mid-scroll, icônes svg, sous-arbres hidden) ; lint du sous-ensemble de styles ; round-trip premultiplied/srgb (fondu sans couture) ; pool (réutilisation, caps, flush hystérésis) ; course fast-flick (drag confirmé avant capture → DOM-follow sans trou) ; capture-survit-hidden |
| split-tree / solver | propriété d'exactitude de tuilage à DPR {1, 1,25, 1,5, 2, 2,6, 3} (Σ spans = canvas, 0 chevauchement) ; idempotence de forme canonique + imbrication même-axe intypable ; proportionnalité de fermeture ; cascade min-size + chaîne de poussée ; fuzz 10k ops (dérive des poids bornée, renormalisation) ; round-trip sérialisation byte-golden + golden de migration wos-zones ; fold order épinglé (solve bit-identique cross-fenêtre) |
| soft-body | T1-T10 : déterminisme à pas fixe (trace goldée) ; invariance au schedule de frames ; ISOLATION store (log de commandes identique physique on/off + zéro import soft-body→layout-model) ; assert d'enveloppe de stabilité (grille ω, h) ; exactitude des pins + handoff de vitesse ; rigidité de corde du coin ; corpus anti-auto-intersection ; golden d'exactitude du settle (finit bit-exact sur rest[]) ; clamp de déplacement ; throw : atterrissage p_land reproductible sur flux de pointeur enregistré |
| skin / compositeur | harnais H1-H5 (§5.2, barres à battre) ; goldens headed de la frame settlée (D6) ; assertion rigidité des glyphes (H3 : 0 diff par boîte après recalage de translation, 0 chevauchement de boîtes) ; chaîne premultiply sans double-assombrissement ; probe résidence 0-octet au repos (compositeur désarmé, pool flushed) ; submit-count == 1 par frame d'interaction ; boucle de rétroaction grade-2b (2 panes 2b chevauchants — jamais sa propre peau) ; flip du reroute chart byte-identique au settle |
| drop / boussole | propriété de totalité de partition (chaque px → exactement une zone, cellules dégénérées fuzzées) ; vecteurs diagonale de coin ; frontières 175/176 + 95/96 px par pointerType ; tiers de tie-break T-junction ; séquences d'oscillation d'hystérésis ; déterminisme d'atterrissage sur flux enregistré ; hit-test sur géométrie settlée (l'aperçu ne modifie jamais la cible) |
| templates / stash | cycles 8→2→6 goldés (stabilité position+MRU) ; IoU matcher (chevauchements construits) ; commande de switch = une entrée d'undo (inverse exacte) ; vignette avant suspend ; round-trip placeholder byte-préservant ; restore-viewport-réduit (passe de contraintes) |
| hub / multi-fenêtre | propriété : N fenêtres × interleavings de commandes × délais ack/durable aléatoires ⇒ état ≡ référence séquentielle ; crash-replay autour d'append/compaction (fake-IDB node) ⇒ état préfixe, tail idempotent ; fencing deux-écrivains ⇒ un seul écrit ; drill de régression de rev (respawn sur snapshot vieux) ⇒ convergence par re-soumission ; failover leader gelé (freeze/steal) ; undo par-acteur cross-fenêtre (Playwright 2 fenêtres) ; supersession de build (drain doux) ; probe « interaction ne traverse jamais » (0 message hub entre pointerdown et pointerup) |
| region / snapshot | round-trip unproject en propriété (β/yaw/zR sweep, node-pure) + bords zR=±zLim/non-finis ; clamp region + tuilage sans couture aux DPR ; golden 1-cellule byte-identique au pré-splits ; streams par cellule (skip S5 tenu à N cellules : 0 octet candle sur redraw caméra) ; tier=max (une cellule inclinée arme le relief, hystérésis de relâche) |
| spatial | batterie 14 items : golden peintre≡depth à β=0 ; probe 0-MSAA/0-depth avec pane parqué ; probe 128 Mo au repos à 4 panes parqués ; propriété de clamp depthMap (±1e9/NaN/−0) ; positivité de w sur le domaine de poses ; stabilité pixel du billboard sous pan/zoom/rotation (émission clip directe) ; hystérésis du plancher (pas de battement full↔proxy) ; re-capture rects sales ≤ budget ; anchorMode round-trip persistance ; badge live à saturation ; Calme-parqué (placement préservé) ; « remonter » clavier ; LOD-cull suspend/resume ; zNorm re-clamp au restore |
| safe-area / labels | computeSafeInsets ×4 bords (généralisation du test bottom-inset livré) ; chaîne de candidats déterministe (mêmes obstacles ⇒ même placement) ; fold padT : golden I-LM1 étendu (inset entier fondu dans padT, chaîne byte-identique) ; seuil 30-40 % |
| gouverneur | oscillation interdite (charge en créneaux ⇒ pas de flip-flop) ; restauration obligatoire (défauts verrouillés de retour après pic) ; télémétrie des rungs ; scène drag-in-flight au harnais beat-apichart |
| a11y | script d'annonces SR (lift/move/drop/cancel, cross-fenêtre) ; docking 100 % clavier (spec) ; AT-pendant-drag (DOM monté, focus header) ; carte d'erreur par pane (throw contenu ⇒ voisins intacts) |

---

## Invariants préservés & frontière

- **I-LM1** — soustraction sérielle IEEE-754, jamais pré-sommée (le golden `panes.test.mjs` *prouve activement* la divergence) : elle borne le **stack chart-interne** (`pane.below[*]`, absorbé tel quel) ; le solver fenêtre généralise la **leçon** (ordre de fold épinglé, bords device sériels — §10.1) sans toucher ces goldens.
- **I-LM2** — `query`/géométrie + transitions de statechart **pures et node-testables** (§22).
- **I-LM3** — **coût zéro si vide / au repos** : slot sans contribution ⇒ 0 DOM ; TOUT état settlé ⇒ 0 frame (y compris épinglé — frost statique ; y compris spatial parqué — redraw seulement avec la chart) ; compositeur désarmé + pool flushed à l'hystérésis ; frost CSS seulement sur fond statique prouvé (§5.5).
- **I-LM4** — **ownership strict**, relu via les deux régimes (§1) : le LM possède la disposition (et l'occlusion §15.1, le stash §12bis) ; le substrat possède ses pixels ; la policy de contenu (default-fill) tourne au dispatch, jamais dans le reducer (§12bis).
- **Frontière** : `chart.overlay.*` = chrome ancré-écran ; ce qui suit les coordonnées chart passe par CANVAS. Le **mode spatial** est l'unique franchissement, explicite et réversible. Physique/peau = display-only : jamais une entrée du store (commit-at-release §12 ; test d'isolation §22).
