# BRIEF — budgets & politique vidéo pour le contrat V5 (lane T5-VIDÉO → T6R.c)

> Le brief formel PROMIS (sync owner 2026-07-17/18 — l'agent T6R tient la section
> budgets de son contrat V5 « PROPOSÉ, en attente brief T5V » jusqu'à réception).
> Émis à la clôture T5V.c (2026-07-18). Les DÉFAUTS ci-dessous sont des propositions ;
> la POLITIQUE (et son enforcement) t'appartient — implémente/ajuste dans T6R.c.

## 1. Ce que la vidéo POSSÈDE déjà (rien à faire côté V5)

- **GPUExternalTexture = HORS-EVICTION PAR NATURE** : importée à chaque (clé, tâche),
  jamais résidente — aucun état à gérer. Déclare-les hors-périmètre au contrat.
- Le lifecycle s'auto-régule (battements/idle/wake — repos = 0 rAF, unit-prouvé) ;
  aucun besoin d'un tick de politique.

## 2. Le SEUL résident : la fallbackTex (rgba8, 1 niveau)

Une par clé, créée LAZY, détruite à la mort/replace/re-cadrage/dispose. Cas d'usage :
poster (jusqu'à la 1re frame), GIF/APNG/WebP (copy permanent), vidéo sans
importExternalTexture (dégradé). **Elle est ÉVINÇABLE comme un asset NORMAL** :
- Cycle garanti par la lane : evict → `s.fallbackTex = null` (destroy chez toi ou
  signale — au choix du contrat) → la prochaine copie la RE-CRÉE (ensureFallback lazy,
  déjà livré) → re-peinte au battement suivant. Jamais un crash (copyFrame catch).
- Interlocuteur : `scene-video.ts` (le sous-module des hosts) ; l'accès par
  `videoCounters()` pour l'observabilité.

## 3. Défauts PROPOSÉS (à ratifier/ajuster dans V5)

| Budget | Défaut proposé | Rationale |
|---|---|---|
| Vidéos simultanées (sources vivantes) | **4** | décoration de chart — au-delà, un dashboard vidéo n'est plus un chart ; 4 × rVFC ≈ négligeable CPU |
| Dims max fallbackTex | **1920×1080** (≈ 8,3 Mo rgba8) | le bench Dawn : copy 1080p = 651 µs/frame (~2 % budget frame @30fps) — viable mais plafonné ; au-delà : downscale au décodage (politique) ou refus compté |
| Mémoire fallback totale | **≤ 32 Mo** (≈ 4×1080p) | cohérent avec le budget §8.5 « ≤128 Mo par chart » — la vidéo n'en prend qu'un quart au pire |
| Frames animated en vol | **1** (décodage à la demande, déjà livré) | jamais un GIF entier décodé — mémoire bornée par construction |

## 4. Points de couture pour l'enforcement

- Refus/éviction = passer par la MORT PROPRE existante (`disposeSource` +
  `notifyChanged`) — le draw stale disparaît au repack avant tout render (l'argument
  de sûreté scellé T5V.b) ; compte-les (un compteur `evicted` chez toi ou étends
  `counters()`).
- Clés partagées : genre inconnu = asset générique (ton ACK) ; la clé vidéo PRIME à
  la collision (consigné).
- Types FIGÉS (ton ACK) : `asset()` rend `{texture, w, h, ext?}` ; `extFrame?(clé)`
  optionnelle sur SceneHosts.

## 5. Hors-budgets (déjà tranché, pour mémoire)

Préchargement = politique V5 si tu veux l'ouvrir (défaut : rien — l'élément du
consommateur décide) ; HDR = plan séparé (`PLAN-flux-video-hdr.md`), non affecté ;
mips fallback/unload(clé) = registre lane (§8 du DESIGN), réouvrables sur besoin.
