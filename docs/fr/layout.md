# Liquid Layout Engine et API du plan APP

[Documentation en français](README.md) · [Carte de l’API en anglais](../../src/layout/README.md)

Liquid Layout Engine est le moteur de disposition côté hôte. Il organise les panneaux dans des cellules, des groupes d’onglets et des fenêtres. L’hôte fournit le contenu des panneaux, ses cibles DOM et les ports de rendu. Le moteur gère les interactions et la persistance du workspace. [Conception de Liquid Layout Engine](../DESIGN-liquid-layout-engine.md)

## Architecture du moteur

```mermaid
flowchart TD
    Widget["Widget hôte ou descripteur APP natif"] --> Slot["Registre des slots et UiTree"]
    Slot --> DOM["Hôte DOM et réconciliation"]
    Input["Souris, clavier et commandes de fenêtre"] --> Model["Modèle de workspace et stockage"]
    Model --> Solve["Solveur de splits et rectangles"]
    Solve --> DOM
    Solve --> Port["Ports des moteurs de rendu"]
    DOM --> Draw["Compositeur et chrome"]
    Model <--> Hub["Hub et persistance"]
```

Le modèle gère les placements et les révisions. Le solveur calcule les rectangles de chaque panneau
et des séparateurs. Les ports communiquent la géométrie aux moteurs de rendu montés dans les panneaux.
Le moteur de layout gère ses propres éléments d’interface et leurs interactions.

Le [premier exemple de solveur](../../src/layout/README.md#compute-a-two-panel-layout) calcule deux
panneaux de 396 px de large et un séparateur de 8 px dans une fenêtre de 800 px. Il s’exécute sous Node
sans navigateur. [Tests du solveur](../../src/layout/layout-solver.test.mjs)

## Entrées de l’API TypeScript

| Besoin | Entrée et contrat |
| --- | --- |
| Décrire une application | `AppDescriptor`, `stepApp` et `foldApp` pour l’état, les messages et l’exécution sans navigateur. [Descripteur et exécution pas à pas](../../src/layout/app-descriptor.ts) |
| Contribuer à un emplacement | `createSlotRegistry` enregistre des contributions sous un identifiant de slot. `contribute` renvoie un handle révocable. Le registre compose le contenu selon le contexte courant. [Registre des slots](../../src/layout/slots.ts) |
| Référencer des entrées bornées | `emptySlotmap`, `slotmapAdd`, `slotmapGet` et `slotmapRemove` gèrent des références associées à une génération. [Slot map](../../src/layout/slotmap.ts) |
| Construire une vue | `h` construit les nœuds de vue. Le réconciliateur applique les changements à un adaptateur, par exemple l’hôte DOM ou l’hôte de référence des tests. [Arbre de vue](../../src/layout/vnode.ts) · [Réconciliateur](../../src/layout/reconciler.ts) · [Adaptateur DOM](../../src/layout/dom-host.ts) |
| Placer les panneaux | `createLayoutModel` pilote l’état du workspace et ses commandes. `solveLayout` calcule les rectangles des cellules et des séparateurs à partir de l’arbre de splits. [Modèle](../../src/layout/layout-model.ts) · [Commandes](../../src/layout/layout-store.ts) · [Solveur](../../src/layout/layout-solver.ts) |
| Monter le moteur DOM et les interactions | `createLayoutDom` reçoit le modèle, le planificateur de redimensionnement, les points de montage et le port de rendu. Les contrôleurs traitent glisser-déposer, redimensionnement et dispositions spatiales. [API DOM](../../src/layout/layout-dom.ts) · [Styles du moteur](../../src/layout/chrome.css) · [Contrôleur de déplacement](../../src/layout/drag-controller.ts) |
| Brancher le rendu | `createPort` fournit un point d’accès typé et `RendererHost` définit le contrat de rendu. Le compositeur et le moteur de peau gèrent les surfaces graphiques. [Port](../../src/layout/port.ts) · [Hôte de rendu](../../src/layout/renderer-host.ts) · [Compositeur](../../src/layout/chrome-compositor.ts) |
| Synchroniser et persister | Le hub et ses clients échangent des commandes et des révisions de workspace. Le moteur fournit un écrivain durable et l’adaptateur IndexedDB. [Hub](../../src/layout/hub-core.ts) · [Transport](../../src/layout/hub-transport.ts) · [Écriture durable](../../src/layout/db-writer.ts) |

## Rejouer un descripteur applicatif natif

Le contrat reprend l’architecture Elm. `init` donne le modèle initial. `update` reçoit le modèle et un message et renvoie le modèle suivant et une liste de commandes. `view` produit un arbre de vue et `subs` déclare les abonnements. `foldApp` applique une suite de messages et consigne les descripteurs de commande. L’exemple tourne sous Node via l’hôte TypeScript.

```sh
node --input-type=module <<'JS'
import { foldApp } from './src/layout/app-descriptor.ts';
import { h } from './src/layout/vnode.ts';

const compteur = {
  id: 'compteur',
  capabilities: [],
  init: () => ({ total: 0 }),
  update: (model, msg) => ({
    model: { total: model.total + msg.delta },
    cmds: [],
  }),
  view: (model) => h('p', {}, String(model.total)),
  subs: () => [],
};

const { model } = foldApp(compteur, {}, [{ delta: 2 }, { delta: 8 }]);
console.log(model.total);  // 10
JS
```

Le descripteur natif sert aux tests du contrat et au pliage déterministe de séquences de messages. Le moteur générique d’effets de statecharts et le journal de disposition existent côté hôte. La boucle d’effets, le journal applicatif et la livraison des abonnements demandés par des programmes Flux relèvent du raccordement du plan APP. [Tests de descripteurs](../../src/layout/app-descriptor.test.mjs) · [Contrat du plan APP](../DESIGN-flux-app-plane.md)

## Le raccordement des programmes Flux

Le parseur, l’AST et l’inférence reconnaissent la surface du plan `app`. Le pont prévu doit adapter le programme Flux compilé au descripteur et aux interfaces du moteur hôte. Il doit aussi relier les commandes au contrôle des capacités, au journal applicatif et aux pilotes d’abonnement. [État d’implémentation](../IMPLEMENTATION.md) · [Référence du plan APP](../manual/reference/spec/app-plane.md)

Dans le langage Flux, `layout.partition` et `layout.treemap` calculent des géométries sur des données. Le moteur de disposition TypeScript utilise ses propres modèles pour les panneaux d’une interface. [Exemples des API de calcul](fdk.md#opérations-accessibles-depuis-flux)

## Vérifier le moteur

```sh
npm run typecheck
npm run test:layout
```

Les tests couvrent le modèle, les ports, la composition DOM, les gestes, les changements de fenêtre, le hub et la géométrie des scènes. Les contrats multi-fenêtre et les règles de persistance sont documentés séparément. [Conception multi-fenêtre](../DESIGN-p7-xwindow.md) · [Spécification de la persistance](../SPEC-13bis-durable-epoch.md)
