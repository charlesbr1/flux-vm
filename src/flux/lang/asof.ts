// src/flux/lang/asof.ts — T2 multi-actifs : l'alignement AS-OF causal (§8.5(b)).
//
// Les MOTEURS consomment des colonnes d'actifs PRÉ-ALIGNÉES (longueur chart — §8.5(d),
// « l'hôte fetch + aligne ») : cette fonction est le CONTRAT d'alignement de référence,
// partagé par l'hôte (câblage données réelles) et les tests. Règle (§8.5(b)) : une barre
// est un AGRÉGAT étiqueté par son open mais CONNU à sa close ⇒ le gate est la CLÔTURE —
// la valeur d'une barre chart = celle de la barre étrangère la plus récente ENTIÈREMENT
// CLÔTURÉE à la clôture de la barre courante (fOpen+fStep ≤ cOpen+cStep), miroir exact du
// natif close-gated sampleLowerColumn (chart/indicators-mtf) :
//   • grilles identiques (pas égaux, epoch entier) : fClose ≤ cClose ⟺ fOpen ≤ cOpen —
//     sélection IDENTITÉ, zéro skew (le cas dominant : spread BTC/ETH même TF) ;
//   • étranger plus GROSSIER (4h sur 1h) : jamais la barre étrangère EN FORMATION — un
//     gate à l'open lirait sa close pas encore connue (look-ahead) ;
//   • étranger plus FIN (5m sur 1h) : la dernière barre close DANS la barre chart
//     (fraîcheur maximale, pas la première du créneau) ;
//   • non-diviseur (45m/30m, 1w/3d) : une barre étrangère qui CHEVAUCHE la clôture chart
//     n'est jamais lue (non-divisor-safe).
// Gap étranger → dernière barre close connue (le pointeur tient) ; `na` avant la première
// clôture étrangère (warm-up).
//
// Totalité : un temps chart `na` → `na` (pas de frontière décidable) ; un temps étranger
// `na` n'est jamais sélectionné ; séries vides → tout `na` ; une valeur étrangère `na`
// est portée telle quelle (as-of ≠ nz). Les temps étrangers sont supposés triés et les
// pas (secondes) strictement positifs (contrat producteur — le natif a `st` partout) ;
// le pointeur est monotone, O(n+m).

const CANON = new Float64Array(1);
new BigUint64Array(CANON.buffer)[0] = 0x7ff8000000000000n;
const CANON_NAN = CANON[0];

/** aligne UNE colonne étrangère sur l'axe des temps du chart (as-of causal close-gaté,
 * §8.5(b)) — `foreignStepSec`/`chartStepSec` = les pas de barre (obligatoires : ils
 * définissent les clôtures `open + step` que le gate compare). */
export function asofAlign(
  foreignTime: Float64Array,
  foreignCol: Float64Array,
  chartTime: Float64Array,
  foreignStepSec: number,
  chartStepSec: number,
): Float64Array {
  const n = chartTime.length, m = Math.min(foreignTime.length, foreignCol.length);
  const out = new Float64Array(n);
  let j = -1; // curseur d'avance (monotone) ; jv = dernier indice VALIDE dont la clôture ≤ la clôture chart
  let jv = -1;
  for (let i = 0; i < n; i++) {
    const t = chartTime[i];
    if (t !== t) { out[i] = CANON_NAN; continue; } // temps chart na : pas d'as-of décidable
    const close = t + chartStepSec; // la clôture de la barre chart
    while (j + 1 < m) {
      const ft = foreignTime[j + 1];
      if (ft !== ft) { j++; continue; } // temps étranger na : sauté, ne porte jamais de valeur
      if (ft + foreignStepSec <= close) { j++; jv = j; } else break; // gate de CLÔTURE
    }
    const v = jv >= 0 ? foreignCol[jv] : NaN;
    out[i] = v === v ? v : CANON_NAN;
  }
  return out;
}

/** aligne les 6 colonnes d'un actif (time/open/high/low/close/volume) — la forme que
 * `BarData.assets[clé]` attend ; `time` aligné porte le TEMPS ÉTRANGER as-of (pas celui
 * du chart), utile aux diagnostics de fraîcheur. */
export function asofAlignBars(
  foreign: { time: Float64Array; open: Float64Array; high: Float64Array; low: Float64Array; close: Float64Array; volume: Float64Array },
  chartTime: Float64Array,
  foreignStepSec: number,
  chartStepSec: number,
): { time: Float64Array; open: Float64Array; high: Float64Array; low: Float64Array; close: Float64Array; volume: Float64Array } {
  return {
    time: asofAlign(foreign.time, foreign.time, chartTime, foreignStepSec, chartStepSec),
    open: asofAlign(foreign.time, foreign.open, chartTime, foreignStepSec, chartStepSec),
    high: asofAlign(foreign.time, foreign.high, chartTime, foreignStepSec, chartStepSec),
    low: asofAlign(foreign.time, foreign.low, chartTime, foreignStepSec, chartStepSec),
    close: asofAlign(foreign.time, foreign.close, chartTime, foreignStepSec, chartStepSec),
    volume: asofAlign(foreign.time, foreign.volume, chartTime, foreignStepSec, chartStepSec),
  };
}
