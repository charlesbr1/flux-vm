# DESIGN — flux scene ANIMATION (P3-T5-core : le compositeur de la scène retenue)

> Contrat normatif de la tranche T5-core (2026-07-17). Périmètre : animer la strate-b
> (bases T3 → courbes), interpoler les tween T4 (trace 4 slots posée), alphaMul, stagger,
> cibles d'effet au-delà du voile global. La VIDÉO zéro-copie = worktree T5-vidéo (brief V5),
> hors de ce doc. Rulings owner gravés §0. Fait suite à DESIGN-flux-scene-events.md (T4).

## 0. Rulings owner (2026-07-17, AskUserQuestion ×4 + amendement cible)

1. **Découpage** : T5.a (contrat + extraction, lang) → T5.b (transport GPU) → T5.c
   (couture overlay/pack/events) → T5.d (clôture). 2-STREAK sur a/b/c ; d = A + B-clôture
   (patron T4.d).
2. **Pick sous animation = HYBRIDE repos/état** : strate-b infinie/périodique (wave/throb/
   pulse…) picke la géométrie de REPOS (le standard layout-box) ; l'état FINI (tween/self —
   transport CPU) picke la valeur COURANTE interpolée (c'est ce que le pack sert) ; les
   effets restent non-pickables (règle T4.a inchangée). Nuance consignée §8.
3. **Cible des effets = `target:` EXPLICITE + défaut hit-pane** : le slot cible EXISTE
   déjà (grammaire `EffectStmt { verbe nbPostfix? Block? }`, action `{a:'effect', target}` —
   mort au runtime T4.b). v1 : target = **string const = la `key` d'un nœud déclaré**
   (réutilise `node.key` existant, adjudication T2 — zéro concept de nommage neuf) ;
   target const inconnu = `ErrArg` au compile ; non-résolu au runtime = abstention.
   **Absent** : bounce/pulse = l'objet FRAPPÉ du fire (l'instance du hit), repli scène
   entière si le fire n'a pas de pointeur ; shake = le pane entier. Avec target : les
   3 verbes ciblent CE nœud.
4. **Réouvertures v1** : OUI `wave(sin|tri|saw, amp, T)` (le token waveKind se ré-encode
   en gen-0-arg — le patron EXACT de l'ease de tween, draw.ts TweenSig) + OUI **fix du
   settle sweep/tween** (scene-pack `genBase` rendait `args[1]` = la DURÉE ; la loi est
   « settle = côté b de la pair ») ; NON paire-nue-à-la-naissance (`r: 6->24` reste
   settle b) ; NON pick/spring/hold de COULEUR (canal colorMix → registre T6-runtime/T7).

## 1. Les deux transports (routage par coût — doctrine lang §5 perf)

**Transport A — compositeur GPU (per-draw uniforms + courbes in-shader).** Pour la
strate-b infinie/périodique et les transitions finies des PROPS, les effets, le stagger.
Les streams d'instances ne changent JAMAIS de layout (strides/offsets du pick T4.a
intacts, upload 'skip' intact) ; l'animation voyage en UNIFORMS per-draw (l'uniforme est
déjà réécrit à CHAQUE draw par le renderer — coût nul) ; le vs/fs applique la courbe.
Per-frame CPU = quelques flops PAR DRAW (phase/progress), la classe de coût de l'alphaMul
existant. C'est le « compositeur hôte (WAAPI/CSS/GPU, 0 JS/frame) » de display §2.2 —
zéro repack, zéro re-upload.

**Transport B — CPU borné (les tween T4 sur self).** Le provider `pres.self` rend la
valeur INTERPOLÉE de la trace 4 slots ; pendant un tween vif, `needsFrames` = true et
chaque frame marque `dirtySelf` ⇒ **la machinerie T4.c existante** route : opacité nue =
route alpha (d.alpha, 0 repack) ; x/y/glow = repack sélectif des seuls nœuds dépendants.
Borné par construction : un tween FINIT (≤ overMs) et settle EXACTEMENT à `to`.

**Hors-scope v1 (→ registre)** : `now()` en valeur (reste base 0) ; `rand`/`pick`
non-seedés (hasard ≠ courbe) ; K per-instance (amp = feed) ; anim dans `when` ;
scale de GROUPE animé (la limitation per-row T7 le couvre) ; paires de PEINTURE animées
(colorMix).

## 2. L'invariant central — courbes normalisées, bake zéroé

**Toute courbe T5 est un `c(u)` normalisé** : les finies ont `c(u ≤ 0) = 0` EXACT
(le départ EST le bake packé — outBack(0) rendrait un ε flottant, gardé) et
`c(u ≥ 1) = 1` EXACT (loi du settle byte-exact — le précédent reveal `ease(1) = 1`) ;
les périodiques sont bornées (throb/ramp ∈ [0,1], wave/noise ∈ [−1,+1]).

**Peint = packé + K·c(clock)** : pour chaque programme extrait, le pack bake le terme
animé à `c = 0` (le « bake zéroé » : sweep bake le côté a, throb bake la base sans
oscillation, opacité animée bake 1 côté couleurs et la courbe passe par alphaMul) ; le
shader ajoute `K·c(clock_i)` au SLOT (delta additif), ou multiplie pour l'alpha. K est
DRAW-UNIFORME (const au plan) — c'est ce qui rend le delta indépendant des valeurs
per-instance (l'additif commute avec le per-barre).

**Settle-rebake** : quand un programme FINI atteint u ≥ 1, l'overlay marque l'op sale
UNE fois ⇒ repack NORMAL (genBase = la loi du settle, fixée par le ruling ④) + programme
effacé. Post-settle, les octets packés ≡ un plan sans animation en vol (pick exact,
'skip' repris). Les périodiques ne settlent jamais (programme permanent tant que visible).
**Le drain settlePending et un repack de scope PARTIEL la même frame S'UNISSENT dans
freshOps** (purge r10 : le remplacement jetait l'op rebakée — ses octets côté b
restaient en 'skip', le GPU re-servait le côté a slot éteint = pick ≠ paint persistant).
**Les marques settled d'une frame sont COMMITÉES APRÈS la boucle des draws** (purge
r12 : un nœud multi-draws — path : fill mesh + contour seg, MÊME genRef/rangée —
voyait le 1er frère poser la marque puis peindre côté b [slot clock≥1] et le 2e la
voir fraîche ⇒ octets stale côté a = UNE frame de double-image ; différées, tous les
frères écrivent leur slot à la frame du settle, le rebake draine à N+1).
**Le settle est PER-RANGÉE** (purge r3) : la clé est (genRef, rangée) → t0 du settle —
les éphémères ont un t0 per-instance, la 1ʳᵉ settlée ne force plus ses cadettes (le
bake per-rangée : settlée → genBase, en vol → côté a) ; un t0 RE-BASÉ (respawn même
rangée, latch re-armé, compaction) dé-settle = la courbe REJOUE (réconciliation
d'identité au wrapper du pack + filet t0 au render). setPlan(null)/dispose éteignent
TOUT le compositeur (epoch/settled/springs/pending/animLive — jamais un rAF fantôme).

## 3. La table normative des générateurs (courbes v1)

| gen | clock | c(u) / c(φ) | K | notes |
|---|---|---|---|---|
| `ramp(d?)` | u = (t−t0)/d, d défaut 300 ms | u clampé [0,1] | valeur du pattern | fini ; settle 1 |
| `sweep(a->b, d)` | u | ease implicite `smooth` (t²(3−2t)) | b−a (slot-space) | fini ; bake a, settle b |
| `tween(a->b, d, ease?)` | u | ease nommée (défaut smooth) | b−a | fini ; ease = gen-0-arg du plan |
| `throb(T?)` | φ = frac((t−t0)/T), T défaut 1 200 ms | (1−cos 2πφ)/2 ∈ [0,1] | pattern | périodique |
| `wave(kind, amp, T)` | φ | sin : sin 2πφ ; tri : 1−4·\|frac(φ+¼)−½\| ; saw : 2·frac(φ)−1 — ∈ [−1,1] | amp × pattern | périodique |
| `spring(cible, k?)` | u = (t−t0)/(800 ms/k) | 1 − e^(−8u)·cos(4πu) — dépassement ≈ 16,4 % au pic analytique u* = 0,2049 (le feel pro, jamais 30 %+) | to−from | déclenché au BORD (la cible change au dataChanged) ; from = valeur affichée précédente |
| `hold(v, d)` | u | 1 si u ≤ 1, sinon 0 | v | créneau (v pendant d après le bord, puis 0) |
| `noise(s?, v?)` | φ = frac((t−t0)·v/1000), v défaut 1 | value-noise 1D hash ∈ [−1,1] | s défaut 1 | hors-oracle assumé (hash GPU) |

- **t0 (doctrine de naissance)** : nœuds RETENUS = l'époque du plan (setPlan d'un plan
  NEUF ; le même-plan re-matérialisé GARDE l'époque — cohérent avec l'état d'événements
  T4). Instances ÉPHÉMÈRES = `inst.bornMs` (per-instance, déjà tracké). Effets =
  `effect.bornMs`. spring = le `nowMs` du dataChanged qui a déplacé la cible. Un nœud
  `when`-togglé ne REJOUE PAS sa courbe finie v1 (consigné registre).
- **Eases in-shader** : `linear`, `smooth`, `inOutCubic`, `outBack` (formes fermées).
  `cubicBezier`/`springCurve` d'un tween-prop = progress PRÉ-eased CPU dans l'uniform
  (draw-uniforme exact ; le stagger est INERTE pour ces deux — consigné).
- Les valeurs de courbe sont STRATE-B (hors-oracle §2.2) : jamais un byte-pin de courbe ;
  les pins numériques se font à bracket. La référence CPU (`scene-anim.ts curveValue`)
  utilise detSin/detCos/detExp (lint det-math : tout src/flux/) et des eases LOCALES en
  forme fermée (easeOutBack = copie EXACTE de l'EASE chart-3d, purge r2-A : l'import
  `reveal-instances` tirait la chaîne intro-reveal ENTIÈRE dans le bundle navigateur).
- ⚠ Progress PRÉ-EASÉ (cubicBezier/springCurve) : la valeur voyage dans `clock` et le
  shader la CLAMPE [0,1] (chemin fin) ⇒ l'overshoot de `springCurve` en pre est ÉCRASÉ
  (1,164 → 1) — parité CPU⇄WGSL INTACTE (le miroir clampe pareil), settle exact.
  Consigné v1 (r3-A T5.b) : l'overshoot in-shader passe par `outBack` ; un springCurve
  à dépassement demanderait un chemin non-clampé → registre.

## 4. Les canaux (le quartet compositeur) et l'encodage uniform

Canaux v1 (deltas ADDITIFS sauf alpha) :

| canal | slot | kernels |
|---|---|---|
| `alphaMul` | multiplicatif, composé avec u.p0 alpha existant | les 4 |
| `half` (taille) | += K·c en px (size/r → x et y ; w → x ; h → y) | shape (tex : glyphes FIGÉS — l'anim de taille de texte = repack, registre) |
| `x` / `y` (translate) | += K·c en PX POST-PROJECTION (le CPU convertit K data→px par draw à l'écriture de l'uniform — il a le vp et le réécrit chaque frame ; le shader reste vp-découplé, les effets px sont naturels) | shape, seg (p0+p1), tex, mesh (ancre) |
| `rot` | += K·c rad (avant cos/sin du vs) | shape, tex (mesh : RETIRÉ purge r5-A — le contour auto 1 px du path est un draw SEG sans canal rot : le fill tournerait sans son contour [double-image], le précédent scale/half ré-appliqué ; rot statique intact, rot animé de path = repos compté, registre) |
| `segW` | += K·c px sur i_w | seg |

**Encodage** : l'uniform U des 4 kernels scène gagne 4 vec4 (push 24 → 40 floats,
160 o ≤ stride 256 de l'arena — coût mesurable attendu ≈ 0) : `a0`,`a1`,`a2` = 3 SLOTS
DE PROGRAMME `{sel, K, clock, stag}` + `meta` = `{targetRow, réservé×3}`.
`sel` = entier exact f32 : `ease·256 + kind·16 + canal` (0 = slot inerte).
`clock` = u (fini) ou φ (périodique), calculé CPU per-draw per-frame.
`stag` = décalage d'horloge PER-INSTANCE : `clock_i = clock − stag·i` (le vs lit
`@builtin(instance_index)`), la stagger-clock de `columnProgress` (source unique
réutilisée côté CPU pour les phases). `targetRow` ≥ 0 restreint les programmes d'EFFET
à UNE instance (comparaison `i == targetRow` au vs) ; −1 = toutes.

**Cap : 3 programmes simultanés par draw** — priorité aux EFFETS (transitoires), puis
les gens par ordre de prop ; l'excédent reste à BASE (compté, jamais silencieux —
compteur d'overflow au counters()). Défaut inerte PROUVÉ : sel = 0 ⇒ vs/fs strictement
équivalents à T3/T4 (les goldens gpu-oracle existants doivent rester BYTE-STABLES).

## 5. L'extraction au compile (`animOf` — patron stateDeps T4.c)

`compileDrawProgram` dérive PAR NŒUD (module pur `scene-anim.ts`, testé seul) :

- **Patterns reconnus** (de la RACINE de prop, K const, gen à args const hors pair) :
  P1 `prop = G` (K = 1) · P2 `prop = A ± G` (A time-free, per-barre LÉGAL — l'additif
  commute) · P3 `prop = K·G` (K const) · P4 `prop = A ± K·G`. Composantes de coord :
  mêmes patterns par composante → canal x/y. `anchor(base ± G)` : le delta suit la base.
- **Mapping prop→canal** par kernel (§4) ; prop non-mappable, gen niché plus profond,
  K per-instance, multi-gens au-delà du cap ⇒ **BASE v1** (total, jamais un crash,
  compté). `opacity` animée = patterns P1/P3 SEULS au niveau nœud (bake couleurs à
  opacité 1, canal alphaMul — la généralisation per-jambe = T6-runtime) **et KINDS
  sans DÉPART AUTHORÉ seuls** (ramp/throb/wave/noise/hold — purge r3 : le transport
  est `animA = clamp(K·c)` PUR, multiplicatif sans terme de base ; sweep/tween a→b
  et spring from→to portent un départ authoré inexprimable [le vol partirait de 0,
  pop au settle] ⇒ repos compté — l'idiome auteur est `k·ramp(d)`). La sûreté vient
  de « c BORNÉE + clamp », PAS d'un c(0)=0 (saw(0)=−1, noise(0)≠0 — précision r4) :
  c(0)=0 n'est load-bearing que pour la continuité au settle des FINIES (§2).
- **Conteneurs (group/repeat) : AUCUN prog** (purge r3) — pas de draw, pas de
  transport : un prog armerait un bake divergent du repos SANS jamais settler
  (`group{opacity: ramp()}` armé packait 0 à jamais vs genBase 1 au pack nu).
  Leurs gens restent au genBase (armé ≡ nu), porteurs de temps COMPTÉS ; l'anim de
  prop de groupe (opacity/rotate/scale/pivot) → registre T6-runtime+.
- **`stagger`** (prop de group/repeat, drapeau = 1 ou pas scalaire) : marque les draws
  DESCENDANTS ; stag = spread/(n−1) sur n instances (spread v1 = 0,55, la constante
  des presets reveal) ; s'applique à l'horloge de TOUS les programmes du draw.
  ⚠ `stagger` entre dans `SCENE_STATIC_PROPS` (group/repeat) — position statique du
  pack, per-barre interdit (la table T6 est LE mécanisme).
- L'extraction rend AUSSI : le **bake zéroé** par prop (quel terme le pack évalue à
  c = 0), la **valeur de settle** (= le pack normal post-fix ④), et `needsTime`
  (fini/périodique) pour needsFrames.

## 6. Les effets (au-delà du voile)

- `flash` : INCHANGÉ (voile plein-pane T4.b, op −1, non-pickable).
- `bounce` : canal y, c(u) = (1−u)·sin(3πu) (3 demi-rebonds amortis, c(1) = 0),
  K = −amp·BOUNCE_PX (10 px — vers le haut d'abord).
- `pulse` : canal half, c(u) = (1−u)·sin(πu) clampé ≥ 0, K = amp·PULSE_PX (3 px).
- `shake` : canal x, c(u) = (1−u)·sin(2π·SHAKE_CYC·u) (SHAKE_CYC = 4), K = amp·SHAKE_PX
  (6 px) — cible pane = le programme est ajouté aux slots de TOUS les draws au render
  (uniforms per-draw : zéro repack).
- **Résolution de cible AU FIRE** : `target` const-str → les ops dont `node.key` est le
  str égal (≥ 1 sinon ErrArg au compile) ; absent + hit → (op du hit, targetRow = l'index
  d'instance j du draw tel que ib[j] = barre du hit — l'identité T4.a) ; absent sans
  hit → tous les draws retenus ; shake ignore targetRow. Non-résolu runtime (nœud sans
  draws) = abstention. **L'identité inst = (op, row, BAR) partout** (purge r8-A) : un
  draw count==1 vérifie AUSSI `ib[0] === bar` (un perBar réduit à 1 barre — `when:
  isLast` + tick — ne reçoit plus l'effet de la barre précédente : l'effet reste rivé
  à l'instance CLIQUÉE, inerte si elle n'est plus rendue).
- L'effet occupe un slot de programme pendant `overMs` puis meurt (ring 16 inchangé).

## 7. Les tween T4 (transport B — provider interpolé)

`pres.self(f, op, row, bar)` : trace vive (u < 1) ⇒ `from + (to−from)·ease(u)`
(from = null ⇒ la valeur au fire déjà capturée par la trace ; ease = token d'action via
resolveEase, défaut smooth) ; sinon le store (≡ `to`, écrit au fire — la sémantique
settle T4 reste l'AUTORITÉ). Pendant u < 1 : needsFrames = true + `dirtySelf(f)` chaque
process ⇒ route alpha / repack sélectif EXISTANTS. Les graines per-instance des
éphémères restent GELÉES (as-built T4.b — le store seul s'interpole). **`set` IMPÉRATIF
TUE le tween en vol** (purge r8-A : sinon l'interpolation masquait le set jusqu'au
settle puis snappait — la sémantique T4 « set = autorité immédiate » restaurée ;
symétrie : un nouveau tween écrase déjà l'ancien).

## 8. Pick (ruling ② précisé)

- Périodiques/infinies (transport A) : pick = géométrie PACKÉE = le repos. RIEN à coder.
- Tween/self (transport B) : le pack sert la valeur interpolée ⇒ pick = état courant.
  PAR CONSTRUCTION, rien à coder.
- Transitions FINIES du transport A (sweep/tween/spring de PROP, GPU) : pick = côté
  DÉPART pendant le vol (bake zéroé), EXACT dès le settle-rebake (§2). Consigné —
  c'est la lecture « repos » de la jambe GPU ; la jambe CPU (self) porte la lecture
  « état ». L'invisibilité au pick (fill.a = 0 ∧ stroke.a = 0) se juge sur les octets
  PACKÉS (une opacité animée en creux ne dé-picke pas — repos).

## 9. needsFrames, horloge, époque

- L'horloge = le `nowMs` rAF DÉJÀ injecté à `processInput` (le mount l'appelle avant
  render — contrat T4.a) ; le render lit le dernier nowMs du runtime. AUCUNE API neuve.
- needsFrames = ∪ { tween vif, TTL/effets/rate/every-ms (T4), programme FINI en vol,
  programme PÉRIODIQUE d'un op AVEC draws packés }. Un plan sans animation garde
  « repos = 0 rAF ».
- Précision f32 : les uniforms ne portent JAMAIS un temps absolu — u et φ sont
  calculés CPU en f64 et bornés [0,1] (φ par frac).

## 10. Ce qui ne change PAS un octet (gates de non-régression)

- Plan SANS gens temporels/tween/effets/stagger : pack BYTE-IDENTIQUE (pin dédié),
  gpu-oracle existants byte-stables (sel = 0 inerte), draw-list encoder intact,
  oracle lang 663/0 (les flips = wave unsup→servi + settle sweep, ratifiés hunk par
  hunk), analyse-pure intacte.
- Le ScenePlan n'a PAS de champ neuf (l'anim est DÉRIVÉE au compile display — comme
  stateDeps) ; pack/meta.json inchangés ; SNAP_LAYOUT_VER inchangé.

## 11. Bench §9 (cibles)

T5.a : extraction ≤ ~40 µs/plan gras (la classe du validateur) ; pack anim-free A/B
identique octets + ns. T5.b : push uniform 24→40 floats ≈ 0 (mesurer Dawn) ; stills.
T5.c : steady ANIMÉ (uniform-only, 0 repack) cible ≤ 45 µs (réf 38) ; frame tween =
route alpha ~19 µs / repack fenêtré ; settle-rebake ×1 ; pick inchangé (6-10 µs).

## 12. Registre T5 → différés (chaque item UN propriétaire)

`now()` valeur vive, rand/pick flicker, K per-instance (amp: feed), anim de `when`,
réouverture per-jambe de l'opacité foldée, colorMix (paires de peinture, pick/spring/
hold-couleur), stagger×cubicBezier/springCurve, replay-on-appearance (when-toggle),
bare-pair naissance → **T6-runtime/T7** ; prop `target:` riche (expressions non-str,
multi-cibles) → **T7 typage** ; **anim de prop de CONTENEUR** (group/repeat :
opacity/rotate/scale/pivot — purge r3 : aucun transport, repos compté) →
**T6-runtime+** ; **sweep/tween/spring sur `opacity`** (départ authoré — il faudrait
un terme de base dans animA ou un fold per-frame) → **T6-runtime** ; **nuance pick
hold-sur-opacity** (fold 1 ⇒ l'objet reste pickable POST-fenêtre alors que son repos
peint est 0 — l'inverse du creux §8 ; cohérent « repos = géométrie », consigné) ;
**K<0 sur opacity** (entrée dégénérée : animA = clamp(K·c) ≤ 0 ⇒ invisible-mais-
pickable permanent — l'inverse-symétrique de la nuance hold, clamp-sûr ; r4-A) ;
**multi-cibles inst par draw** (targetRow UNIQUE fa[12] : le 2ᵉ effet inst en conflit
DROPPE + compté — précision r5-A : « premier-arrivé » = plus-bas-SLOT-VIVANT, l'ordre
servi est celui des slots d'effets réutilisés, pas strictement l'ordre de fire ; le
perdant est DIFFÉRÉ, non tué — il REVIT et prend targetRow si le gagnant expire dans
sa fenêtre ; nAnimDropped compte des ÉVÉNEMENTS de suppression par frame×draw, pas
des effets distincts ; déterministe, byte-inerte, dans la limite v1 — la vraie
multi-cible = masque per-instance ou slots per-row) → **T6-runtime** ; **overshoot pré-easé** (springCurve en pre clampé
[0,1] in-shader — outBack porte l'overshoot v1 ; chemin non-clampé) → **T6-runtime** ;
**rot ANIMÉ sur path rempli** (purge r5-A : retiré de KCH.mesh ET du VS mesh — le
contour auto 1 px est un draw SEG sans rot, le fill tournait seul [double-image] ;
la vraie solution = rot-autour-ancre au kernel seg pour le contour) → **T6-runtime** ;
**effet inst sur draw multi-instances-GPU-par-barre** (purge r6-A : contour de path /
run de glyphes = 1 instance LOGIQUE = n instances GPU ; targetRow n'en adresse qu'UNE
[le segment 0 bougeait seul, le fill entier — déchirure] ⇒ v1 : MONO-barre = draw
ENTIER non-gaté [sync fill/contour], MULTI-barres = droppé+compté ; la vraie solution
= match per-instance par valeur d'ib) → **T6-runtime** ; **canal d'effet hors-kernel**
(purge r6-A : pulse=half est shape-only §4 — le slot est LIBÉRÉ, l'inertie est le
scoping du design, pas de compteur per-frame ; la garde compile-time cible×kind =
validation) → **T6 validation**.
