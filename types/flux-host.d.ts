import type { FluxChartBridge } from '../src/flux/display/flux-chart-wiring.ts';
import type { ChartInternal } from '../src/chart/chart-internal.d.ts';

declare global {
  interface Window {
    ChartPage?: FluxChartBridge;
    ChartPageInternal?: ChartInternal;
  }
}
