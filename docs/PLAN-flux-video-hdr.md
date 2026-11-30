# PLAN — HDR / colorspaces pour l'overlay scène flux (chantier consigné, NON démarré)

> Écrit 2026-07-18 sur demande owner (« techniquement, c'est compliqué ? fais un plan »).
> Statut : PLAN SEUL — aucun code. Propriété : à affecter (lane vidéo post-T5V, ou
> display). Référence : DESIGN-flux-scene-video.md §8 (l'item « HDR/colorspaces »).

## 0. Verdict de difficulté (la réponse courte)

**Techniquement : PAS compliqué pour un HDR OPT-IN limité à l'overlay scène** — c'est
surtout de la plomberie de configuration, parce que deux décisions déjà prises rendent
le chantier petit : ① l'overlay scène possède SON PROPRE canvas (scene-mount crée son
élément, sa surface, son `createGpuShared` — le chart 3D/SVG est un AUTRE canvas) ;
② `buildPipelines(device, format, …)` est DÉJÀ paramétrique au format — les 52
pipelines se re-plient pour `rgba16float` sans une ligne de WGSL nouvelle.
**Le fastidieux est ailleurs : la VALIDATION** (la vérité visuelle HDR exige un écran
HDR ; l'e2e headed sur écran SDR ne peut prouver que « configuré + parité SDR ») et
la matrice de support navigateurs (dégradé propre requis).
**Ce qui serait VRAIMENT complexe — et qui n'est PAS ce plan** : passer le CHART
ENTIER (chandelles/lignes) en HDR par DÉFAUT — là, les 91 goldens byte de l'oracle
sautent, et c'est un chantier display transverse (surfaces T6R.d/DP).

## 1. Les primitives plateforme (état de l'art, toutes existantes)

- `context.configure({ device, format: 'rgba16float', colorSpace, toneMapping: { mode:
  'extended' } })` — le canvas WebGPU HDR (Chrome ≥ ~129) : les valeurs > 1.0 passent
  au compositeur, qui tone-mappe selon l'écran. Sur écran SDR : clamp ≈ rendu SDR.
- `importExternalTexture({ source, colorSpace })` — l'UA fait la conversion
  colorimétrique de la vidéo (BT.601/709/2020, EOTF PQ/HLG) vers l'espace demandé,
  DANS le sampler externe : zéro shader à écrire. C'est le prolongement naturel du
  zéro-copie T5V : le kernel sceneTexExt ne change PAS d'un octet.
- Le blending premult `over` en float16 étendu est bien défini (les kernels sortent
  les mêmes valeurs ; le contenu SDR rend IDENTIQUE sur canvas étendu — la garantie
  de compat).

## 2. Architecture retenue : OPT-IN overlay-seul, dégradé total

Un flag de montage (`mountFluxSceneOverlay({ …, hdr: true })`) :
1. `surface.ts` : accepter `{ format, colorSpace, toneMapping }` optionnels ; en hdr,
   TENTER `rgba16float + toneMapping extended` (try/catch + feature-detect) ; échec ⇒
   retomber sur le chemin SDR ACTUEL (bgra8unorm préféré) — dégradé total, le patron
   maison. Le chart en dessous reste SDR ; la superposition HDR-sur-SDR est le travail
   NORMAL du compositeur (c'est déjà ainsi qu'une `<video>` HDR vit sur une page SDR).
2. `createGpuShared(device, fmt)` : INCHANGÉ (déjà par-format). Le mount HDR bâtit
   simplement ses pipelines au format float — code zéro, config seule.
3. `scene-video.ts` : passer `colorSpace` à `importExternalTexture` quand le mount est
   HDR (défaut 'srgb' aujourd'hui ; 'display-p3' en HDR — l'UA convertit PQ/HLG vers
   l'étendu automatiquement en mode extended).
4. GOLDENS INTACTS : le défaut reste SDR ⇒ gpu-oracle 91 byte-stables, e2e existants
   inchangés. L'HDR est une CONFIG, jamais un flip du défaut.

## 3. Découpage proposé (si affecté un jour)

- **H0 — spike (1-2 h)** : dawn-node accepte-t-il un target rgba16float aux 52
  pipelines (parité oracle du chemin opt-in) ? sonde navigateur configure-extended
  (matrice Chrome/Safari/Firefox du moment).
- **H1 — surface opt-in (½ j)** : le flag + détection + fallback ; pins node de l'objet
  de config (le patron « champ↦pin » T5V.a) ; gpu-bytes : le swapchain n'est pas
  compté (hors accounting), consigner.
- **H2 — couture vidéo (2 h)** : colorSpace à l'import ; matrice M-HDR au test module
  (fake device enregistre le descripteur — un champ de plus au deepEqual).
- **H3 — e2e headed (½ j)** : configure-success + parité SDR par signature-RGB
  (TOLÉRANCE, pas byte — l'aller-retour float16 arrondit) + no-crash sur machine SDR ;
  la VÉRITÉ VISUELLE HDR = checklist manuelle sur écran HDR (consignée, non-CI).
- **H4 — HORS plan** : chandelles/chart HDR par défaut = chantier display transverse
  (T6R.d/DP), avec re-scellage des goldens — NE PAS l'entamer depuis la lane vidéo.

## 4. Risques / points durs (les vrais)

- **Validation environnement-dépendante** : sans écran HDR, on prouve « configuré,
  stable, parité SDR », pas « beau en HDR ». Assumer la checklist manuelle.
- **Support inégal** (Safari/Firefox : extended/rgba16float variables) : le dégradé
  total doit être IRRÉPROCHABLE (try/catch + retombée SDR silencieuse comptée).
- **Mémoire** : swapchain float16 = ×2 octets sur le canvas overlay (borné, overlay
  seul) — à citer au contrat V5/budgets si activé.
- **Tone-mapping OS-variable** : deux machines HDR peuvent rendre différemment
  (compositeur) — jamais de pin pixel HDR, signatures tolérantes seulement.

## 5. Estimation totale

Cœur opt-in (H0→H3) : **~1 sous-tranche** (une grosse journée avec tests + 2-streak),
dominée par l'e2e et la matrice de dégradés — pas par le code (≈ 40-60 lignes de
plomberie). Le « compliqué » perçu venait du scénario chart-entier-par-défaut (H4),
qui reste un chantier séparé et n'est pas nécessaire pour afficher une vidéo HDR
correctement dans l'overlay.
