# Flux VM et runtime

[Documentation en français](README.md) · [Référence de la VM en anglais](../manual/reference/fvm/overview.md)

Le runtime d’analyse exécute un graphe typé sur les données fournies par l’hôte. L’interpréteur TypeScript permet le calcul par lot et incrémental. Le compilateur WebAssembly permet d’exécuter les chemins pris en charge sur le même graphe.

## Du code source au graphe

| Étape | Contrat |
| --- | --- |
| Analyser | `parseFlux` utilise la grammaire Lezer et produit un arbre et des diagnostics. [Parseur](../../src/flux/lang/parse.ts) |
| Construire et typer | `lowerProgram` construit l’AST. `inferProgram` détermine les kinds et vérifie les contraintes du programme. [AST](../../src/flux/lang/ast.ts) · [Inférence](../../src/flux/lang/infer.ts) |
| Abaisser | `lowerToDag` produit le graphe orienté acyclique, ses sorties et le plan mémoire. Certains programmes valides relèvent de surfaces pour lesquelles l’abaissement est encore partiel. [Abaissement](../../src/flux/lang/dag.ts) · [Bornes](../../src/flux/lang/limits.ts) |
| Optimiser et compiler | Les passes d’optimisation et l’émetteur Binaryen produisent un module Wasm. Les tests différentiels comparent ses sorties à celles de l’interpréteur sur des corpus définis. [Optimiseur](../../src/flux/lang/opt.ts) · [Émetteur](../../src/flux/lang/wasm.ts) · [Vérification](../manual/reference/fvm/verification.md) |

## Exécuter le même exemple sur les deux moteurs

Depuis la racine du dépôt, après `npm ci` sous Node.js 24 ou plus récent, lancer le bloc ci-dessous. Le programme additionne les deux derniers cours de clôture disponibles et produit `[2, 10]` sur chaque moteur.

```sh
node --input-type=module <<'JS'
import { parseFlux } from './src/flux/lang/parse.ts';
import { lowerProgram } from './src/flux/lang/ast.ts';
import { inferProgram } from './src/flux/lang/infer.ts';
import { lowerToDag } from './src/flux/lang/dag.ts';
import { runDag } from './src/flux/lang/interp.ts';
import { compileDagWasm } from './src/flux/lang/wasm.ts';

const source = 'plot vec.fold(window(close, 2), 0, agg.sum)';
const { tree, errors } = parseFlux(source);
if (errors.length) throw new Error(JSON.stringify(errors));

const ast = lowerProgram(source, tree);
const inferred = inferProgram(ast);
const diagnostics = inferred.diagnostics.filter((d) => d.severity === 'error');
if (diagnostics.length) throw new Error(JSON.stringify(diagnostics));

const { dag, unsupported } = lowerToDag(ast, inferred);
if (!dag) throw new Error(JSON.stringify(unsupported));

const price = Float64Array.of(2, 8);
const data = {
  time: Float64Array.of(0, 60),
  open: price, high: price, low: price, close: price,
  volume: Float64Array.of(1, 1),
};

const compiled = compileDagWasm(dag);
if (!compiled.ok) throw new Error(compiled.error);

for (const [engine, result] of [
  ['TypeScript', runDag(dag, data)],
  ['WebAssembly', compiled.mod.run(data)],
]) {
  if (!result.ok) throw new Error(result.error);
  console.log(engine, Array.from(result.sinks[0].columns[0]));
}
JS
```

## Modes d’exécution et intégration hôte

- **Batch TypeScript.** `runDag` lit des colonnes et renvoie les sorties du graphe. L’hôte fournit les colonnes de données et, le cas échéant, les valeurs de paramètres et les séries d’actifs préalignées. [Interpréteur batch](../../src/flux/lang/interp.ts)
- **Incrémental TypeScript.** `makeLive` prépare un moteur qui conserve l’état des noyaux entre les barres. Le chemin d’exécution incrémentale concerne l’avancement du calcul au fil des données. La construction Flux `live(e)` concerne la lecture provisoire de l’unité en formation pour la présentation. [Interpréteur incrémental](../../src/flux/lang/interp-live.ts) · [Référence temps et état](../manual/reference/spec/time-and-state.md)
- **WebAssembly.** Le module compilé expose notamment `run`, `advance`, `warmupRange`, `snapshot` et `restore`. La mémoire est bornée et le format de l’instantané est identifié. Une restauration attend un état compatible. [Contrat du module Wasm](../../src/flux/lang/wasm-run.ts) · [Modèle de mémoire](../manual/reference/fvm/memory-model.md)
- **Workers.** Le planificateur et les flottes de workers couvrent les chemins Node et navigateur. Le partage de mémoire dans un navigateur dépend des capacités et de l’isolation de l’hôte. La couche d’intégration de l’affichage fournit un service, un worker de compilation et des adaptateurs de scène. [Workers Node](../../src/flux/lang/workers.ts) · [Workers navigateur](../../src/flux/display/mw-fleet-browser.ts) · [Service d’affichage](../../src/flux/display/flux-service.ts) · [Intégration hôte](../manual/reference/fvm/host-integration.md)

Les budgets de mémoire, les bornes du graphe et les comparaisons différentielles s’appliquent aux chemins couverts par ces moteurs. La présentation WebGPU, les événements d’interface et l’exécution du plan APP ont leurs propres contrats. [Concurrence](../manual/reference/fvm/concurrency.md) · [Moteur de disposition et APP](layout.md)

## Produire et charger un FluxPack

```sh
npm run flux:pack -- build src/flux/lang/corpus/01-hello.flux --out hello.fluxpack --license UNLICENSED
```

Le paquet contient le module compilé, un manifeste et les métadonnées nécessaires au chargement. Les paquets en mode ouvert peuvent embarquer la source. Le mode fermé permet d’omettre cette source.

- `buildFluxPack` assure la construction du paquet. [Écriture](../../src/flux/pack/writer.ts)
- `openFluxPack` lit et contrôle le paquet et instancie le module conforme au contrat de chargement. [Chargement](../../src/flux/pack/loader.ts)
- `verifyPack` vérifie en plus la reproductibilité du module et du plan de scène lorsque la source est disponible. La valeur `verifiable` indique la disponibilité de cette vérification à partir de la source. [Vérification](../../src/flux/pack/verify.ts)

Le format FluxPack est implémenté. La résolution plus large des modules et des imports reste décrite dans le manuel. [Référence des paquets](../manual/reference/fvm/packages.md)
