import type { ChartCoords } from '../chart-render/chart-coords.ts';

/** Host surface consumed by the Flux chart and scene adapters. */
export interface ChartInternal {
  chartCoords(): ChartCoords | null;
  volumeBand?(): { maxV: number; volBottom: number; volH: number } | null;
  get3DPaneInfo?(): unknown[];
  listInstances(): ReadonlyArray<{ type: string; cfg?: unknown; visible?: boolean }>;
  liveSeries(): unknown;
  invalidate(): void;
  instanceSeriesWindow?(keys: string[], a: number, b: number):
    { n: number; a: number; cols: Record<string, Float32Array>; ok: boolean } | null;
}
