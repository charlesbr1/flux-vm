# GUIDE — utiliser le pilier CALCUL de Flux

> **Guide d'auteur** (indicateurs, dataframes, stats, finance, tableur — le plan ANALYSE). La **spécification de conception** est dans [`DESIGN-flux-compute.md`](DESIGN-flux-compute.md) ; ce guide montre **comment s'en servir, comment ça marche, comment ça se configure**. Les exemples suivent la grammaire gelée (une seule flèche `->`, `match`/`variant`, `record`/`vec`, le chaînage UFCS `.`, `@` pour la clock/resample, `with {}` pour **redéfinir** une colonne existante). Le tag d'actif/devise `price[B,Q]` est détaillé dans [`DESIGN-flux-asset-currency.md`](DESIGN-flux-asset-currency.md).

## 1. Le modèle mental — DÉCRIRE une expression, le MOTEUR ÉVALUE

Tu n'écris **jamais** une boucle, un buffer, ni un `await`. Tu **décris une expression** — une fonction pure de tes séries d'entrée — et le **moteur l'évalue** : il l'inline en un DAG typé, choisit le kernel natif, et la fait tourner **par barre** (live) ou **en lot** (replay), **byte-identique** entre l'interpréteur d'édition et le WASM expédié. Le résultat est un **signal** (une valeur par barre), une **série**, une **`Table`** ou un **scalaire** — jamais un effet de bord.

```
  DÉCRIRE ───────────────────▶  le MOTEUR ÉVALUE ──────────────▶  un RÉSULTAT typé
  une expression PURE           inline→DAG · kernel natif          signal / série / Table / scalaire
  sur series()/une Table        borné · dimensionnel · byte-id     (tracé, ou consommé en aval)
```

Trois conséquences :
- **Tout est PUR, CAUSAL, sans repaint** — `e[t]` ne dépend que de `[0..t]` (les délais sont gelés `[Delay] n:lit ≥0`) ⇒ regarder le futur est **inexprimable**. Le live et le backtest donnent les **mêmes octets** (I3).
- **Tout est BORNÉ** — chaque fenêtre/cap/itération porte un littéral const (`:lit`) ≤ `N_max`/`Mat_max` ⇒ le **coût/barre est calculable au compile**, rejeté avant exécution (`[ErrTotal]`), jamais tué en cours. Pas de boucle libre, pas de fuite.
- **Tout est DIMENSIONNEL + BYTE-DÉTERMINISTE** — un `price` n'est pas un `volume`, un `BTC` n'est pas un `ETH` : additionner deux devises est `[ErrDim]` **au compile** ; et le résultat est bit-identique cross-machine (f64 scalaire, 0 SIMD, 0 réassociation FP, ordre de réduction épinglé) — base du replay et de l'anti-triche.

## 2. Les briques — quand utiliser quoi

| Brique | Pour | Forme |
|---|---|---|
| **Les 84 kernels** `sma ema rsi macd bb atr vwap obv stoch adx …` | un **indicateur** sur une série | `ema(close, 20)` (UFCS : `close.ema(20)`) |
| **`Table` / `Col`** (dataframe SoA) | tabuler, filtrer, regrouper, joindre | `series(id).toTable(n)` puis verbes `.` |
| **`Mat` + `stat.*` + linalg** | matrices, corrélation, FFT, optimisation | `covMat(cols)` · `eigSym(m)` · `fft(v)` |
| **Bibliothèques de domaine** `sharpe rollOls(beta) drawdown impliedVol ytm duration laspeyres fisher …` | finance / éco bornées | `rollOls(y, x, 60)` · `impliedVol(…)` |
| **Le tableur** `SUM AVERAGE VLOOKUP SUMIF COUNTIF …` | une feuille réactive bornée | recettes `Table` live-gatées (§3g) |

Règle de poche : **une série → un kernel** (`ema(close,20)`) · **plusieurs colonnes / regrouper / joindre → une `Table`** · **matrices/stats → `Mat`/`stat.*`** · **risque/option → la lib de domaine §6** · **une feuille → le tableur §7**. Tout se compose par **chaînage UFCS `.`** (jamais un pipe `|>`), et tout flux/série porte un **kind** (et un **tag d'actif** `[B,Q]`) que le moteur propage et vérifie.

## 3. Recettes

### (a) Un indicateur — un kernel sur une série
Un kernel opère sur **une série** ; son **kind** est propagé (le tag d'actif `[B,Q]` *ride* le kind), causal :
```
def squeeze(n) = (bb(close, n, 2).upper - bb(close, n, 2).lower) < (keltner(close, n, 1.5).upper - keltner(close, n, 1.5).lower)   // bb/keltner → record{upper,middle,lower:price} ; (upper−lower) = price−price → level ; level < level → signal
def trend()    = ema(close, 50) cross_up ema(close, 200)           // cross_up = l'infixe gelé, jamais .crossUp(…)
plot bandUp = sma(close, 20) + 2 * stdev(close, 20)                // price + level → price (combinaison affine [Affine])
```
`sma+2·stdev` type juste **parce que** `stdev→level` et `level + price → price` (dimensionnel). Multi-timeframe = un `@clock`, pas un recalcul : `rsi(close, 14) @ tf("1h")` resample **à la clôture** (causal), byte-identique.

### (b) Une dataframe SoA — `series → Table`, `derive`/`where`
Une `Table` est un **record de colonnes** (Struct-of-Arrays). `series(id).toTable(n:lit)` fenêtre les champs en colonnes ; `where` prend un **masque-colonne** (pas une row-lambda), `derive` **ajoute** une colonne (jamais `with`, réservé à la *redéfinition*) :
```
def liquid_bars(n) = series("BTC").toTable(n)                       // Table<{open..close, volume}, n>
  .derive(range: high - low)                                       // colonne FRAÎCHE (record étendu)
  .where(t.volume > sma(t.volume, 20) and t.range > atr(14))       // MASQUE length-préservant, jamais filter
  .select(time, close, volume, range)                              // projection [Proj]
```
La sélection **ne supprime jamais de lignes** : elle **masque** (pose `live==0`) et recompte `count` ; le SoA et la fusion de passes sont préservés. Un nom de colonne nu (`time`, `close`) se résout en **projection statique** `[Proj]` contre le schéma, **jamais** vers le `close` ambiant du chart.

### (c) Regrouper + réduire — `groupBy` + `agg`, GATÉ-`live`
Le regroupement déclare son cap (`maxGroups:G:lit`) ; chaque réducteur **réduit les lignes vivantes** (`live==1`) — les `na`/tombales sont **exclues AVANT** réduction (≠ propagées) :
```
def daily_vwap() = series("BTC").toTable(N)
  .groupBy((r)->{ y: year(r.time), d: dayOfYear(r.time) }, maxGroups: 366)   // clé COMPOSITE d'accesseurs (year/dayOfYear → num) ; lambda parenForm ASCII ; ordre lexicographique
  .agg((g)->{ vwap: (g.close * g.volume).sum() / g.volume.sum(),   // pv÷volume → price (KILLER #1)
              hi:   g.high.highest() })
```
Un réducteur d'**ordre** (`median`/`quantile`) exige en plus `maxPerGroup:M:lit` (il retient les valeurs du groupe) ⇒ empreinte `G×M` comptée, `[ErrState]` la borne. L'ordre de réduction est épinglé sur la **valeur de clé** + le **rang de ligne** ⇒ le build parallèle est bit-identique au séquentiel.

### (d) Joindre sans regarder le futur — `asofJoin` (KILLER #2)
La jointure as-of colle, pour chaque ligne gauche `tᵢ`, la **dernière** ligne droite de timestamp **≤ `tᵢ`** (jamais une ligne future) ; les noms de clé/colonnes sont des `[Proj]` :
```
def trades_with_quote() = trades.asofJoin(quotes,
  key:   time,                                                     // [Proj] contre CHAQUE schéma, gate (B,Q)
  take:  [bid, ask],                                               // colonnes droites collées
  carry: KeepLast)                                                 // forward-fill « valeur prévalente » (aj de kdb+)
```
Le no-look-ahead `I2` est **hérité** (le pointeur floor-contenant n'admet aucune ligne future). Variantes : `join(…, kind: Left, maxFanout: F:lit)` (equi-join borné, `VLOOKUP` exact), `windowJoin(…, lo:lit, hi:lit, …)` (fenêtre **causale** `lo≤hi≤0`, `hi>0` = `[ErrCausal]`), `floorJoin` (lookup par paliers sur une clé `[CmpOrd]`).

### (e) Une stat glissante — bêta sur fenêtre (KILLER #4)
`stat.*` se généralise fenêtre→vecteur ; le bêta glissant tombe de `covar÷variance` sur des **rendements** (`osc`), pas des prix bruts :
```
def rolling_beta(n) = rollOls(returns(close), returns(spy), n)     // n:lit fenêtre ; → ratio
// covar(osc,osc)=osc×osc→num ; variance(osc)=num ; num÷num→ratio  (un beta, pas un prix×prix élargi)
```
Sur des **prix bruts**, le `×` interne de `covar` élargirait le tag (`price[A]×price[B] = P²[⊤base,⊤quote]`) — valide mais sans discrimination d'actif ; les `returns` `osc` le résolvent en `ratio`. Réducteur **fenêtré** (`fold` frais O(n), byte-id), jamais un ring incrémental (qui dériverait en f64).

### (f) Du domaine — risque, options
Les libs `§6` sont **totales et bornées** (taille const, itération `loop(max:lit)`, jamais jusqu'à-convergence) ; chacune rend le **kind** correct (table §6) :
```
def risk(rets, eq) = { sharpe: sharpe(rets),                                   // mean÷stdev = osc÷osc → ratio
                       beta:   rollOls(rets, returns(series("SPY").close), 60), // covar÷variance → ratio
                       dd:     drawdown(eq) }                                   // → osc
def iv() = impliedVol(mktPrice: p, spot: s, strike: k, t: tau, rate: r, kind: Call, maxIter: 64)  // root-finder :lit → converged:signal
// VaR / CVaR / Sortino = un quantile / une moyenne-de-queue / un downside-stdev de `rets`, TOUS
//   par la VOIE TABLE live-gatée (§3c) — JAMAIS vec.where(…).avg()/.stdev() sur un vec nu (le na propagerait) ; → osc/ratio
// une PRIME d'option EST un `price` (formule fermée sur math.* + le normCdf épinglé I7 ⇒ bit-id cross-machine) ;
//   ses greeks delta/gamma/vega/theta = dérivées analytiques (kinds ratio / P⁻¹ / price / price·T⁻¹, table §6)
```
Tout `decimal` non-fermé (`sqrt`, `÷`, `log`) bascule `toFloat→f64` à son site.

### (g) Le tableur — `SUM`/`VLOOKUP`/`SUMIF` (KILLER #3)
Une feuille est une `Table` réactive bornée du plan APP ; ses fonctions sont des recettes Flux **live-gatées blank-skipping** (les blancs ignorés comme Excel), concluant par `.col[0]` (le scalaire de cellule) :
```
SUM(col)         ≡  t.dropNa(col).groupBy((r)->0, maxGroups:1).agg((g)->{ s: g.col.sum() }).s[0]
AVERAGE(col)     ≡  …agg((g)->{ a: g.col.mean() }).a[0]                  // mean divise par le compte des présents
SUMIF(crit, col) ≡  t.where(crit).dropNa(col).groupBy((r)->0, maxGroups:1).agg((g)->{ s: g.col.sum() }).s[0]
VLOOKUP(k, tbl)  ≡  join(…, kind: Left, maxFanout: 1)                    // exact ; approx (paliers) → floorJoin
```
Recalcul = le DAG topologique (glitch-free par l'ordre des dépendances), annulation = la time-travel du journal `[msg]`, `decimal` exact. **Jamais** une string `A1` dans une formule (l'adressage primaire est structuré `g.px[i]`).

## 4. Configurer

### Les bornes — tout cap/fenêtre/itération porte `:lit`
La totalité n'est pas une option : chaque argument de **taille / fenêtre / offset / itération** est un **littéral const-foldé** ≤ son plafond, sinon `[ErrTotal]` au compile :
```
window(c, n:lit)            rolling(c, n:lit, agg)        groupedRolling(c, keyFn, n:lit, agg)
groupBy(…, maxGroups:G:lit) pivot(…, maxRows:R:lit, columns:[k1..kC])   // C ≤ maxCols
windowJoin(…, lo:lit, hi:lit, maxInWindow:M:lit)         join(…, maxFanout:F:lit)
median(…, maxPerGroup:M:lit)   mc.paths(seed, npaths:lit, steps:lit)    rng.sample(seed, n:lit)
loop(max:lit, …)            opt.newton(…, maxIter:lit)    fft(v) → N=2^k ≤ N_max
```
| Constante | Borne |
|---|---|
| `N_max` | longueur d'une série/colonne/fenêtre |
| `Mat_max` | côté d'une `Mat` (par axe — `covMat`/`outer`/`inv` gatés) |
| `maxCols` | colonnes d'un `pivot` |
| les `:lit` ci-dessus | caps de groupes/fan-out/fenêtre/itérations, comptés au Model (`[ErrState]` la borne) |

### Le système dimensionnel — kinds + tag d'actif
Chaque valeur porte un **kind** (sa physique) et un **tag d'actif `[B,Q]`**. Le moteur les propage **par opération** et REFUSE la mauvaise physique :
```
price - price → level        level + price → price        price ÷ price → ratio        returns → osc
osc ÷ osc → ratio (sans-dim) osc × osc → num (sans-dim)   level ÷ barspan → slope (P·I⁻¹)
price[BTC,USD] + price[ETH,USD] → [ErrDim]   (± cross-actif INTERDIT)
price[BTC,USD] × price[ETH,USD] → P²[⊤base,USD]   (× ÉLARGIT par-composante, jamais [ErrDim])
price[BTC,USD] ÷ price[BTC,EUR] → fx[USD/EUR]   (un TAUX, pas un prix)
```
- **`osc(lo,hi)`** = oscillateur borné (RSI, stoch), **`ratio`** = quotient centré 1, **`num`** = sans-dim pur. Les bornes sont une *claim* de présentation (seul `clamp` rend une borne réelle).
- **FX** : `money[Q] ≡ decimal pv[Q]` ; convertir = `price[B,Q1] × fx[Q2/Q1] → price[B,Q2]` (arête de rôle gelée). Le modèle complet = [`DESIGN-flux-asset-currency.md`](DESIGN-flux-asset-currency.md).
- **`decimal`** (prix/monnaie exacts) : `+ − × ÷` ferment (scale = somme/max des scales) ; une division (`mean`) ou un `sqrt`/`stdev` exige un **scale-cible + mode d'arrondi déclarés**, sinon `toFloat→f64`.

### La byte-identité — ce qui la garantit (tu n'écris rien)
Le moteur l'assure ; il te suffit de **ne pas la casser** : `f64` scalaire, **0 SIMD**, **0 réassociation FP** (une somme `@fast` relâchée est opt-in, goldens à tolérance). L'ordre de réduction est épinglé sur la **valeur de clé** (groupes) + le **rang de ligne** (intra-groupe) ; le tri/médiane par la routine d'ordre-sur-`na` épinglée ; le hasard par le PRNG entier épinglé (`base = H(seed, k)`, `k` = index lexical du site d'appel) ⇒ rejouable. L'interpréteur (édition) ≡ le WASM (run), bit-à-bit, vérifié à chaque compilation.

## 5. Exemple complet — un indicateur composite cross-actif

Un indicateur d'ANALYSE qui mêle un kernel, une dataframe gatée-live et une stat glissante cross-actif — tout pur, borné, dimensionnel :

```
def regime(sym, n) =
  let rets   = returns(series(sym).close)                          // osc, tag relâché (cross-actif lang §8.5)
  let beta   = rollOls(rets, returns(series("SPY").close), n)      // → ratio (covar÷variance)
  let vol    = stdev(rets, n) * sqrt(252)                          // osc → vol annualisée (f64)
  let regime = series(sym).toTable(n)
                 .derive(up: close > ema(close, 200))
                 .groupBy((r)->r.up, maxGroups: 2)
                 .agg((g)->{ avgVol: g.volume.mean(), bars: g.count() })
  { beta: beta, vol: vol, regime: regime }                         // un record de signaux/Table

plot betaLine = regime("BTC", 60).beta                             // tracé : ratio, axe auto-échelle
```

Ce qui se passe, et **qui tient quoi** :
- **Toi** : tu décris l'expression. `(r)->r.up` est un lambda parenForm ASCII ; `series("SPY")` relâche le tag d'actif (l'idiome cross-actif gelé) ; `sqrt(252)` est `f64` (hors clôture `decimal`).
- **Le moteur** : inline → DAG, **fusionne** les sous-expressions identiques (CSE — un `ema(close,200)` partagé n'est calculé qu'une fois), choisit le kernel natif (byte-id `I6`), borne le coût (`maxNodes × N_max × W`), évalue par barre (live) **et** valide l'équivalence interp≡WASM.
- **Le système de types** : refuse `price[BTC]+price[ETH]` ; garde `beta` en `ratio`, `vol` en `osc`, le `groupBy` en `Table<{up, avgVol, bars}, 2>` ; propage `[B,Q]` partout.
- **Causalité** : `> ema(close,200)`, `rollOls` fenêtré, `returns` — aucun ne lit le futur ⇒ live ≡ replay, no-repaint.

## 6. Aide-mémoire

```
KERNELS   sma ema wma rsi macd bb keltner atr stoch adx vwap obv …(84)   ·   close.ema(20) (UFCS)   ·   @ tf("1h") (resample causal)
TABLE     series(id).toTable(n:lit)  ·  select/without/rename/derive  ·  where(maskCol)  ·  dropNa  ·  distinct(keyCols)
          sortBy/rankBy/top(k:lit, keyFn)  ·  slice(at:lit,len:lit)   ·  derive AJOUTE, `with` REDÉFINIT
GROUPE    groupBy((r)->key, maxGroups:G:lit).agg((g)->{ x: g.col.RED() })   RED: sum mean stdev variance median(maxPerGroup) first last lowest highest count covar correl
JOINS     asofJoin(key,take,carry) [no-look-ahead I2] · join(key,kind,maxFanout:F:lit) · windowJoin(lo:lit,hi:lit≤0) · floorJoin
SET/PIVOT concat union intersect(b) except(b) [ligne entière]  ·  pivot(key,value,columns,maxRows:R:lit)  ·  unpivot
FENÊTRES  rolling(c,n:lit,agg) [min/max O(1) deque ; sum/mean/stdev fold-frais]  ·  expanding  ·  groupedRolling
NUM       Mat: matMul(·)/matVec/dotProd/outer/inv/solve/lu/qr/chol/eigSym(maxIter:lit)   stat.*: mean/stdev/covar/correl/rank/quantile
          fft → record{re,im}  ·  rng.uniform/normal/sample(seed)  ·  mc.paths(seed,npaths:lit,steps:lit)  ·  opt.bisect/newton(maxIter:lit)
DOMAINE   sharpe beta=rollOls drawdown yoy cagr impliedVol ytm duration laspeyres fisher  ·  VaR/CVaR/Sortino = quantile/queue de rets (voie TABLE §3c)  ·  prime=price + greeks delta/gamma/vega/theta (closed-form normCdf)
TABLEUR   SUM/AVERAGE/SUMIF/COUNTIF ≡ where().dropNa().groupBy((r)->0,maxGroups:1).agg().col[0]   ·   VLOOKUP ≡ join(maxFanout:1)
KINDS     price level volume pv osc(lo,hi) ratio num slope time duration barindex barspan   ·   tag [B,Q]
DIM       ±cross-actif→[ErrDim] · ×cross-actif→⊤ · price÷price→ratio · returns→osc · money[Q]=decimal pv[Q] · ×fx convertit
BORNES    tout cap/fenêtre/offset/itération :lit ≤ N_max/Mat_max/maxCols   ·   [ErrTotal] au compile, jamais de timeout
```

## 7. Pièges courants

- **Le calcul est ANALYSE, pas APP.** Une expression **lit** des séries (causal, no-repaint) ; elle ne fait **aucun** I/O, ne lit ni `now()`/`screen`/`hover` (ce serait `[ErrFirewall]`), n'écrit aucun état. Le réseau/feed vit dans l'APP et **franchit** le pare-feu par `bars + toSource` (réseau §5), jamais l'inverse.
- **Pas de `filter`, pas de LHS indexée, pas de boucle libre.** La sélection est un **masque** length-préservant (`where`/`dropNa`/`distinct`, `live==0` + recompte `count`) ; un slot se met à jour par `vec.setAt` dans un `with` ; l'itération est `fold`/`scan`/`loop(max:lit)` bornés — `for`/`while` n'existent pas.
- **Réduire un masque par la voie TABLE, jamais `vec.where(…).avg()` nu.** `vec.where` écrit un `na` que `sum`/`avg`/`stdev` **propagent** (A8 : seuls `max/min/nz` (ponctuels) l'absorbent ; `highest/lowest` sont des réducteurs-fenêtre qui PROPAGENT `na`, oracle natif I6) ⇒ ça rendrait `na`, pas la moyenne. Route `where().dropNa().groupBy((r)->0,maxGroups:1).agg(…)` (le réducteur gaté-`live`).
- **Tout argument de taille/fenêtre/itération est `:lit`.** `window(close, n)` exige `n` const-foldé ; un `n` runtime = `[ErrTotal]`. Idem `maxGroups`/`maxFanout`/`maxInWindow`/`maxPerGroup`/`maxRows`/`npaths`/`steps`/`maxIter`/`loop(max)`.
- **Un nom de colonne en argument est une projection, pas une variable.** `dropNa(col)`/`groupBy((r)->r.day)`/`asofJoin(key: time)` résolvent `col`/`day`/`time` comme un champ `[Proj]` du schéma (absent → `[ErrField]`), **jamais** vers le `close` ambiant. Les lambdas de surface sont en **parenForm ASCII** `(r)->…`, jamais `r->…` ni l'arrow Unicode `→`.
- **Le tag d'actif/devise est load-bearing.** `price[BTC]+price[ETH]` et `vwap+spread` cross-devise sont `[ErrDim]` au compile (KILLER #1) ; le `×` cross-actif **élargit** vers `⊤` (jamais une erreur) ; convertir passe par `× fx[Q1/Q2]`. Un bêta se calcule sur des **`returns`** (`osc→ratio`), pas des prix bruts.
- **`decimal` n'est pas `f64`.** `+ − × ÷` ferment (scale déclaré) ; un `sqrt`/`stdev`/`log` sur `decimal` bascule `toFloat→f64` à son site (assumé) ; une division interne (`mean`/`median`) exige scale-cible + mode d'arrondi. Le débordement `int64`/`decimal` rend `na` déterministe, jamais un wrap.
- **`Mat` est structurel, borné par `Mat_max`.** `outer`/`covMat`/`corrMat` portent leur gate d'axe **explicitement** (ils n'héritent d'aucun `Mat` d'entrée) ; un `Mat[1000,1000]` hors-borne = `[ErrTotal]`. Les itératifs (`eigSym` ; `powerIter` ULTÉRIEUR — non lié v1, DESIGN §5.2) rendent leur meilleur itéré au plafond + un `converged: signal`, jamais une boucle qui tourne.
