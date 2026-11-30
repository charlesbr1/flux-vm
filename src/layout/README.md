# Liquid Layout Engine

The TypeScript layout host provides native interface composition for Flux and other hosts. It owns slot registration, panel placement, split geometry, input routing and workspace state. A host supplies its DOM targets, renderer ports and platform services.

[Version française](../../docs/fr/layout.md) · [Implementation status](../../docs/IMPLEMENTATION.md) · [Original layout design](../../docs/DESIGN-liquid-layout-engine.md)

## How the engine fits together

```mermaid
flowchart TD
    Widget["Host widget or native AppDescriptor"] --> Slot["Slot registry and UiTree"]
    Slot --> DOM["DOM host and keyed reconciler"]
    Input["Pointer, keyboard and window commands"] --> Model["Workspace model and layout store"]
    Model --> Solve["Split solver and pane rectangles"]
    Solve --> DOM
    Solve --> Port["Ports supplied to mounted renderers"]
    DOM --> Draw["Chrome compositor and skin"]
    Model <--> Hub["Workspace hub and durable storage"]
```

The model owns pane placement and revisions. The solver turns a split tree into pixel rectangles,
including gutters, then ports expose geometry to mounted renderers. The host renders the mounted
content. The layout engine owns its chrome and input interaction.

## API map

| API | Modules and primary entry points |
| --- | --- |
| App descriptor and headless replay | [app-descriptor.ts](app-descriptor.ts) defines `AppDescriptor`, `stepApp`, `foldApp`, and inert command and subscription values. |
| Named slots and bounded handles | [slots.ts](slots.ts) exposes `createSlotRegistry` for typed contributions and revocation. [slotmap.ts](slotmap.ts) implements generation-checked handles. |
| View trees and hosts | [vnode.ts](vnode.ts) defines `UiTree` values. [reconciler.ts](reconciler.ts) applies keyed updates to the [DOM host](dom-host.ts) or the [headless reference host](reference-host.ts). |
| Layout state and geometry | [layout-store.ts](layout-store.ts) applies, rebases and inverts workspace commands. [layout-model.ts](layout-model.ts) exposes `createLayoutModel`. [layout-solver.ts](layout-solver.ts) exposes `solveLayout` and sash geometry. |
| DOM composition and panel interaction | [layout-dom.ts](layout-dom.ts) exposes `createLayoutDom`. [drag-controller.ts](drag-controller.ts), [resize-controller.ts](resize-controller.ts), and [spatial-session.ts](spatial-session.ts) manage interactions. [chrome.css](chrome.css) contains the layout chrome styles. |
| Renderer and context ports | [port.ts](port.ts) exposes `createPort`. [renderer-host.ts](renderer-host.ts) defines the renderer host contract, and [context-bus.ts](context-bus.ts) provides a typed context bus. |
| Workspace hub and persistence | [hub-core.ts](hub-core.ts), [hub-client.ts](hub-client.ts), and [hub-transport.ts](hub-transport.ts) provide the hub and client. [db-writer.ts](db-writer.ts) and [idb-durable-store.ts](idb-durable-store.ts) cover persistence. |
| Composition and effects | [chrome-compositor.ts](chrome-compositor.ts), [skin-renderer.ts](skin-renderer.ts), and [effect-runtime.ts](effect-runtime.ts) provide rendering and state-machine support. |

## Compute a two-panel layout

Run this example from the repository root with Node.js 24 or later. It splits an 800 × 420 px
viewport and reserves eight pixels for the separator.

```sh
node --input-type=module <<'JS'
import { solveLayout } from './src/layout/layout-solver.ts';
import { splitLeaf } from './src/layout/split-tree.ts';

const cell = (id) => ({
  kind: 'leaf',
  id,
  group: { members: [id], active: id },
});
const initial = { root: cell('main'), rootOrientation: 'row' };
const tree = splitLeaf(initial, 'main', 'east', cell('details'));
const { cells, gutters } = solveLayout({
  tree,
  containerCss: { w: 800, h: 420 },
  dpr: 1,
  gutterCss: 8,
});
for (const { id, rectCss } of cells) console.log(id, rectCss);
console.log('Separators', gutters.map(({ rectCss }) => rectCss));
JS
```

The `main` and `details` cells are 396 px wide. The first starts at x=0, the separator at x=396,
and the second cell at x=404. [Solver tests](layout-solver.test.mjs)

Start with [app-descriptor.test.mjs](app-descriptor.test.mjs) for a complete native descriptor that updates, renders and replays headlessly. Run the existing host tests with `npm run test:layout`.

In the Flux language, `layout.partition` and `layout.treemap` compute layouts over data. The interface engine above is a host component. Running a Flux `app` through it needs the bridge defined in the [APP plane design](../../docs/DESIGN-flux-app-plane.md).
