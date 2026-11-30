# Manuel technique Flux en français

[Schémas d’architecture](schemas.md)

Flux est un langage de calcul sur des flux de données, associé à une machine virtuelle, au kit de développement FDK et à des composants d’interface. Ce guide décrit ce que l’on peut exécuter dans le dépôt et les contrats qui guident la suite du développement.

| Sujet | Par où commencer |
| --- | --- |
| **Langage Flux** | Écrire un indicateur, comprendre les types dimensionnels et les horloges. [Guide du langage](langage.md) |
| **Flux VM** | Suivre la compilation, exécuter le même programme Flux dans l’interpréteur TypeScript ou le backend WebAssembly, intégrer un hôte. [Guide du runtime](fvm.md) |
| **FDK et bibliothèques** | Trouver les fonctions écrites en Flux, les opérations intégrées et les API disponibles côté hôte. [Guide des API et bibliothèques](fdk.md) |
| **Liquid Layout Engine** | Monter une interface côté hôte, gérer les emplacements et comprendre le raccordement au plan APP. [Guide du moteur de disposition](layout.md) |

## En anglais

Le manuel de référence détaille la grammaire et les quatre plans du langage, la machine virtuelle, les formats et les API du FDK. Il couvre aussi des fonctions de la cible v1 en cours de développement. [Manuel technique en anglais](../manual/README.md)

La carte d’implémentation et l’index de développement relient les fonctionnalités au code, aux tests et aux documents de conception. [État d’implémentation](../IMPLEMENTATION.md) · [Documentation de développement](../README.md)

Pour l’API graphique JavaScript de navigateur, voir le dépôt Chart API. [Chart API](https://github.com/charlesbr1/chart-api)
