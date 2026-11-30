# Flux VM

**Flux est un langage de programmation créé pour ce projet et conçu pour la machine virtuelle Flux (FVM).** Le compilateur, l’interpréteur et les composants hôtes sont écrits en TypeScript. La FVM exécute des programmes Flux pour le calcul déterministe par flux de données et les applications interactives. Elle dispose d’un backend WebAssembly. Le projet comprend aussi le kit de développement FDK, un moteur de scène et le moteur d’interface Liquid Layout Engine. Une partie de la bibliothèque standard est écrite en Flux.

Cette version est en cours de développement. Le runtime d’analyse, les bibliothèques principales et le moteur de layout hôte sont utilisables. Le raccordement d’un bloc Flux `app { ... }` au moteur de layout reste à réaliser.

[English README](README.md) · [Documentation en français](docs/fr/README.md) · [Manuel de référence en anglais](docs/manual/README.md) · [Schémas d’architecture](docs/fr/schemas.md) · [Site du projet](https://flux.xmit.dev/)

[![Un graphe typé alimente l’interpréteur et WebAssembly. Leurs sorties passent la même vérification](docs/flux/assets/one-graph-two-engines-one-gate.svg)](docs/fr/schemas.md)

## Exécuter Flux

Depuis le dépôt, utilise Node.js 24 ou une version plus récente.

```sh
npm ci
npm run flux:pack -- build src/flux/lang/corpus/01-hello.flux --out hello.fluxpack --license UNLICENSED
```

Cette commande compile `plot close` et produit un FluxPack. On peut aussi écrire ce programme Flux, qui utilise `agg.sum` :

```flux
plot vec.fold(window(close, 2), 0, agg.sum)
```

Pour les deux valeurs de clôture `2, 8`, le résultat est `2, 10` dans l’interpréteur et en WebAssembly. D’autres programmes figurent dans le [corpus](src/flux/lang/corpus/).

## Ce que contient le projet

| Composant | Rôle |
| --- | --- |
| **Langage et compilateur** | Analyse syntaxique, inférence des types dimensionnels, construction d’un graphe orienté acyclique (DAG), vérification des bornes de calcul et planification de la mémoire. [Sources](src/flux/lang/) |
| **Machine virtuelle Flux (FVM)** | Exécution du même graphe par l’interpréteur TypeScript par lots ou en incrémental et par le backend WebAssembly. Le code comprend des workers, des vérifications de parité et la sauvegarde et restauration de l’état. [Runtime](docs/fr/fvm.md) |
| **Bibliothèques et API du FDK** | Calcul, séries temporelles, tables, matrices, collections, unités, couleurs et gestion d’actifs. Les familles `order`, `pred`, `fn` et `agg` contiennent 24 fonctions écrites en Flux. Les briques NET sont disponibles côté hôte TypeScript. [FDK](docs/fr/fdk.md) |
| **Scène et éditeur** | Plans de scène, affichage WebGPU, événements, animation et vidéo. Analyse du code, complétion, formatage et prévisualisation dans CodeMirror. [Scène](src/flux/display/) · [Éditeur](src/flux/editor/) |
| **Liquid Layout Engine** | API TypeScript de composition d’interface. Slots et ports, arbres de vue, disposition et redimensionnement des panneaux, gestes et persistance des espaces de travail. Le socle APP/TEA fournit un descripteur natif et un pliage déterministe des messages. [API de layout et socle APP](docs/fr/layout.md) |
| **FluxPack** | Format de distribution du code compilé et des métadonnées. Génération, chargement, vérification et contrôle de reproductibilité. [Sources](src/flux/pack/) |

Les fonctions Flux `layout.partition` et `layout.treemap` sont exécutables dans les deux backends. Le moteur d’interface Liquid Layout Engine fournit ses propres API TypeScript. [État détaillé des composants](docs/fr/README.md)

## Explorer la documentation

[![Les quatre plans du projet](docs/flux/assets/four-planes.svg)](docs/fr/schemas.md)

- [Manuel technique en français](docs/fr/README.md) — langage, machine virtuelle, bibliothèques et API.
- [Les 56 pages du manuel de référence](docs/manual/README.md) — guide, spécifications, FVM et FDK en anglais.
- [Bibliothèques et API du FDK](docs/fr/fdk.md) — prélude, calcul, collections, types, capacités et état du réseau.
- [Moteur de layout](docs/fr/layout.md) — architecture, API TypeScript et état du raccordement APP.
- [Schémas](docs/fr/schemas.md) — guide de lecture en français et accès aux 67 figures d’origine.

## Vérifications

```sh
npm run typecheck
npm run test:flux
npm run test:layout
npm run check:docs
```

Pour vérifier les workers dans Chromium, lance `npx playwright install chromium` une première fois, puis `npm run test:browser`.

La [documentation de développement](docs/README.md) réunit les plans de conception, les rapports de reprise et les liens vers les spécifications. La [bibliothèque graphique JavaScript Chart API](https://github.com/charlesbr1/chart-api) possède son propre dépôt.

## Provenance

Le code Flux vient de `wyckoff-game-draft` (`9bae4f4b2`), de `syntax-lane` (`0207ba3c2`) et de `flux-net-impl` (`89a92b4cf`). Les fusions Flux sont enregistrées dans la branche locale au commit `cf910e808`. Les compléments génériques de layout et leurs provenances sont indiqués dans le [plan du moteur](docs/DESIGN-liquid-layout-engine.md).
