# GUIDE — utiliser le pilier AFFICHAGE de Flux

> **Guide d'auteur** (panes, scènes, dashboards, viz, 3D, jeux). La **spécification de conception** est dans [`DESIGN-flux-display.md`](DESIGN-flux-display.md) ; ce guide montre **comment s'en servir, comment ça marche, comment ça se configure**. Tout est **post-v1, additif** ; les exemples suivent la grammaire gelée (une seule flèche `->`, `match`/`variant`, `record`/`vec`, `with {}` postfixe, la compréhension `for X in COLL { enfant }`, et `scene{}`).

## 1. Le modèle mental — DÉCRIRE une scène, l'hôte PEINT

Tu ne touches **jamais** le DOM, le GPU, ni un contexte de rendu. Tu **décris** une scène — une valeur `ui`, fonction pure de ton `Model` — et l'**hôte la peint** (il compile ta scène en draw-list, l'assainit, et la rend en SVG/DOM net pour le 2D ou en WebGPU pour le 3D). L'entrée (clavier, pointeur, tick) te revient comme un **`msg`** typé que tu traites par `match` dans `update`.

```
  DÉCRIRE ───────────────▶  l'HÔTE PEINT ───────────────▶  RECEVOIR (entrée)
  view(m) = uiElement        compile en draw-list           chaque clic/touche/tick = un msg
  une scene{} / des widgets   assainit · diffe · peint       → match dans update (pur)
```

Trois conséquences :
- **Une scène est une fonction PURE du Model** — rejouable bit-à-bit. La même `(init, [msg])` reconstruit la **même** scène, sur n'importe quel appareil ⇒ un jeu-en-pane est rejouable frame-exact (le rejeu déterministe = base de l'anti-triche ; la non-falsifiabilité d'un score demande le grader serveur, §7).
- **Tout est borné** — chaque conteneur a un cardinal const, chaque `for` itère une collection bornée ; la **taille de la scène est calculable au compile** (pas de scène qui explose, pas de fuite).
- **Une scène couvre 2D ET 3D** — `rect` et `mesh` cohabitent dans la même valeur `ui` ; le 2D va en SVG net, le 3D en GPU, sans que tu changes de langage.

## 2. Les briques — quand utiliser quoi

| Brique | Pour | Forme |
|---|---|---|
| **Primitives** `dot circle rect text line path sparkline backdrop …` | dessiner | dans une `scene{}` |
| **Primitives 3D** `mesh camera light material billboard` | une scène 3D | dans une `scene{}` à coords `world3D` |
| **Conteneurs** `col row grid stack panel leftRail …` | le chrome d'app (dashboard, menus) | dans `view(m)` |
| **Composition** `for X in COLL { enfant }` · conteneurs `col`/`row`/`grid` · `repeat n as i {}` | mapper / regrouper / répéter | `for` = enfant de scène/vue ; `repeat`/`group{}` au niveau statement (pas des `uiChild`) |
| **Fenêtres** `chartView` · `paneView` · `sceneView` | brancher un plan dans la vue | dans `view(m)` |
| **Transition** `tween` · `morph` · `focus` · `flash`/`pulse` | animer | sur une primitive / la vue |
| **Entrée** `on keydown(c) -> …` · `OnKey`/`OnPointer`/`OnFocus` | recevoir clavier/pointeur | dans `subs(m)` ou `on …` |

Règle de poche : **chrome d'app → conteneurs `ui` + `chartView`** · **dessin sur la chart → une `scene{}` dans `overlay:`** · **viz/jeu autonome → `sceneView`** · **3D → des `mesh` dans `sceneView(space: World3D)`**.

## 3. Recettes

### (a) Annoter la chart — une `scene{}` en overlay
La scène est évaluée **par barre** (`bar.i`/`close`/`volume` sont des signaux par-barre) ; `when cond : child` émet 0 ou 1 enfant :
```
def vol_marks(N) = scene {                       // les when sont des enfants DIRECTS (group est un statement, pas un uiChild)
  when volume > sma(volume, N) * 2 :
    dot { at: (bar.i, high), r: 4, fill: token.spike, glow: throb(0.4) }   // marqueur (position prix), pas une extension volume
  when ema(close, 9) cross_up ema(close, 21) :
    triangle { at: (bar.i, low), r: 6, fill: token.bull }
}
app chartPane { view(m) = chartView("main", asset: m.sym, overlay: vol_marks(120)) }   // overlay = canal CANVAS→pane
```
`cross_up` est l'**infixe** gelé (jamais `.crossUp(…)`) ; `glow: throb(0.4)` est cosmétique (compositeur), la **position** est dans l'oracle.

### (b) Un dashboard — conteneurs `ui` + `sparkline`
Les membres `view`/`update`/`subs` vivent dans un `app NAME { … }` ; leur corps suit `=` (`view(m) = uiElement`, jamais `-> ui {}`). Les couleurs sont des **tokens** :
```
app markets {
  view(m) = col(gap: 12) {
    text { content: "Marchés" }
    grid(cols: 3) {
      for a in m.assets.mask(m.live) {              // un col-tuile par actif (le corps splice ses enfants)
        col {
          label(content: a.name)                     // label/badge = expressions ui (calls), pas des primitives
          sparkline(a.key)
          badge(content: fmt.pct(a.chg), tone: if a.chg > 0 then token.bull else token.bear)
        }
      }
    }
  }
}
```
`m.assets.mask(m.live)` itère un **slotmap borné** (na-aware) ; `col`/`grid` sont des **conteneurs `ui` gelés** (plan APP §4, des `uiElement`) — `group` est un *statement* CANVAS, jamais un enfant de conteneur.

### (c) Une viz custom — `sceneView` + `for` borné
```
def corr_heatmap(c) = scene {           // c.cells : vec(record{ v: ratio }, 144) ; grille 12×12 CONST (cols = littéral)
  grid(cols: 12) {
    for cell in c.cells { rect { fill: Solid(mix(token.cold, token.hot, cell.v.norm(-1, 1))) } }
  }
}
app vizPane { view(m) = sceneView(target: "viz.corr", tree: corr_heatmap(m.corr), space: Screen) }
```
`norm`/`mix` sont des combinateurs de signal gelés ; le cardinal `N` est **const** (budget calculable au compile).

### (d) Une scène 3D — `sceneView(space: World3D)` + `mesh`/`camera`/`light`
Un point 3D s'introduit par `pt3(x,y,z)` ; `geom` est une forme bornée (`box`/`sphere`/`surface`) ou une `meshRef` allowlistée :
```
def book3d(m) = scene {
  camera(at: pt3(0, 6, 14), target: pt3(0, 0, 0), fov: 50, projection: Perspective)   // fov en degrés
  light(kind: Directional([0, -1, -0.3]), color: token.scene_key, intensity: 0.8)   // charge directionnelle (vecteur)
  for lvl in m.book.mask(m.live) { mesh(
    at:   pt3(lvl.slot - m.mid, lvl.depth.norm(0, m.cap) * 0.5, 0),
    geom: box(0.6, lvl.depth.norm(0, m.cap), 0.6),
    material: material(albedo: if lvl.side == +1 then token.bid else token.ask, roughness: 0.6)
  )
}
app bookPane { view(m) = sceneView(target: "pane.book", tree: book3d(m), space: World3D) }
```
`lvl.side == +1` discrimine la sorte scalaire `dir` **par égalité** (jamais `match`/`<`). Un matériau custom a **deux voies** (gate `gpu:shader`, jamais de WGSL) : soit un **preset** `material(shader: shader("emissive"), uniforms: { color: token.glow, pulse: 0.6 })` (clé allowlistée) ; soit ta **propre recette** `material(shader: shadeRecipe(myFrag), uniforms: {…})` où `def myFrag(input: FragIn, u: υ) -> Paint` est un `def` Flux **total** (le carve-out `surface(height:)` : `υ` inféré du `def`, jamais une lambda ; le compilateur prouve la sûreté GPU **par totalité** — un shader-recette ne peut jamais hang le GPU). La peinture est cosmétique (strate b) ; un `def` de **géométrie** (`height:`/`disp:`) touchant un `gpu.*` flottant devient strate (b) — barré du picking.

### (e) Un jeu-en-pane — TEA, `OnKey`/`OnTick`, rejouable
L'entrée et le tick reviennent en `msg` ; le `Model` est borné ; `match` exhaustif :
```
variant Dir { Up | Down | Left | Right }
variant Msg { Turned(c: string) | Tick(n: num) | FocusChanged(f: signal) }

app gamePane {
  update(m, msg) = match msg {
    Turned(c)   -> { model: m with { dir: turn(m.dir, c) }, cmds: [] }
    Tick(n)     -> { model: advance(m), cmds: [] }            // advance = producteur de Model ; PRNG seedé → nourriture déterministe
    FocusChanged(f) -> { model: m with { focused: f }, cmds: [] }
  }
  view(m)  = sceneView(target: "pane.game", tree: board(m), space: World3D)
  subs(m)  = [ OnKey(Turned), OnTick(120, Tick), OnFocus(FocusChanged) ]
}
```
`OnTick` journalise un **index ordinal** (n-ième tick, jamais un wall-time) ; le focus est un `msg` journalisé ⇒ rejouer `[msg]` reconstruit la partie bit-à-bit. La croissance du corps passe par le **slotmap** (`vec.setAt` + tombstone `na`, jamais une LHS indexée).

### (f) Animer — `tween` / `morph` / `focus`, avec `ease`
Une transition est cosmétique (pas de repaint) ; `ease` est une courbe consommée par `tween`. Ce sont des **statements** CANVAS/TRANSITION (`on`/`morph`/`focus`), pas des enfants d'une scène-valeur :
```
on switch(asset) -> morph chart over 500ms { ease: inOutCubic ; stagger: 0.3 ; surplus: collapse }
on click        -> focus(view, at: (bar.i, close), zoom: 2.0, over: 600ms, ease: outBack(1.2))
```
`switch(asset)` est un **bord de présentation** fourni par l'hôte (jamais un symbole d'analyse). Le morph lourd par-bougie reste **natif** ; Flux l'orchestre.

## 4. Configurer et styliser

### Coordonnées — le kind déduit l'axe
Un point **data-space** est `(barindex, price)` (kinds vérifiés → axe x / axe prix) ; un point **screen-space** est `(screen.cx, screen.cy)`. Les **mélanger est un `[ErrDim]`** au compile. Pour coller un libellé à `Npx` d'une ancre donnée, c'est l'**ancre composite** gelée `dataSignal + Npx` (le `Npx` est **toujours const**), pas une addition arithmétique. En 3D, l'offset pixel est interdit — utilise un `billboard`.

### Style — props, tokens, `paint`
Toute prop est un **signal** (constante / donnée / animée, même algèbre — zéro API d'animation séparée) : `at size r w h rotate fill stroke width opacity@N% glow blend paintOrder z`. **Couleurs** : tokens theme-aware (`token.bull`…) par défaut ; ou couleur explicite `rgb(r,g,b)` / `rgba(r,g,b,a)` / `hex("#RRGGBB")` (bornée, clampée, *theme-blind*) ; **jamais** une CSS-string libre. Pour un fond riche, la sorte `paint` : `Solid(c: color)` · `Linear(start, to, angle)` · `Radial(center, stops)` · `Texture(assetRef, fit)` (clé allowlistée, jamais d'octets).

### Les deux strates — géométrie vs cosmétique
- **Géométrie** (position/forme/taille/token, dérivée du `Model`) = **dans l'oracle** (déterministe, rejouable).
- **Cosmétique** (`glow: throb(…)`, `at: … + parallax(now())`, scintillement) = **compositeur hôte**, hors-oracle, sans toucher le Model.

Pratique : un effet pur-temps (`throb`/`wave`/`now()`) est toujours cosmétique ; tout ce qui pilote le gameplay/verdict doit venir du `Model`.

### Layout — conteneurs `ui`
`col(gap)` · `row(gap)` · `grid(cols)` · `stack` (gelés, plan APP §4) · `wrap(maxW)` · `flow` (additifs) — des **conteneurs `ui`** (`uiElement` : tête IDENT + bloc d'enfants ; leurs enfants forment un `vec<ui>[n]` à cardinal `n` const), invoqués **en tête de bloc** : `col(gap: 8) { … }` / `grid(cols: 3) { … }`. L'hôte calcule les offsets des enfants (détail de rendu).

### 3D — géométrie et matériaux
`geom` : `box(w,h,d)` · `sphere(r, seg)` · `surface(cols, rows, height: heightFn, disp?: dispFn)` (`heightFn`/`dispFn` = des `def` nommés purs ; `disp:` = déplacement de sommet), ou une `meshRef: "…"` allowlistée. `material` : PBR (`albedo`/`metallic`/`roughness`/`emissive`), **ou** un shader — preset `shader("…")` **ou** recette `shadeRecipe(myFrag)` — + `uniforms`.

### Accessibilité
Chaque primitive `ui` porte un `a11y: { role, label, desc }` optionnel ; une `scene{}` de pixels porte un `describe:` (alternative textuelle). L'hôte centralise a11y, `prefers-reduced-motion`, et le focus clavier.

### Images, vidéo & assets
Une image / texture 2D (`image(assetRef)`, `Texture(assetRef, fit)`) désigne une **clé allowlistée** que l'hôte charge via `asset:load` — **jamais des octets dans ton script** (la texture 3D via `textureRef` de shader est réservée, DESIGN §15 #1). Une URL reçue du réseau peut servir de clé (si son domaine est allowlisté) ; le réseau ne convoie **jamais** les octets de l'image. Le **vectoriel** = la primitive `svg` (ou un asset `.svg`), assaini par l'hôte. La **vidéo/audio** (fichier ou stream) est un **média hôte cosmétique** (hors-oracle, comme le son) : elle ne pilote jamais ton Model. Un **bundle** peut embarquer images/sons/vidéo + sous-scripts (manifeste host-déballé, toujours par clé). *(Détail, streaming & temps-réel A/V = DESIGN §10.8 + §15.)*

## 5. La cible et les capacités (au manifeste)

Le `capabilities:` ne porte que des **CAPREF nus** (`namespace:verb`) ; la **clé de cible** de rendu est un **argument `string`** allowlisté de la fenêtre (jamais une capacité à argument) :
```
app gamePane {
  capabilities: [ gpu:scene3D, input:keyboard, asset:load, sfx, clock ]   // CAPREF nus ; clock GATE OnTick/OnFrame
  view(m) = sceneView(target: "pane.game", tree: board(m), space: World3D)              // "pane.game" = clé allowlistée
}
```
L'hôte **assainit** ta scène avant de peindre : couleur hors-tokens → drop ; `opacity` hors plage → clamp ; shader non gaté / asset hors allowlist → rejet. Tu ne peux ni faire fuiter, ni dépasser ton budget de draws.

## 6. L'entrée

Trois formes, toutes médiées par l'hôte (l'entrée devient un `msg`, jamais un handler DOM) :
- **Signaux tenus** (lisibles comme une série, échantillonnés au rang d'un `msg` journalisé — jamais lus en continu dans un Model qui produit un verdict) : `input.key(code) : signal`, `input.pointer : record{ x, y, dx, dy, buttons }`, `input.wheel`, `input.gamepad(i)` (boutons + **axes analogiques** continus).
- **Événements de bord** : `on keydown(code) -> …`, `on pointerdown -> …` (symboles d'événement hôte, comme `switch(asset)`).
- **`Sub` plein-Model** : `OnKey(C)` · `OnPointer(C)` · `OnWheel(C)` · `OnFocus(C)` · `OnGamepad(i, C)` — chacun porte le **constructeur de `msg`** cible (`OnKey(Turned)`), jamais une lambda.

Le **focus** décide qui reçoit le clavier (un `msg` journalisé `OnFocus(FocusChanged)`, `FocusChanged(focused: signal)` — 1=gagné/0=perdu). **v1 = souris/tactile** via `on hover/click/drag/enter/exit` et les `Sub` `OnChartClick`/`OnHover` ; clavier/pointer-lock/gamepad s'y branchent sans refonte (caps `input:keyboard`/`input:pointer-lock`/`input:gamepad`).

## 7. Déterminisme & anti-triche — le contrat à respecter

Pour qu'un jeu-en-pane (ou tout calcul de verdict) reste rejouable frame-exact, respecte ces règles pratiques :
- **`OnTick` livre un index entier** (n-ième tick) ; le `dt` est la constante `everyMs` du `Sub`. **`OnFrame` livre un `t` CONTINU per-frame** (rAF, sans `everyMs`). *(Les deux sont **gatés par la capacité `clock`** au manifeste — ocap, défaut-deny — comme `OnKey` l'est par `input:keyboard` ; `OnFocus` reste non-gaté, médié par slot.)* Ne route **jamais** `OnFrame` (ni `now()`/`screen`/l'avancement d'`OnRevealProgress`) dans un champ de `Model` lu par un verdict — `[ErrFirewall]`.
- **Une transition n'expose que son bord terminal** (`FocusDone`/`RevealDone`), jamais sa progression `t∈(0,1)` ; ce bord est émis à un **rang-journal dérivé de la durée déclarée** `over:D` (host-planifié façon `After`) — **identique sous `prefers-reduced-motion`** (qui saute la trajectoire, pas l'horaire du bord).
- **Le gameplay décide sur la CLÉ touchée.** `onPick` livre **la seule clé keyée** (`meshKey`/primitive) — la coordonnée d'intersection continue (`world3D` en 3D, `screen` en 2D, device/DPR-dépendante) est présentation et **n'est pas livrée** au callback (un marqueur à la position du pick reste hôte). *(Le `onClick` d'un `chartView` livre, lui, des coordonnées data-space `(bar, price)` — causales, déterministes : distinct du ray-cast.)*
- **Les signaux d'entrée tenus** (`input.pointer`/`input.wheel`/les **axes analogiques** de `input.gamepad`) sont échantillonnés **au rang d'un `msg` journalisé**, jamais lus en continu dans le Model ; décide sur les **bords** (`OnPointer`/`OnWheel`/`OnKey`/`OnGamepad` — un axe par son **franchissement-de-seuil** discret).
- **La taille de ta pane** (`rect()`/`onResize`, des pixels device/DPR-dépendants) et le **survol** (`OnHover`, cadence `mousemove` device-dépendante) sont de la **présentation** : utilise-les pour **disposer/cosmétique**, jamais pour **décider un score** ; pour un gameplay au survol, décide sur les **bords** (entrée/sortie de cellule = franchissement-de-barre), pas sur l'échantillon `mousemove`.
- **Le hasard du gameplay = `OnRand(seed)` / `rand(seed)`** (PRNG entier épinglé), jamais `rand` non-seedé (cosmétique). 

Suis ces règles et rejouer la trace `[msg]` reconstruit le verdict **bit-à-bit**, indépendamment du device, du framerate et du chemin d'animation : c'est le **draw-list logique** (`Model → géométrie`) qu'on rejoue, jamais les pixels GPU. **Nuance honnête** : le rejeu prouve la **cohérence** d'un journal, pas sa **non-falsifiabilité** — un outcome host-poussé (résultat de pick, `OnReveal`) **ou le temps** (compte de ticks/`t`) journalisé comme donnée se re-plie verbatim, donc un **score** qui en dépend passe par le **grader serveur** (re-dérivation hôte : outcome re-dérivé, `elapsed` estampillé-hôte) ou reste **hors leaderboard partagé**, jamais accepté sur la seule foi du journal client (plan APP §3, post-v1).

## 8. Aide-mémoire

```
VUE        view(m) = uiElement        (col/row/grid/panel + chartView/paneView/sceneView)
SCÈNE      scene{ … } : ui            (enfants uiChild : primitives · for X in COLL { enfant } · when cond: child ; repeat/group = statements CANVAS, pas des uiChild)
PRIM 2D    dot circle ring rect square triangle poly line path text image svg sparkline backdrop   (column/X/O = renderPrimitive d'une représentation, pas une primitive de scène)
PRIM 3D    mesh(at,geom,material) · camera(at,target,fov) · light(kind,color,intensity) · material(albedo,… | shader("k")|shadeRecipe(frag), uniforms) · billboard(at,content) (texte 3D)
COORDS     data (barindex, price) · écran screen.* · 3D pt3(x,y,z)  ·  ancre+offset : dataSignal + Npx (Npx const)
STYLE      at size/r/w/h rotate fill stroke width opacity glow blend paintOrder/z   ·   color = tokens (theme-aware) | rgb/rgba | hex("#…")   ·   paint{Solid|Linear|Radial|Texture}
LAYOUT     col(gap) · row(gap) · grid(cols) · stack (gelés, APP §4) · wrap(maxW)/flow (additifs)   (conteneurs ui ; cardinal const)
ANIM       tween(a->b, d, ease) · spring(cible, k?) · morph · focus(view,…) · flash/pulse/shake     ease: linear|outBack|inOutCubic|cubicBezier|springCurve
ENTRÉE     on keydown(c)->… · input.key/pointer/wheel/gamepad · Sub OnKey/OnPointer/OnWheel/OnGamepad(i,C)/OnFocus(C)
PARTICULES spawn · burst(n) · emit rate(taux) S{}  →  POOL à capacité CONST + life: (taux clampé au pool ; cosmétique, hors-oracle)
FENÊTRES   chartView(id, asset?, overlay?: scene{}) · paneView(series) · sparkline(key) · sceneView(target, tree, space)
SÉCU       capabilities: [ gpu:scene3D · gpu:shader · asset:load · input:keyboard · sfx · clock ]   (CAPREF nus ; clock GATE OnTick/OnFrame ; 2D-net = cible par défaut, sans cap)
```

## 9. Pièges courants

- **L'affichage est PRÉSENTATION, pas ANALYSE.** Une scène **lit** l'analyse (via ton `Model`, peuplé par `OnSeries`, lecture seule causale) ; elle ne l'**écrit jamais** et ne lit **jamais** « 3D actif? » (le mode de rendu est un fait d'hôte).
- **`dir` se compare par `==`, jamais par `match` ni `<`** (`lvl.side == +1`). Le `match` est l'éliminateur des `variant` ; `dir` est une sorte scalaire catégorielle-discrète.
- **`for X in COLL { enfant }`** : une seule flèche, un seul `uiChild` (pour plusieurs enfants, enveloppe dans un conteneur à tête IDENT — `col { … }`/`grid { … }` —, jamais `group{ … }` qui est un *statement* CANVAS et non un `uiChild`). La collection est **bornée** (`window(…, N)`, un `vec` déclaré, un slotmap `slots.mask(live)`) — jamais un itérateur d'entiers (Flux n'en a pas : `n` n'est pas une collection), jamais un index de série.
- **Pas de LHS indexée.** Un slot se met à jour par `vec.setAt(v, i, x)` dans un `m with { … }` ; on retire par une **pierre tombale `na`** (slotmap), jamais en compactant.
- **`repeat n` : le compte `n` doit être CONST** (le pilier le resserre à une longueur const-foldée ≤ N_max) — pas un `addExpr` data-dépendant (`repeat floor(m.vol/100) …` = `[ErrSceneBudget]` au compile), pour que le budget d'instances reste calculable.
- **Pas de pipe `|>`, pas de lambda en liaison d'`OnX`, pas de `cap(...)`.** Le chaînage est l'UFCS `.` ; un `Sub`/rappel porte une **référence de constructeur** (`OnKey(Turned)`) ; les capacités sont des **CAPREF nus**.
- **Couleurs = `color` borné.** Tokens theme-aware par défaut, ou `rgb`/`rgba`/`hex("#…")` pour une couleur explicite (bornée, clampée). **Jamais** de CSS/HTML libre (structurellement inexprimable, droppé). Pas de webview/HTML — le dessin libre passe par une `scene{}`.
- **Le cosmétique ne pilote jamais le Model.** `throb`/`now()`/`screen` sont per-frame (compositeur, hors-oracle). Pour qu'un jeu reste rejouable, le gameplay vient du `Model` et du `rand(seed)`, jamais d'un signal de temps.
- **Tes émetteurs de particules sont bornés par l'hôte.** `spawn`/`burst(n)`/`emit rate(taux)` émettent dans un **pool plafonné (plafond const fixé par l'hôte)** ; tu ne déclares que `life:` et le taux/compte (`addExpr`), ce dernier **clampé au plafond** (jamais une source non bornée). Les particules sont cosmétiques (hors-oracle) : elles ne pilotent jamais le Model.
- **L'axe/le format/la légende d'un instrument s'infèrent du kind, tu n'écris rien.** Une série `price[B,Q]` → axe **étiqueté de la devise `Q`** (son UNITÉ, pas un nouvel espace) ; `volume[B]` n'a pas de quote (étiqueté en base) ; deux quotes ≠ (`BTC-USD` vs `BTC-EUR`) ne partagent pas un axe sans conversion (avertissement devise-mixte / `× fx`) ; un montant `money[Q]`/`pv[Q]` se formate par-devise (`fmt.price` quote-paramétré) ; un `fx[Q1/Q2]` s'étiquette comme un **taux**, pas un prix ; la légende lit `meta.kind` (« BTC·USD (Indice) » vs « (Coinbase) »). C'est de la **métadonnée de kind** dont l'hôte infère la présentation (SSOT = `DESIGN-flux-asset-currency.md` §6, consommé par DESIGN-display §6.5) ; l'affichage **lit** le tag, ne l'écrit jamais.
