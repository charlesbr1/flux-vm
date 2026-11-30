# Schémas de l’architecture Flux

[Documentation en français](README.md) · [Index en anglais](../DIAGRAMS.md)

## Compilation et exécution

![Du texte Flux au graphe typé, avec vérification de causalité et planification de la mémoire](../flux/assets/compile-pipeline.svg)

Le compilateur analyse le programme, infère les types dimensionnels et réserve la mémoire selon la durée de vie des valeurs. [Guide de la VM](fvm.md)

![Le graphe typé alimente l’interpréteur et WebAssembly. Les deux sorties sont comparées bit à bit](../flux/assets/one-graph-two-engines-one-gate.svg)

Le même graphe alimente les deux moteurs. Un corpus de vérification compare les sorties octet par octet. [Vérification en anglais](../manual/reference/fvm/verification.md)

## Calcul, scène, transition et application

![Les quatre plans de Flux et les flux autorisés entre eux](../flux/assets/four-planes.svg)

Les règles de passage entre les plans protègent le calcul des effets de présentation et des entrées de l’hôte. [Langage et horloges](langage.md) · [État d’implémentation](../IMPLEMENTATION.md)

## Bibliothèques et capacités

![Cinq types de collections bornées](../flux/assets/collections-five-kinds.svg)

Les cinq familles de collections offrent des opérations adaptées à leur structure. [Bibliothèques FDK](fdk.md)

![Étapes d’une demande de capacité adressée à l’hôte](../flux/assets/capability-request-flow.svg)

Le schéma décrit le modèle de capacités prévu pour les effets de l’hôte. La page de statut indique les éléments disponibles. [État d’implémentation](../IMPLEMENTATION.md)

## Moteur de layout et références bornées

![Un slotmap borne les entrées et vérifie la génération de chaque handle](../flux/assets/app-slotmap.svg)

Un handle désigne un emplacement et une génération. L’API invalide les anciennes références à un emplacement réutilisé. [Moteur de layout et API APP](layout.md)

## Workers et format de distribution

![Plusieurs workers lisent les mêmes colonnes d’entrée en mémoire partagée](../flux/assets/worker-substrate-ownership.svg)

Les workers partagent les entrées et gèrent leur état mutable. [Exécution parallèle](fvm.md)

![Contenu d’un FluxPack avec module compilé, manifeste et provenance](../flux/assets/fluxpack-anatomy.svg)

[Format FluxPack](fvm.md#produire-et-charger-un-fluxpack) · [Les 67 figures SVG du manuel](../flux/assets/)
