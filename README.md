# Flux VM

**Flux is a programming language created for this project and designed for the Flux Virtual Machine (FVM).** The compiler, interpreter and host components are written in TypeScript. The FVM runs Flux programs for deterministic dataflow and interactive applications, with WebAssembly as a compiled backend. The project also includes the Flux Development Kit (FDK), a canvas and scene runtime, and Liquid Layout Engine. Part of the standard library is written in Flux itself.

This is a development snapshot. The analysis runtime, core FDK functions and layout host are usable now. The bridge that runs a Flux `app { ... }` on the layout host is still in development.

[Présentation en français](README.fr.md) · [Project site](https://flux.xmit.dev/) · [Read the manual on GitHub](docs/manual/README.md) · [Architecture diagrams](docs/DIAGRAMS.md) · [Implementation status](docs/IMPLEMENTATION.md)

[![One typed graph feeds the interpreter and WebAssembly, and a verification gate compares their bytes](docs/flux/assets/one-graph-two-engines-one-gate.svg)](docs/DIAGRAMS.md)

## Run Flux

Use Node.js 24 or later.

```sh
npm ci
npm run flux:pack -- build src/flux/lang/corpus/01-hello.flux --out hello.fluxpack --license UNLICENSED
```

The command compiles `plot close` and produces a verified-build FluxPack. The [language corpus](src/flux/lang/corpus/) contains more examples. This Flux program uses `agg.sum`, a standard-library function whose body is written in Flux.

```flux
plot vec.fold(window(close, 2), 0, agg.sum)
```

With closing values `2, 8`, the result is `2, 10`. The [interpreter and WebAssembly test](src/flux/lang/fns.test.mjs) checks both engines on this example.

## Components

| Component | What it does | Where to start |
| --- | --- | --- |
| **Flux language and compiler** | Parses source, infers dimensional kinds, lowers the program to a DAG and checks its memory and execution budgets. | [Source](src/flux/lang/) · [Language spec](docs/manual/reference/spec/grammar.md) |
| **Flux Virtual Machine** | Executes the same typed graph through a batch or live TypeScript interpreter and through a WebAssembly backend. Includes worker scheduling, snapshot and restore, and interpreter/WASM comparisons. | [FVM overview](docs/manual/reference/fvm/overview.md) · [Compiler and runtime](docs/manual/reference/fvm/compiler-and-runtime.md) |
| **Flux Development Kit** | Provides numeric, time-series, collection, unit, color and related operations. The `order`, `pred`, `fn` and `agg` families include Flux-authored definitions. Host-side NET primitives provide bounded codecs, framing and sessions. | [FDK reference](docs/manual/reference/fdk/overview.md) · [Flux-authored definitions](src/flux/lang/stdlib-fns.ts) · [NET source](src/flux/net/) |
| **Canvas and editor** | Materializes scenes, routes scene interactions and animation, and provides Flux analysis, completion, formatting and previews for CodeMirror. | [Canvas and scene source](src/flux/display/) · [Editor source](src/flux/editor/) |
| **Liquid Layout Engine** | Provides the host layout model, slots and ports, DOM reconciliation, split solving, gestures and workspace persistence. It includes the native headless TEA descriptor and typed message fold. | [Layout API and source](src/layout/README.md) · [Layout design](docs/DESIGN-liquid-layout-engine.md) |
| **FluxPack** | Builds, loads and verifies a distributable artifact containing compiled code and checked metadata. | [Package format](docs/manual/reference/fvm/packages.md) · [Source](src/flux/pack/) |

The [implementation map](docs/IMPLEMENTATION.md) gives the exact status of each plane and API. It covers the Flux compute functions `layout.partition` and `layout.treemap`, and the TypeScript API of Liquid Layout Engine.

## Documentation

[![The Analysis, Canvas, Transition and App planes](docs/flux/assets/four-planes.svg)](docs/manual/guide/08-the-four-planes.md)

- [Manual](docs/manual/README.md) — all 56 pages of the guide, language specification, FVM and FDK references, and support.
- [FDK libraries](docs/manual/reference/fdk/overview.md) — the prelude, namespaces, collection APIs and host capabilities.
- [Architecture diagrams](docs/DIAGRAMS.md) — illustrated routes into the compiler, memory and workers, FluxPack, the planes and the layout host.
- [Liquid Layout Engine](src/layout/README.md) — an architecture diagram, the host API, and a runnable two-panel layout example.
- [Development documentation](docs/README.md) — component map, design documents and handoffs.
- [JavaScript Chart API](https://github.com/charlesbr1/chart-api) — the separate browser charting library.

## Checks

```sh
npm run typecheck
npm run test:flux
npm run test:layout
npm run check:docs
```

To exercise the real browser workers, run `npx playwright install chromium` once and then `npm run test:browser`.

If you change the grammar, regenerate the parser with `npm run build:flux-parser`. The chart vocabulary generator reads the pinned [chart capability declaration](src/chart/chart-api.d.ts). Run `npm run build:chart-doors` to regenerate it. Set `CHART_API_SOURCE` to a local [Chart API](https://github.com/charlesbr1/chart-api) checkout to enable the emitter cross-check. The bundled deterministic math carries [upstream notices](third-party/).

## Source provenance

The Flux snapshot comes from `wyckoff-game-draft` at `9bae4f4b2`, the first-class-functions branch `syntax-lane` at `0207ba3c2` and the host network branch `flux-net-impl` at `89a92b4cf`. These merges are recorded locally at `cf910e808`. The public `main` carries the standalone source and development documentation.
