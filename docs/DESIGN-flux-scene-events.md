# DESIGN — flux scene events (P3-T4) : hit-testing, dispatch, actions, invalidation

> Contrat as-built de la tranche **P3-T4** (signaux per-frame + events→actions, périmètre
> CANVAS — display §9 « v1 = souris/tactile via les événements CANVAS gelés » + §7.2).
> Rulings owner au GO (2026-07-16) : découpage T4.a→d validé ; **spawn-au-plein =
> drop-NOUVEAU + diag** ; **drag v1 = INCLUS** (capture+delta). Les sémantiques HÔTE
> définies ici (table §1, portée de `self` §3) sont de la classe U7/U8 — **à RATIFIER
> en T7** (typage plan complet) ; jusque-là ce doc fait foi.
>
> Pare-feu §3.2.5 INTACT : l'entrée est un flux/événement de PRÉSENTATION — jamais lue
> par l'analyse, jamais un repaint d'analyse, jamais le Model. Tout ce qui suit est
> cosmétique borné ([`SpawnGeom`]/[`HoverEdge`]/[`ObsDeterminism`] display §7.4).

## 1. La table des événements hôte (les 7 gelés en grammaire)

Le plan porte `events[] = { on: SceneEventSpec, do: SceneAction[] }` ; les specs `host`
sont les 7 verbes gelés (`flux.grammar` eventExpr). Sémantique v1 (host-définie ici) :

| verbe | déclenche | charge (graines du fire) |
|---|---|---|
| `enter` | le pointeur ENTRE dans le pane (rect de la vue) | pointeur px |
| `exit` | le pointeur SORT du pane (ou pointercancel/leave — cancel ≡ leave, purge r2) | dernier point DANS le pane |
| `move` | déplacement du pointeur DANS le pane — **coalescé rAF** (≤ 1 fire/frame) | pointeur px |
| `hover` | l'instance SURVOLÉE change **vers une instance** (entrée sur prim, ou passage prim→prim ; prim→vide ne fire pas) | pointeur px + instance (op,row,bar) |
| `click` | TAP sur le pane : pointerup avec déplacement < 4 px (le seuil du pan-zoom widget) depuis le down — **où que ce soit dans le pane** (pas seulement sur une prim) | pointeur px du up + hit pické FRAIS à ce point (null sur le vide) |
| `wheel` | molette au-dessus du pane — **OBSERVATIONNEL** (listener passif : le zoom du chart n'est JAMAIS volé ni preventDefault) | pointeur px |
| `drag` | geste CAPTURÉ : pointerdown **SUR une instance pickable** + déplacement ≥ 4 px, PUIS un fire par move coalescé jusqu'au up/cancel | pointeur px courant + delta cumulé + instance saisie |

- **Bords NETS par frame** (purge r1) : enter/exit se résolvent au process en comparant
  l'état net (dedans/dehors) — un flick sortie+rentrée coalescé dans UNE frame n'émet
  RIEN (la même règle de coalescence que move) ; l'exit porte le DERNIER point dans le
  pane. Un press NON-claimé avorté par pointerleave ne produit jamais de click (le
  press est purgé — consigné, review A INFO-3).
- `every(N bars)` : fire à chaque N-ième barre NEUVE (compte depuis le chargement du
  plan ; l'avance des données pilote). `every(D ms)` : minuterie de PRÉSENTATION
  (horloge rAF du mount, `~` = approx tolère la coalescence de frames).
- `cond` (bord LIVE d'un signal) : la valeur DERNIÈRE-BARRE de la colonne passe
  0/na → ≠0 entre deux nourrissages (advance OU re-matérialisation même-plan).
  L'état d'arête SURVIT au setPlan même-plan (identité) ; le chargement initial
  n'émet JAMAIS rétroactivement (pas de rafale à l'ouverture).

**Arbitrage drag-prim vs pan-chart (idiome du repo, zéro changement chart-side)** :
le patron « claimed by a CAPTURE-phase pointerdown » (chart/index.ts:1613, sprite
arcade). Le mount écoute en phase CAPTURE sur le conteneur du chart ; il ne CLAIME le
press (stopPropagation — jamais preventDefault) **que si** (a) la scène déclare ≥ 1
`on drag` ET (b) le pointerdown hit-teste une instance pickable. Tout autre press
traverse intact (pan/zoom/outils du chart inchangés). Esc n'est pas écouté v1 :
pointerup/cancel terminent la capture.

## 2. Le picking (T4.a) — pick ≡ paint

**Sur les `SceneDraw` PACKÉS** (les octets mêmes qui partent au GPU), en px logiques,
via le MÊME vp que le paint (`space:'data'` ⇒ projeter l'instance par l'affine
[sx,tx,sy,ty] de la vue — la formule verbatim du vs WGSL). Jamais une seconde
résolution de géométrie : zéro divergence pick/pixels possible.

- **Identité** : chaque SceneDraw porte `op` (nœud du plan), `row` (rangée repeat),
  `ib` (bar de chaque instance ; `null` = statique/bar −1 ; longueur 1 = broadcast —
  la règle de clamp des `per`). Poussé EXACTEMENT quand l'instance est poussée
  (les skips na/when ne désalignent jamais).
- **Frontière de hit** (épinglée) : `d ≤ 0` (fill) ∪ `|d| ≤ sw/2` (stroke) sur les
  SDF **verbatim du fs** (disc `|p|−r` ; annulus `max(|p|−r, r₀−|p|)` ; round-box iq ;
  triangle équilatéral = circumradius half.x, pointe HAUT écran ; n-gon régulier
  circumradius) — la feather AA (±0,5 px) est EXCLUE (sous-pixel). Le repère local =
  R(−rot)·(px − centre) (le quad tourne, le fs garde le repère de la forme).
  Capsule : distance point-segment ≤ w/2 (caps ronds ; dégénéré = disque). Mesh :
  point-dans-triangles (verts locaux + ancre/rot d'instance). Tex (texte/image) :
  boîte tournée |local| ≤ half (le quad — kickoff « quad AABB »).
  Le pick calcule en f64 sur les formules f32 du shader : l'écart possible est
  sous-ULP-f32 au bord (consigné, jamais visible à l'échelle du px).
- **Tier det-math** : zéro transcendantal — triangle/n-gon par DISTANCE AU POLYGONE
  CONVEXE (sommets via detCos/detSin, n ≤ 64), `Math.sqrt` licite (IEEE exact).
- **Invisible = non pickable** : une instance dont fill.a ET stroke.a (octets alpha
  des couleurs PACKÉES, opacité du nœud déjà foldée) sont 0 ne hit jamais.
- **Ordre** : painter's order inversé (draws du dernier au premier, instances de la
  dernière à la première) — le hit rendu au-DESSUS gagne.

## 3. `self` & `hover` — l'état de présentation (T4.b)

- **Table gelée (U7/U8 as-built)** : `self = { opacity, x, y, glow }` — les SEULS
  champs (infer SELF_FIELDS) ; `hover : signal`. `set`/`tween` ciblent `self.<f>`
  SANS sélecteur de nœud ⇒ **le store `self` est de PORTÉE SCÈNE** (un record par
  overlay), sauf : une **instance éphémère** (pool/latch) porte SON self (x/y
  SEMÉS au pointeur du fire quand le déclencheur est pointeur ; sinon au store).
  Chemins CONTINUS (purge r2) : l'émetteur **rate** sème chaque beat au pointeur
  COURANT s'il est dans le pane (sinon store) ; l'**ambient** sème TOUJOURS au
  store (le chargement n'a pas de pointeur déclencheur).
- **Base = 0** (doctrine T3 intacte) : sans événement vécu, `self.*` = 0 et
  `hover` = 0 ⇒ **un plan sans interaction packe BYTE-IDENTIQUE à T3** (invariant
  de non-régression épinglé).
- **`hover` lu DANS un nœud** (props/when), résolu au pack : pour une instance
  **per-barre** = « la BARRE est survolée » (via N'IMPORTE quelle prim à cette barre —
  le patron tooltip `when: hover`, sans poule-et-œuf : un nœud invisible n'est jamais
  survolable par lui-même) ; pour un nœud **statique** (bar −1) = le survol de SA
  propre géométrie (op,row). **`hover` hors contexte de nœud** (valeurs d'action) =
  le survol scène (une instance quelconque survolée).

## 4. Actions & pools (T4.b)

- `{a:'pool', pool}` : émet dans le ring PRÉ-DIMENSIONNÉ du pool (cap =
  SPAWN_POOL_CAP host-fixe, compté au budget) — spawn = 1/fire, burst = n/fire,
  rate = r/s (accumulateur rAF, clampé). **Plein ⇒ drop-NOUVEAU + compteur diag**
  (ruling owner ② — cohérent push-à-plein vec). TTL = `life:` (ms wall-présentation
  ou barres-données) ; expiré ⇒ slot libre. Zéro alloc steady (ring + Float64Array).
- `{a:'nodes', nodes}` : **LATCH singleton** — chaque nœud template référencé a AU
  PLUS UNE instance vivante (le re-fire la RÉARME) ; `life:` présent = TTL, absent =
  persistant (le « toggle de visibilité de SON PROPRE rendu » admis, lang §8.6).
  Budget-exact : le producteur compte déjà 1 instance par nœud d'action.
- `{a:'set', path, v}` : écrit le store self (settle immédiat).
  `{a:'tween', path, from, to, over, ease}` : v1 = settle-à-`to` immédiat +
  enregistrement (from/over/ease) — **T5 interpole** (la pair→settle-b de T3).
- `{a:'effect', fx, target, props}` : transitoire de SCÈNE à TTL (`over:`, défaut
  300 ms) — `flash` = voile plein-pane (color, alpha de base 0,25 × amp) VISIBLE dès
  T4 (l'e2e screenshot-diff le prouve) ; `bounce`/`pulse`/`shake` = état actif
  tracké (transform = animation ⇒ T5), consigné.
- **Templates d'action/pool EXCLUS du pack retenu** : le packer saute les nœuds
  référencés par pools[].prim et {a:'nodes'} (ils ne vivent QUE comme instances
  éphémères). Gap latent T3 fermé (un plan à pool dessinait sa prim statiquement).
- **v1 : 1 draw PAR instance éphémère** (consigne des commits feat/bench T4.b) —
  le batching per-op des instances d'un même pool = backlog bench-first T4.c/T6.
- **ambient[]** : appliqué au chargement du plan — set/tween une fois, spawn/burst
  une fois, rate = continu. Jamais re-déclenché par un re-feed même-plan.

## 5. Invalidation sélective (T4.c) — les 3 classes §7.2, par draw

- Clés de stream STABLES par (op, row, sous-draw) — `flux:{op}:{row}:{sub}` (les
  clés positionnelles T3 shiftaient tout au moindre toggle).
- Classe par draw, dérivée de SES dépendances d'état :
  **STATIQUE** (aucune dépendance d'état touchée) ⇒ re-servi upload:'skip' intact ;
  **UNIFORM-ONLY** (seule l'opacité NIVEAU NŒUD dépend de self/hover) ⇒ alpha du
  draw recalculé, streams intacts (l'uniforme est réécrit CHAQUE frame par le
  renderer — gratuit) ; **REPACK** (géométrie/instances dépendent de l'état touché :
  when:hover, at:(self.x,…), couleurs per-instance) ⇒ repack DU SEUL nœud sale.
- Données/vue sales ⇒ repack plein (l'optim pan data-space reste au backlog
  bench-first T3). Éphémères ⇒ mêmes clés `flux:{op}:{row}:{seq}` sous LEUR op
  (fraîcheur par-op ; `fluxV:` = verts de mesh), scène intacte (as-built purge r1 T4.c).
- **Horloge & discipline d'énergie** : t = timestamp rAF du mount (présentation
  pure, injectable aux tests — jamais Date.now()). La boucle rAF ne TOURNE que si
  (éphémère vivant ∨ every-ms en attente ∨ effet actif ∨ rate actif) — un chart au
  repos reste à ZÉRO frame (exactement T3).
- Bench §9 : hover-steady = 0 repack (uniform-only ≤ quelques µs) ; transition
  hover = repack du seul nœud touché.

## 6. Découpage & état

- **T4.a** : scene-events.ts (géométrie de pick + runtime de dispatch pur) ;
  identité (op/row/ib) au packer ; couture d'entrée au mount (capture-phase,
  coalescence rAF, dispose 0-listener) ; matrices de picking + dispatch ; blindage
  sweep 573 mutants (TRIAGE scratchpad/t4a-sweep/). Sémantiques v1 CONSIGNÉES au
  blindage : hover STALE entre deux moves après un repack de données (la revalidation
  = T4.b/c) ; pré-render (vue nulle) = pas de pane = aucun événement ; press
  mono-pointeur (isPrimary) ; l'état de bord (hover/cond) SURVIT au re-feed même-plan.
- **T4.b** : pools/latches/effets/self store vivants + exclusion templates +
  résolution hover/self au pack (contexte présentation injecté, défaut = base T3).
- **T4.c** : classes d'invalidation + clés stables + minuteries/every + énergie.
- **T4.d** : e2e (click→flash screenshot-diff, hover→état), blindage sweep,
  2-streak final, HANDOFF amendé, push 4 refs.
