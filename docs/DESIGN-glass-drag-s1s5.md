# DESIGN — verre compositeur PENDANT le drag (S1-S5) — proposition chiffrée, AU GO OWNER

> Statut : **PROPOSITION** (owner ruling 2026-07-30 : « élargir 2a + chiffrer S1-S5 »).
> Rien ici n'est implémenté. La tranche casse un contrat scellé (band-only) et ne démarre
> qu'au GO explicite. Prérequis de lecture : DESIGN-p4-depth.md §3 (la chaîne §5.3, LIVRÉE
> et prouvée vivante — sonde `backdropFrames`, commit `02b14509a`) et l'état 2a élargi
> (owner ruling 2026-07-30 : tout float sur chart sample le backdrop-filter à rung 0).

## 0. Ce que la tranche achète — et ce qu'elle ne doit pas casser

Aujourd'hui le VERRE COMPOSITEUR (Kawase + glass, le chart flouté SOUS la vitre) n'existe
que sur la feuille de gel du tab-swap (`skin-session.ts` producteur `overLive`). Pendant un
DRAG de float, la peau ne peint qu'une BANDE liquide (rim soft-body) : le contrat
« BAND-ONLY GESTURE FRAMES » (`skin-session.ts:11-13`) est verrouillé jusque dans le shader
(`skin.wgsl.ts:514-519` : en mode band, `matA` est écrasé par la fenêtre de bloom du rim —
poser `backdrop:'chart'` sur un pane band donne un liseré teinté, jamais du verre plein).

La tranche fait du float DRAGGÉ une vitre compositeur pleine : capture du contenu + verre
2b + chart redirigé flouté dessous. Invariants à préserver :
- **z-order** : `.lm-skin-canvas` z=42 AU-DESSUS des floats DOM (z 30-39) — un pane filled
  opaque MASQUE le DOM du float ⇒ le DOM doit se cacher pendant la fenêtre (S3), sinon
  double-paint.
- **Trois zéros** : le cycle capture est déjà per-geste (press-arm → confirmDrag →
  release+hysteresis → poolFlush) ; zéro nouvelle alloc per-frame attendue.
- **Gouverneur** : rung ≥ 1 strippe le backdrop (maskGrade2b, TOTAL par construction) ⇒ la
  dégradation = bande actuelle, automatiquement.
- **Redirect déjà armé à chaque geste** (`afterMint()` → `opts.redirect(true)`) : le blit
  ~0,1 ms/frame aujourd'hui gaspillé devient enfin consommé — S1 RÉSORBE ce différé.

## 1. Les cinq coutures

| # | Site | Contenu | Risque dominant |
|---|---|---|---|
| **S1** | `skin-session.ts` (boucle des entrées vives, ~:570-600) | Le pane de geste d'un FLOAT chevauchant l'union des cellules chart passe `mode:'filled'` + `backdrop:'chart'` + `tex` (capture) + le ring soft-body EXISTANT (la vitre garde la déformation liquide — c'est le point du geste). Sash/dock restent band. Amender le contrat :11-13 (« band-only » → « band-only SAUF float-over-live, S1 ») et le commentaire shader :498-500. | Le shader compose filled+ring : vérifier `composeSkin` sur un ring déformé en filled (le gel actuel est un ring RIGIDE δ=0) — golden AVANT de coder. |
| **S2** | `skin-session.ts` entrée vive + capture | Attacher `tex` : le cycle est câblé (arm au press, confirmDrag au seuil) mais le band n'a jamais consommé le texId — le brancher comme le gel (`workspace-skin.ts:344`). §5.4 : capture pas prête ⇒ frame matière-seule (JAMAIS un flash blanc) ; `contentChanged` re-capture derrière (budget existant). | Vieillissement de la capture pendant un drag long (poster/valeurs qui bougent dessous) — accepté v1, même loi que le gel. |
| **S3** | `lm-workspace.css` + `layout-dom.ts` uiState | Masquer le DOM du float pendant la fenêtre : précédent EXACT `.lm-lifting .lm-island{visibility:hidden}` (:234). Nouvelle classe `.lm-glassed` posée par le composer sur l'intent grab-float-over-live, retirée au settle (même horloge que la peau : la classe suit la SESSION skin, pas le pointeur — sinon le DOM réapparaît avant le fade). `visibility`, jamais `display` (les mesures/îlots survivent). | La fenêtre de retrait : DOM revient AVANT la fin du fade ⇒ double-paint 1-2 frames ; APRÈS ⇒ trou. La bonne borne = l'événement de fade-out de l'entrée (skin-session la connaît, remonter un tee). |
| **S4** | `layout-dom.ts` → entrée de session skin | Router « ce float chevauche l'union chart » : la géométrie EXISTE (`recomputeFrost` calcule déjà l'union et le verdict par float) — exposer le verdict au tee d'intent (l'équivalent float du `overLive` du gel, `TabSwitchEvent.overLive`). Décision au GRAB (settled), pas re-jugée per-frame — un drag qui SORT de la zone chart garde sa vitre jusqu'au drop (cohérent avec la cadence settled du frost). | Faux « backdrop au-dessus de rien » si le float quitte le chart mid-drag : bénin (le splice dégrade sur acc), consigné. |
| **S5** | — (gate d'exécution) | Rung 0 requis. Rien à coder : maskGrade2b strippe déjà ; la bande reste le fallback. Vérifier seulement que le témoin le dit (branche gouverneur, oracle badge §16.1). | — |

## 2. Budget

Par frame de drag-over-live à rung 0 : copy snap ~0,15 ms + Kawase 0,3-0,6 ms + blit chart
0,1 ms (déjà payé aujourd'hui à vide) + draw glass ≈ **0,5-0,8 ms, un submit** — la ligne
§16 existante, mesurée par `s3-chart-under-glass.spec.mjs:232` (bench gaté SKIN_LAB). La
capture est per-geste (pas per-frame). Aucun octet GPU au repos (REST-ZERO inchangé :
poolFlush au disarm).

## 3. Plan de preuve (né-rouge, canaux indépendants)

1. **Node** (`skin-session.test.mjs`) : matrice du producteur S1 — float-over-live ⇒
   filled+backdrop+tex ; sash ⇒ band ; float hors-live ⇒ band ; rung 1 ⇒ strip (compteur
   `backdropFrames` re-sert, post-masque).
2. **Golden GPU** (gpu-oracle, SKIN_LAB) : « the first DRAGGED chart-under-glass » — le
   pendant du golden gel existant (:153) + kill-probe ring-déformé-en-filled (S1 risque).
3. **e2e page vivante** (`lm-workspace.spec.mjs`) : drag réel d'un float sur le chart ⇒
   `backdropFrames()` croît PENDANT le drag (pas seulement au tab-swap) ; `.lm-glassed`
   posée au grab, retirée après settle ; ablation S4 ⇒ rouge.
4. **Ablation par conjoint** sur les 5 coutures (le barème du treillis SV1).

## 4. Effort estimé

S4+S1 (routage + producteur) = le gros ; S2 branchement ; S3 délicat sur la borne de
retrait ; goldens/e2e = la moitié du coût réel. **Ordre de grandeur : une tranche complète
type T7.f — plusieurs rounds de revue adversariale, pas un quick-win.** Découpe recommandée
en 3 sous-volets 2-streak : (a) S4+S1 sans tex (vitre matière-seule), (b) S2 capture,
(c) S3 masquage DOM + witnesses de fenêtre.

## 5. Différés liés (consignés à la campagne quick-wins, résorbés ou non par la tranche)

- Redirect armé à chaque geste sans consommateur → **résorbé par S1**.
- Falaise cadence 2a (float focus... désormais TOUT float garde backdrop-filter pendant le
  drag — élargissement owner) → **remplacé par le verre compositeur** (le backdrop-filter
  CSS devient inutile pendant la fenêtre S3, le DOM étant caché : gain net).
- Multi-chart `resolve()` première-clé → hors périmètre (palier 6).
