# DESIGN — flux scene VIDÉO ZÉRO-COPIE (lane T5-VIDÉO : sceneTexExt + scene-video + rVFC + fallback)

> Contrat normatif de la lane T5-VIDÉO (2026-07-17, worktree `~/m0trading-t5video`,
> branche `t5video-lane`). Périmètre = le brief V5 du registre T5 (HANDOFF-flux-lang-P3-canvas
> §6bis + Annexe B) : `importExternalTexture` + variante kernel `texture_external` (sceneTexExt)
> + cadencement `requestVideoFrameCallback` + fallback `copyExternalImageToTexture`/ImageDecoder.
> Rulings owner gravés §0. Fait suite à DESIGN-flux-scene-anim.md (T5-core, disjoint — le
> compositeur d'animation n'est pas touché ici).

## 0. Rulings owner (2026-07-17, AskUserQuestion ×4 + 1 re-posée)

1. **Découpage** : T5V.a (kernel sceneTexExt + ledger + renderer — chart-3d pur, zéro couture
   flux) → T5V.b (module hôte scene-video : sources/lifecycle/rVFC/fallback + coutures
   MINIMALES pack/overlay/mount) → T5V.c (e2e HEADED source synthétique + clôture + brief
   besoins→contrat V5 de T6R.c). **2-STREAK par sous-tranche.**
2. **Couture hosts = EXTENSION** : `loadVideo`/`extFrame` se branchent DANS
   `scene-hosts-browser.ts` (délégation) ; le lifecycle vit dans le module dédié
   `scene-video.ts`. (Contention T6R.c acceptée — sync owner→agent T6 émise ; rebase-avant-push.)
3. **Lifecycle v1** : l'hôte force `muted + loop + playsinline` et `play()` au chargement ;
   rVFC armé SEULEMENT quand ≥ 1 draw ext est packé visible ; plus aucun draw ext ⇒ `pause()`
   + rVFC désarmé — **repos = 0 rAF sans vidéo visible** (discipline T4.c). Le consommateur
   garde la main sur l'élément vidéo qu'il possède.
4. **Bench AMENDÉ** (spike : dawn-node ne peut fabriquer AUCUNE source externe — importExternalTexture
   présent mais aucun overload utilisable en node) : Dawn mesure les 91 scènes byte-identiques +
   le push uniforme (≈ 0 attendu) + le **copy-path** writeTexture 360p/720p/1080p par frame
   (= le fallback réel) ; le coût `importExternalTexture` + `createBindGroup` par frame se mesure
   en HEADED (performance.now() dans l'e2e, consigné au rapport, non-gate).
5. (Héritées de la directive de lancement) Les 4 kernels scène EXISTANTS et leurs rows restent
   INTACTS ; aucune grammaire neuve (la clé d'asset EXISTANTE désigne la vidéo) ; golden
   gpu-oracle = BOOTSTRAP SEUL, jamais `--update` global.

## 0bis. État de scellage

**✅ T5V.a SCELLÉE 2-STREAK (2026-07-17, tip `2c71d6d0a` = 9 commits sur base
`8d6d0eafa`).** Chaîne : feat `21d2334e1` → blindage `a86cefbfc` → purges
`396f7c642`/`de32610a1`/`a951851b9`/`335649724`/`7137c089f`/`2c71d6d0a` +
anticipation `68216c01a`. Revue : 9 rounds — r1/r3/r4/r5/r6/r7 A-DIRTY purgés
(classes fermées un étage à la fois : pin-de-comptes gpu-bytes → interaction
flat1x×ext → queue d'émission → granularité sous-champ [bindings] → WGSL consommé
[teinte fs] → état de row ledger), r2 CLEAN×CLEAN, **r8+r9 A-CLEAN consécutifs** ;
B CLEAN ×6 puis cadence amendée (patron T4.a), **B-clôture CLEAN** (« certifiable »).
Filet : catalogue mutants **332 = 331 KILLED + DG-guard4 / 0 invalid, adéquation
100 %** (25 T5V) ; TABLE champ↦pin CLOSE aux 3 étages (ledger/renderer/WGSL),
équivalences prouvées two-ended (ordre-row, frontFace, push-48, addressMode, offset
canonique) ; 3 gardiens INDÉPENDANTS prouvés (pins node ↔ Tint check:wgsl ↔ création
Dawn réelle). Gates au tip : tsc 0 · walk webgpu 300/300 · Tint 29 · gpu-oracle
91/91 byte-stables · flux sériel 1783 = 1777+6/0 · det-math 89/0 · gpu-bytes
596 896 (le 6e stream visible au pin). T5V.b/c : sections §3-§6 ci-dessous.

## 0ter. État de scellage T5V.b + as-built T5V.c

**✅ T5V.b SCELLÉE 2-STREAK (2026-07-18, tip publié `9d277918a` = trunk ×2 + backup
lane).** Chaîne : feat `9ba50f609` → blindage+bench `9ccb30a5a` → PLAN-HDR docs
`2a8b858db` → purge-r1 `b3b4fc531` → [rebase trunk ×2 + union-fix] → `9d277918a`.
Rounds : r1 A-DIRTY (3 MEDIUM lifecycle : zombie-drain wire / mort-sans-invalidation
+ extFrame-sans-ready / anim non-épinglé) × B-DIRTY (record F-1 sériel) → purge →
r2 CLEAN×CLEAN → r3-union CLEAN×CLEAN (l'union prouvée saine dans les DEUX sens :
les mutants de chaque lane mordent à travers les résolutions de l'autre). Filet à
l'union : 397 = 395 KILLED + DG-guard4 + 1 invalid ÉTRANGER (UN-pending-delay,
pré-existant prouvé — dette lane units).

**As-built T5V.c (post-sceau b)** : **c.0** = POSTER (loadVideo/loadFrames —
ready immédiat aux dims poster, copie fallbackTex bornée, bascule ext-prime
STRUCTURELLE [pin O4], metadata même-dims silencieux, dims divergentes = re-cadrage
notifié vidéo-autoritaire) + **memo d'import INTRA-TÂCHE** (1 import par (clé,
tâche), clear en microtâche = la frontière d'expiry, memo PAR CLÉ, éteint au
dispose — le cache cross-tâche reste interdit et gardé par mutant). **c.1** = e2e
HEADED `tests/gpu-oracle/flux-scene-video.spec.mjs` : LA vérité pixel du kernel
sceneTexExt (poster ROUGE → ext PRIME VERT → avance pilotée BLEU → gel byte-stable ;
fallback ImageDecoder RÉEL magenta ; zéro golden fichier — signatures calculées ;
mesure headed : 120 extFrame d'une tâche = 1 import réel, les N draws d'une même
frame sont GRATUITS). Tests module : matrices M1-M15 ; mutants 25 T5V + 21 T5VB/
T5VC ; e2e existant 4/4 re-vert.

## 0quater. SCEAU T5V.c (2026-07-18, tip publié `51eda98c1`) — l'as-built FINAL fait foi

**✅✅ T5V.c SCELLÉE au tip publié `51eda98c1`** (= origin/wyckoff-game-draft au push ·
origin/deque-extrema · origin/t5video-lane ; rebase trunk `e3085ba79` 7/7 patches
byte-identiques prouvés range-diff, intersection fichiers/imports/runtime = ∅).
Chaîne : c.0 `76b003898`▸ → c.1 → c.2 → purge-r1 → purge-r3 → purge-r4 → purge-r5
(SHAs pré-rebase : 95eff0ef0/7fe3c930b/345d053f0/a0f7f561a). Rounds : r1 A-DIRTY
(2 HIGH : poster hors-façade + import-sans-frame tue extOk) × B-CLEAN → purge →
r2 CLEAN×CLEAN → r3 A-DIRTY × B-clôture-CLEAN → r4 A-DIRTY → r5 A-DIRTY (la descente
OBJET→BRANCHE→TERME, table per-terme CLOSE au sens fort) → purges → merge publié →
r6-union A-CLEAN × B-delta-CLEAN → r7 A-CLEAN scellant (angle orthogonal séquencement :
3 KILLED reconfirmés + 3 équivalences). **Sceau = r6+r7 A-CLEAN consécutifs + B CLEAN
×4 passages (r1/r2/clôture/delta).**

Le §0ter ci-dessus est l'état À c.2 ; les purges l'ont dépassé — **l'as-built scellé** :

1. **Gate `framePresented(el)`** = `videoWidth>0 ∧ (readyState ?? 2) ≥ HAVE_CURRENT_DATA(2)`,
   évalué LIVE aux DEUX jambes (import extFrame ET copie du battement) — jamais un
   import/une copie depuis un élément sans frame présentée (poster/stall/seek) ; extOk
   ne peut plus être perdu par le scénario cible du poster. `VideoElLike += readyState?`.
2. **Façade TYPÉE** : loadVideo(key, el, opts{poster}) forwardé + loadFrames src.poster
   typé ; `scene-hosts-browser.api-check.ts` garde la SIGNATURE (TS2554/TS2353) ;
   le forward runtime prouvé par l'e2e réelle.
3. **memo×replace** : la clé purgée du memo au replace (jamais l'import de l'ancienne
   source servi à la remplaçante) ; garde D symétrisée + per-terme ; clamp Math.min ×2
   épinglé per-terme.
4. **Matrices M1→M17** (M16 readyState 0→1→2 jambes ext+copy ; M17 memo×replace +
   posters invalides per-terme + clamp + ready-guard frames ; M14 étendu re-cadrage
   per-terme du OU + posters asymétriques ; M1/M5 : zéro-copie JAMAIS copiée aux
   battements [le terme !extOk épinglé, r5]).
5. **e2e = 3 tests** : ① frames synthétiques (poster→vert→bleu→gel byte-stable)
   ② **loadVideo RÉEL** (HTMLVideoElement + canvas.captureStream — poster déterministe
   par élément-sans-source, compteurs discriminants extImports=0∧extFallbacks=0 pendant
   le poster puis >0∧=0 : le vert EST le zéro-copie) ③ ImageDecoder magenta copy-path.
6. **Mesures headed ×3** (rapport non-gate, ruling ④) : extFrame memo-AMORTI (~0-1 µs
   ×120/tâche) · extFrame FROID 1-par-tâche (~4-17 µs) · micro
   importExternalTexture+createBindGroup isolé (~54-75 µs) — chaque chiffre dit ce
   qu'il mesure.
7. **Catalogue** : 17 mutants T5VC + 18 T5VB (35, pas « 21 ») ; au tip d'union le filet
   total = 414.
8. **§5 réconcilié** : le fallback e2e = ImageDecoder RÉEL (aucun flag de test) ; la
   jambe captureStream s'y ajoute ; « dispose ⇒ 0 rAF » est unit-pinné (M1/M8), pas
   e2e-asserté.
9. **Gates au tip scellé** : module 17/17 · walk display 465 · walk webgpu 371 ·
   sériel 2280 = 2274+6/0 · mutate --changed=trunk **414 = 412 KILLED + DG-guard4
   (documenté) + 1 invalid ÉTRANGER** (UN-pending-delay, dette lane units — NIT r6 :
   ré-ancrer sur infer.ts:2210) adéquation 100 % · oracle 91/91 · det-math 105 ·
   Tint 38 sources/24 modules · e2e vidéo 3/3 + flux-scene 4/4 · npm run check
   13267 = 13234+33 skip/0.
10. **Équivalences-ceintures consignées** (two-ended prouvées, PAS de pin — la doctrine
    anti-sur-pin) : E1 `s.ready&&` de la garde frames (ensureFallback re-gate aval) ·
    E2 `extMemo=null` au dispose (extFrame gatée disposed avant memo) · r3/r5 :
    framePresented `videoWidth>0` (inatteignable par contrat HTMLMediaElement),
    memo-guard identité `===m` (aucun successeur intra-tâche), copyFrame null-guard,
    `hit!=null≡!==undefined`, `(p.width??0)`-drop · r7 : `frameCount>0`-else
    (morte via decode-reject en amont), extImports=TENTATIVES (au throw : +import
    ET +fallback — cosmétique, l'assert e2e porteur inaffecté).

Records immuables consignés : i1 (le message c.2 sur-étiquette « 2 commentaires-code » —
CE doc est exact) ; F-r5-1 re-confirmé indépendamment par l'owner de lane avant
paiement ; note protocole r5 au message de purge.

## 1. Les deux chemins (et le dégradé total)

**Chemin A — ZÉRO-COPIE (le titre).** Source `HTMLVideoElement` (ou `VideoFrame` synthétique,
e2e) → `device.importExternalTexture({source})` à CHAQUE frame affichée → kernel `sceneTexExt`
(`texture_external` + `textureSampleBaseClampToEdge`) → quad scène. AUCUN octet ne transite par
le CPU : le décodeur matériel écrit, le GPU échantillonne (YUV→RGB dans le sampler externe).
Par frame vidéo : 1 import + 1 bind group (borné, jamais caché — une `GPUExternalTexture`
EXPIRE à la fin de la tâche) ; 0 octet d'instance re-streamé (les 10 f32 du quad sont stables ⇒
upload `'skip'`).

**Chemin B — FALLBACK copy.** Deux clients : (a) les formats image animés que `<video>` ne lit
pas — **GIF/APNG/WebP animé** — décodés par `ImageDecoder` (WebCodecs) frame par frame, avancés
au rythme de leurs durées ; (b) toute plateforme SANS `importExternalTexture` utilisable. Les
deux copient la frame courante dans UNE texture `rgba8unorm` résidente (par clé) via
`copyExternalImageToTexture` et rendent par le kernel `sceneTex` EXISTANT (mode image 0) —
zéro kernel neuf sur ce chemin.

**Dégradé TOTAL (jamais un crash)** : pas de WebCodecs → frame 0 seule si obtenable, sinon
asset absent (le packer saute — patron `asset() → null` existant) ; élément vidéo en erreur →
asset absent ; `importExternalTexture` qui jette → bascule copy-path silencieuse + compteur.
Chaque marche descend d'un cran, aucune ne jette au paint.

## 2. Le kernel `sceneTexExt` (T5V.a — la SEULE surface GPU nouvelle)

- **WGSL** : `SCENE_TEX_EXT_WGSL` dans `shaders/scene.wgsl.ts`. Le **VS et la struct U sont
  PARTAGÉS VERBATIM** avec `SCENE_TEX_WGSL` via une constante commune interpolée dans les deux
  modules (l'idiome `ANIM_WGSL` — le jumeau ne peut pas dériver par construction). Le FS ext :
  `textureSampleBaseClampToEdge(tex, smp, uv)` puis LA MÊME composition tint/premult/alphaMul×
  animA ; PAS de branche SDF (une vidéo n'est jamais un glyphe) — `p0.y` reste écrit à 0 par le
  renderer (parité de layout uniform, 40 floats identiques).
- **Layout d'instance RÉUTILISÉ** : `sceneTexInst` (10 f32) tel quel — un draw vidéo est un quad
  texturé ordinaire (uv 0..1, tint, rot, anim). L'admission KCH `tex {alpha,x,y,rot}` du
  compositeur T5-core s'applique TELLE QUELLE (le draw reste de la famille 'tex' au pack).
- **Ledger** (pipeline-descriptors.ts) : `BglKind` + `'uniformTexExt'` ; `KERNELS.sceneTexExt =
  {geom, module: SCENE_TEX_EXT_WGSL, buffers: [particleQuad, sceneTexInst], bgl: 'uniformTexExt'}` ;
  row `{key:'sceneTexExt', blend:'premult', depthTest:'less-equal', depthWrite:false, cull:'none',
  flat1x:true}` = la row sceneTex VERBATIM. Comptes : descriptors 33→**34**, `PipelineKey` +1,
  `FLAT1X_KEYS` 17→**18** (pins de tests re-mesurés au parent direct). **EAGER prouvé sûr** :
  dawn-node compile module + BGL `externalTexture` + pipeline (spike vert) ⇒ gpu-oracle et
  check:wgsl passent sans garde.
- **pipelines.ts** : `sceneTexExtBindGroupLayout` = `{binding 0: externalTexture (FS), binding 1:
  sampler filtering (FS)}` ; pipeline layout `[uniforme dynamique partagé, ext]` ; `layoutFor`
  étendu ; le layout exporté dans `Pipelines` (le renderer bâtit les bind groups).
- **renderer.ts — `drawSceneTexExt(cam, data, count, u)`** : le contrat `drawSceneTex` VERBATIM
  (streamKey/upload/viewport/alpha/anim ; uniform 40 floats, `p0.y = 0`) SAUF : `u.externalTexture`
  (GPUExternalTexture, neutre — le renderer reste aveugle à flux) et **bind group CRÉÉ PAR APPEL**
  (jamais de WeakMap : l'objet expire ; c'est le « bind group PAR FRAME borné » du brief — 1 par
  draw vidéo par frame, N vidéos ⇒ N). Sampler DÉDIÉ `scene-tex-ext-linear` SANS `mipmapFilter`
  (une texture externe n'a pas de mips). `STREAM_SPECS.sceneTexExt` (label propre).

## 3. Le module hôte `scene-video.ts` (T5V.b — sources/lifecycle)

- **Registre** clé → source, 3 genres : `{kind:'video', el: HTMLVideoElement}` ·
  `{kind:'frames', next(): VideoFrame|null}` (source synthétique DÉTERMINISTE — l'e2e) ·
  `{kind:'animated', dec: ImageDecoder}` (GIF/APNG/WebP — chemin B toujours).
- **API branchée sur les hosts (ruling ② — extension scene-hosts-browser.ts)** :
  `loadVideo(key, el | frames)` / `loadAnimated(key, bytes|blob)` (délégations) ; `asset(key)`
  répond pour une clé vidéo `{texture, w, h, ext: key}` — `texture` = la texture rgba8 du
  fallback si chemin B (ou null tant qu'ext marche : le packer n'en a pas besoin, il émet le
  draw marqué `ext`), `w/h` = dimensions natives dès `loadedmetadata`/1er frame ; avant :
  `null` (le packer saute, l'hôte re-packe au prêt — patron loadAsset).
- **`extFrame(key)` (per-frame)** : rend la `GPUExternalTexture` COURANTE (import à l'appel —
  1×/frame/vidéo, le navigateur mémoïse la frame sous-jacente) ou `null` (⇒ l'overlay saute le
  draw cette frame OU sert le fallback si résident — jamais un crash).
- **Cadencement (rVFC coalescé)** : par vidéo visible, `el.requestVideoFrameCallback(cb)` ; le
  cb appelle le `schedule()` du mount (no-op si une rAF est déjà pendante — la coalescence
  EXISTANTE) puis se ré-arme. `frames`/`animated` : avancée par durées de frame (timer TTL-style
  aligné rAF). **Gating de visibilité** : l'overlay publie l'ensemble des clés ext PACKÉES
  visibles (recalculé au pack) ; le module arme/désarme rVFC + play()/pause() sur cette base
  (ruling ③). Aucune vidéo visible ⇒ 0 rVFC, 0 rAF, vidéo en pause.
- **needsFrames INCHANGÉ** : la vidéo ne s'y ajoute PAS — c'est le rVFC qui planifie (évènementiel,
  au rythme VIDÉO, pas au Hz écran). La boucle rAF ne s'auto-entretient jamais pour une vidéo.

## 4. Coutures (T5V.b — MINIMALES, append-only)

- `scene-pack.ts` : type `SceneHosts.asset()` retour + `ext?: string` ; variante `SceneDraw`
  k:'tex' + `ext?: string` ; le site d'émission image COPIE `ext` de l'asset sur le draw
  (1 ligne). AUCUN autre changement packer (le fallback passe par `texture` comme aujourd'hui).
- `scene-overlay.ts` : au routage des draws, `d.k === 'tex' && d.ext` → `hosts.extFrame(d.ext)` ;
  texture externe obtenue ⇒ `r.drawSceneTexExt(…)` ; `null` ⇒ fallback `d.texture` via
  `drawSceneTex` si résident, sinon draw sauté (compteur). + publication des clés ext visibles
  (le gating §3).
- `scene-mount.ts` : câblage du module (le `schedule` existant passé au constructeur) + dispose.
- `scene-hosts-browser.ts` : les délégations `loadVideo`/`loadAnimated`/`extFrame` + le champ
  `ext` au retour d'`asset()` pour les clés vidéo (ruling ②).

## 5. e2e HEADED (T5V.c) + oracle

- Vérité pixel du kernel ext = **HEADED seul** (spike : Dawn sans source). Spec
  `tests/gpu-oracle/flux-scene-video.spec.mjs` (double opt-in GPU_ORACLE=1 + chromium-headed-gpu,
  le patron flux-scene) : source `frames` SYNTHÉTIQUE déterministe (OffscreenCanvas → `VideoFrame`
  à timestamps contrôlés, couleurs-signature discriminantes) ; asserts : signature RGB du quad ext
  (patron voile-teal T4.d), avance de frame PILOTÉE (frame N ≠ frame N+1 aux mêmes pixels),
  repos post-pause BYTE-EXACT (double-capture), fallback FORCÉ (flag de test) = mêmes signatures
  via sceneTex, dispose ⇒ 0 rAF. Golden éventuel = BOOTSTRAP SEUL (jamais --update global).
- Dawn gpu-oracle : les **91 scènes existantes byte-identiques** (le kernel ajouté est inerte
  sans draw ext) — c'est LA gate de non-régression pixel de la lane.

## 6. Bench §9 (amendé — ruling ④)

- T5V.a : 91 scènes byte-stables + ns steady (le ledger +1 row ne coûte rien au chaud) ;
  push uniforme 40 floats inchangé (≈ 0 vs réf).
- T5V.b : copy-path Dawn `writeTexture` rgba8 par frame @ 640×360 / 1280×720 / 1920×1080
  (le plafond du fallback) ; scènes SANS vidéo : pack byte-identique + ns (A/B entrelacé).
- T5V.c : HEADED — `importExternalTexture` + `createBindGroup` + draw par frame (médiane/p95,
  consigné au rapport, non-gate).

## 7. Ce qui ne change PAS un octet (gates de non-régression)

Les 4 kernels scène + leurs rows/uniforms/WGSL existants (le partage VS = extraction de source,
octets WGSL du jumeau tex INCHANGÉS — vérifié à l'oracle) ; les 91 scènes gpu-oracle ; le pack
d'un plan sans vidéo (byte-identique) ; scene-anim/KCH (le draw ext est de la famille tex) ;
SNAP_LAYOUT_VER ; la grammaire (zéro production nouvelle).

## 8. Coordination / registre

- **→ T6R.c (contrat V5)** : textures EXTERNES hors-eviction par nature (rien de résident) ;
  la texture rgba8 du FALLBACK = un asset ÉVINÇABLE normal (re-upload fourni) ; clés partagées
  (politique tolérante aux genres inconnus) ; budgets (max vidéos simultanées, dims max
  fallback) = politique T6R.c — mes défauts proposés au brief T5V.c.
- **→ T6R.d** : mes ajouts renderer/ledger sont APPEND-ONLY ; le second à pousser rebase.
- **Différés consignés (registre COMPLET au sceau c — chaque item un statut)** :
  · **LIVRÉS à T5V.c (sortis du registre)** : poster (c.0) ; optim multi-instances
    (memo intra-tâche c.0 — 1 import/(clé,tâche), mesuré gratuit à l'e2e).
  · ImageDecoder→VideoFrame→importExternalTexture (zéro-copie du chemin animé — la
    lettre V5 dit copy ; gain marginal [frames RGBA CPU-décodées], sans consommateur).
  · Préchargement (politique de ressources — dépend des budgets V5/T6R.c).
  · HDR/colorspaces : **PLAN PRÊT `docs/PLAN-flux-video-hdr.md`** (opt-in overlay-seul
    ≈ 1 sous-tranche ; le chart-entier = chantier display transverse H4) — non affecté.
  · **Mips du fallback** (remonté du commentaire code) : la fallbackTex est 1-niveau
    (des mips PAR FRAME coûteraient plus que la bilinéaire) — un GIF/poster très
    minifié peut scintiller ; réouvrable sur besoin visuel réel.
  · **unload(clé) individuel** (remonté du code) : v1 = remplacement par clé +
    dispose global seulement ; ~3 lignes si un consommateur naît (l'eviction V5
    couvrira le besoin mémoire).
  · Fenêtre consignée : poster à dims divergentes de la vidéo = 1 frame de vide
    possible au re-cadrage (metadata) — la convention est un poster aux dims source.
