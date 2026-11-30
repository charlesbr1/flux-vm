// P1-a — fonctions PREMIÈRE CLASSE à l'étage statique, verrouillées en forme d'arbre et de
// valeurs. Une valeur-fonction est une donnée de COMPILATION : liable (bind/let/block),
// passable (position HO, param-HOF de def, étiquettes D14), retournable (combinateur),
// sélectionnable (if-fonction — la SÉLECTION est runtime, les fonctions jamais), curryable
// (CallT postfix : `mk(5)(close)` et `((a) -> (b) -> a*b)(3)(v)` parsent déjà — zéro
// grammaire neuve). L'effacement par instanciation précède le DAG (0 closure, I7 intact).
def tenX(x) = x * 10
def mk(k) = (x) -> x + k
def compose(f, g) = (x) -> f(g(x))
double = (x) -> x * 2
inc = (a) -> a + 1
sel = if close > 5 then double else inc
w = window(volume, 4)
byRef = vec.map(w, tenX)
byLam = vec.map(w, (x) -> x * 10)
byPh = vec.map(w, _ * 10)
curried = mk(5)(close)
inline1 = ((a) -> (b) -> a * b)(3)(volume)
composed = compose(inc, double)(volume)
scoped = let f = (x) -> x - 1 in f(close)
blocky = { g = (x) -> x + 2; g(close) }
labeled = double(x: volume)
folded = fold(w, 0, (acc, el) -> acc + el)
plot byRef[3], byLam[3], byPh[3]
plot sel(volume), curried, inline1, composed, scoped, blocky, labeled, folded
