// REJET : `let` n'existe qu'en EXPRESSION (`let x = e in corps`) — la liaison top-level
// est nue (`x = e`). Un `let` en tête de statement est une erreur de syntaxe, RÉCUPÉRÉE
// si gracieusement par le GLR que le lowering abaisse quand même le BindStmt : tout
// consommateur DOIT gater parseFlux(src).errors (leçon revue étape-4 pass-3 : nos propres
// tests ont écrit cette syntaxe invalide pendant 3 étapes sans qu'aucun gate ne morde).
let n = input(20, 2..500)
plot ema(close, n)
