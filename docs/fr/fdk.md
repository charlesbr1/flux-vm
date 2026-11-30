# API et bibliothèques du FDK

[Documentation en français](README.md) · [Référence du FDK en anglais](../manual/reference/fdk/overview.md)

Le Flux Development Kit fournit des opérations accessibles depuis le langage et des contrats d’intégration pour les hôtes. La carte d’implémentation précise les fonctions disponibles dans cette version. [État d’implémentation](../IMPLEMENTATION.md)

## Bibliothèque standard écrite en Flux

Le dépôt contient 24 corps de fonctions `def` écrits en Flux au sein de chaînes dans `stdlib-fns.ts`. Le compilateur analyse ces corps avec son parseur Flux et les abaisse avec les mêmes mécanismes que les fonctions utilisateur. [Source des définitions](../../src/flux/lang/stdlib-fns.ts) · [Essais sur les deux moteurs](../../src/flux/lang/fns.test.mjs)

| Famille | Définitions incluses |
| --- | --- |
| `order` | `asc`, `desc`, `by`, `byDesc`, `then`, `reverse` |
| `pred` | `above`, `below`, `between`, `outside`, `isNa`, `not`, `all`, `any` |
| `fn` | `id`, `const`, `compose`, `pipe` |
| `agg` | `sum`, `lowest`, `highest`, `first`, `last`, `count` |

```flux
plot vec.fold(window(close, 2), 0, agg.sum)
```

`agg.sum` est la fonction appliquée à l’accumulateur et à chaque élément de la fenêtre. Pour essayer ce programme avec les deux moteurs, voir l’exemple exécutable. [Exemple de la VM](fvm.md#exécuter-le-même-exemple-sur-les-deux-moteurs)

## Opérations accessibles depuis Flux

| Domaine | Surface disponible et références |
| --- | --- |
| Calcul | Opérations numériques, statistiques et chronologiques, indicateurs, tables et matrices. Les tests couvrent notamment le tri, les groupements, les jointures et les opérations sur colonnes. [Calcul](../manual/reference/fdk/compute.md) · [Tests des tables](../../src/flux/lang/table.test.mjs) |
| Collections | Capacités bornées et opérations sur `Vec`, `Deque`, `Map`, `Set` et `Tree`. Le contrat exact dépend du conteneur et de l’opération. [Collections](../manual/reference/fdk/collections.md) · [Tests](../../src/flux/lang/collections.test.mjs) |
| Unités et couleur | Mesures typées, conversions prises en charge et opérations sur le kind `color`. [Unités](../manual/reference/fdk/units.md) · [Couleur](../manual/reference/fdk/color.md) |
| Actifs | Opérations prises en charge sur les identités et séries d’actifs, avec alignement causal et colonnes fournies par l’hôte. [Actifs et monnaies](../manual/reference/fdk/asset-currency.md) · [Tests](../../src/flux/lang/asset.test.mjs) |
| Géométrie de disposition | `layout.partition` découpe un intervalle et `layout.treemap` calcule des rectangles pondérés. Ces primitives ont des tests TypeScript et Wasm. [Tests de partition](../../src/flux/lang/table-domain.test.mjs) · [Tests de treemap](../../src/flux/lang/table-completion.test.mjs) |

```flux
t = layout.treemap([6, 6, 4, 3, 2, 2, 1], {x: 0, y: 0, w: 6, h: 4})
plot t[0].x, t[2].w, t[6].x
```

Les fonctions de géométrie Flux calculent des valeurs. Les panneaux, les slots, les gestes et les fenêtres sont gérés par l’API TypeScript de Liquid Layout Engine. Les propositions `tidyTree`, `radial`, `distribute` et `force` restent en chantier. [Moteur de disposition](layout.md)

## NET côté hôte

NET est une bibliothèque TypeScript dans `src/flux/net/`. Elle fournit notamment le découpage borné des messages, des codecs JSON, CSV, CBOR et MessagePack, les schémas et curseurs, la pagination, les sessions, les autorisations et des primitives de télémétrie. [Source de NET](../../src/flux/net/) · [Référence réseau](../manual/reference/fdk/net.md)

L’étape N14 est en revue. La composition du moteur réseau et les pilotes hôtes doivent encore être terminés, puis les commandes et abonnements typés doivent être raccordés au plan APP. Les API de requête décrites par le manuel correspondent donc à la cible du langage. [Passation NET](../HANDOFF-flux-net-impl.md) · [Plan APP](../DESIGN-flux-app-plane.md)

## Autres API du FDK

Le texte, l’i18n structurée, les services hôtes, le serveur et certaines surfaces d’affichage et d’actifs sont à des stades différents de conception ou d’implémentation. Consulter la carte d’implémentation et les documents de conception pour reprendre un chantier. [État d’implémentation](../IMPLEMENTATION.md) · [Plan de factorisation](../DESIGN-flux-factorisation.md)
