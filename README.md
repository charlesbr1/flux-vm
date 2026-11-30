# Flux VM

Flux is a deterministic dataflow language for streaming computation and interactive interfaces. A Flux program describes a typed graph of streams. The VM owns evaluation, scheduling and memory. The design separates four planes: analysis, canvas, transition and application.

**Project in development.** Start with the [presentation and language reference](https://flux.xmit.dev/) or browse the [handbook in this repository](docs/flux/README.md).

```flux
plot rsi(close, input(14))
```

## Run it locally

Use Node.js 24 or later.

```sh
npm ci
npm run typecheck
npm test
npm run flux:pack -- build src/flux/lang/corpus/01-hello.flux --out hello.fluxpack --license UNLICENSED
```

The last command compiles `plot close` into a FluxPack. The [language corpus](src/flux/lang/corpus/) contains more examples. If you change the grammar, regenerate its parser with `npm run build:flux-parser`.

## What is here

| Area | Implementation |
| --- | --- |
| Language and VM | [Grammar, AST, dimensional inference, DAG lowering, TypeScript evaluator, WebAssembly compiler and runtime](src/flux/lang/) |
| Packaging | [FluxPack writer, loader and verification](src/flux/pack/) |
| Display and editor | [Canvas plans, scene runtime, host adapters](src/flux/display/) and [editor language service and CodeMirror integration](src/flux/editor/) |
| FDK | [Host-side network primitives](src/flux/net/) plus compute, collections, units, color and asset handling in the language tree |
| Design | [Language design](docs/DESIGN-flux-lang.md), [FDK reference](docs/flux/fdk/index.md) and the design and handoff notes in [docs](docs/) |

For browser chart embedding, see the separate [JavaScript Chart API](https://github.com/charlesbr1/chart-api).

## Where development stopped

The recovered source includes bounded collections, table and matrix compute, units, color, first-class functions, and tested canvas, animation and video foundations. The network tree includes bounded framing, codecs, schemas, pagination, session and capability primitives. Its final governance review, driver and composition work remain open. See the [functions handoff](docs/HANDOFF-flux-first-class-fns.md) and the [NET handoff](docs/HANDOFF-flux-net-impl.md).

The next dependency is the [headless APP runtime](docs/DESIGN-flux-app-plane.md), including typed messages, the journal, the slot map and host capabilities. Language-level network commands and subscriptions depend on that runtime. Text and i18n, host services, server integration and the remaining display API are at various design or partial implementation stages. The FDK reference describes the intended API as well as current capabilities.

## Source provenance

`main` starts with a standalone snapshot assembled from `wyckoff-game-draft` (`9bae4f4b2`), the first-class-functions branch `syntax-lane` (`0207ba3c2`) and the host network branch `flux-net-impl` (`89a92b4cf`). The source SHAs identify the original local commits.

The bundled deterministic-math WebAssembly carries [upstream notices](third-party/).
