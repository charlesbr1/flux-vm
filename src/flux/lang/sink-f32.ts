// src/flux/lang/sink-f32.ts — P2 étape 3b : l'adaptateur de SINK f64→f32 (décision owner Q3).
//
// LA SEULE COUTURE de quantization du système : les colonnes f64 maîtres (surface I7,
// debug, exports — jamais perdues) deviennent ici les colonnes f32 que le chart consomme —
// le MÊME format que les kernels natifs (precompute), ce qui rend I6 byte-comparable.
// L'affectation Float32Array réalise l'arrondi IEEE f64→f32 au plus près pair (≡ Math.fround,
// épinglé par spec) ; un futur affichage f64 = retirer CETTE couture (les maîtres restent).

import type { RunResult } from './interp.ts';
import type { Kind } from './kinds.ts';

/** forme structurelle acceptée : RunResult (interp) OU WasmRunOk (wasm-run) — mêmes sinks,
 * mêmes octets par I7 ⇒ même couture f32 (étape 6). */
export interface RunLike { sinks: RunResult['sinks'] }

export interface DisplaySink {
  s: 'plot' | 'mark' | 'fill' | 'colorBars' | 'alert' | 'assert' | 'feed';
  label: string | null;
  /** le driver de présentation (§3.2.6) : pane/échelle/refLines/a11y s'infèrent du kind. */
  kinds: Array<Kind | undefined>;
  /** nom de champ par colonne (record éclaté : bb→['upper','middle','lower']) ; null = expression simple. */
  names: Array<string | null>;
  /** f32 (séries traçables) OU u32 (canal COULEUR §14b : un RGBA 0xRRGGBBAA ne round-trip PAS
   * en f32 — mantisse 24 bits < 2²⁴ ; il voyage en Uint32Array, na→0 = transparent). */
  columns: Array<Float32Array | Uint32Array>;
}

export function toDisplaySinks(run: RunLike): DisplaySink[] {
  return run.sinks.map((k) => ({
    s: k.s,
    label: k.label,
    kinds: k.kinds,
    names: k.names,
    columns: k.columns.map((col, i) => {
      if (k.kinds[i]?.k === 'color') {
        // le maître f64 porte un ENTIER u32 exact → Uint32Array.set le stocke sans perte
        // (ToUint32), et na (NaN) devient 0 = « pas d'override / transparent » (DESIGN §1).
        const u32 = new Uint32Array(col.length);
        u32.set(col);
        return u32;
      }
      const f32 = new Float32Array(col.length);
      f32.set(col); // conversion IEEE round-to-nearest-even par élément (≡ fround)
      return f32;
    }),
  }));
}
