# Programmer en Flux

[Documentation en français](README.md) · [Guide du langage en anglais](../manual/guide/01-what-is-flux.md)

Un programme Flux décrit un graphe de calcul. À chaque pas de l’horloge, les valeurs d’entrée alimentent les opérations dont dépendent les sorties. Par exemple, `close` désigne le flux des cours de clôture et la moyenne mobile dépend de sa fenêtre d’observation.

```flux
def moyenne(s, n = 20) = sma(s, n)
plot moyenne(close, input(20))
```

`def` définit ici une fonction réutilisable, `input` déclare un paramètre et `plot` crée une sortie. L’hôte choisit comment présenter la sortie. Les exemples livrés couvrent aussi les fonctions de première classe, les collections et les constructions pour les scènes. [Corpus des programmes Flux](../../src/flux/lang/corpus/)

## Types dimensionnels

Un `kind` décrit la forme et la dimension d’une valeur. Un prix et un oscillateur restent distincts, même si l’hôte les transporte dans des colonnes numériques. L’inférence suit ces dimensions dans les opérations et fournit les diagnostics ainsi que les indications de présentation. [Référence des kinds](../manual/reference/spec/kinds.md) · [Moteur d’inférence](../../src/flux/lang/infer.ts)

```flux
r = rsi(close, 14)
plot r
```

Le RSI a pour kind `osc(0,100)`. Une sortie porte ainsi des informations exploitables pour l’échelle et le panneau qui l’affichent. [Référence de l’inférence](../manual/reference/spec/inference.md)

## Causalité, fenêtres et horloges

Un décalage tel que `close[1]` lit une valeur passée. `window(close, 20)` construit une fenêtre bornée et `scan` permet d’entretenir un état d’un pas au suivant. Une série peut produire `na` tant que les données nécessaires manquent, par exemple au début de la période d’amorçage. [Temps et état](../manual/reference/spec/time-and-state.md)

```flux
r = rsi(close, 14) @ "1h"
plot r
```

L’expression s’aligne sur la dernière unité horaire clôturée. Dans le runtime actuel, employer le littéral de durée pour ce calcul. Les horloges comme valeurs, par exemple `tf("1h")` à droite de `@`, relèvent de l’abaissement prévu. `live(e)` donne accès à l’unité en formation sur les sorties de présentation autorisées. Les valeurs provisoires de `live()` sont exclues de l’oracle de réexécution déterministe. [Horloges et alignement des séries](../manual/reference/spec/time-and-state.md)

## Les quatre plans

| Plan | Contrat et état du code |
| --- | --- |
| **ANALYSIS** | Calcul déterministe sur les données confirmées. Le compilateur et les moteurs batch et incrémental sont présents. [Guide de la VM](fvm.md) |
| **CANVAS** | Décrit la présentation à partir de signaux et de plans de scène. Le dépôt fournit la matérialisation, l’overlay WebGPU et des mécanismes d’interaction. [Référence Canvas](../manual/reference/spec/canvas.md) |
| **TRANSITION** | Décrit l’interpolation de la présentation. Des fondations d’animation et de transition existent. La référence décrit le périmètre visé. [Référence Transition](../manual/reference/spec/transitions.md) |
| **APP** | Décrit l’état applicatif, les messages, les commandes et les abonnements. La surface du langage est analysée et le socle hôte existe. Le raccordement de l’exécution des programmes Flux à ce socle reste en chantier. [Plan APP et moteur hôte](layout.md) |

## Vérifier un premier fichier

Depuis la racine du dépôt, avec Node.js 24 ou plus récent, la commande suivante compile le programme `plot close` en FluxPack. Le guide du runtime détaille ensuite l’exécution des résultats et la vérification du fichier. [Flux VM et FluxPack](fvm.md)

```sh
npm ci
npm run flux:pack -- build src/flux/lang/corpus/01-hello.flux --out hello.fluxpack --license UNLICENSED
```

Pour la syntaxe complète, les opérateurs et les diagnostics, consulter les références. [Grammaire](../manual/reference/spec/grammar.md) · [Opérateurs](../manual/reference/spec/operators.md) · [Éditeur](../manual/guide/12-working-in-the-editor.md)
