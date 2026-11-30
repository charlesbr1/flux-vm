# Implementation status

The table lists the current features of the language, virtual machine, FDK and layout host. The [manual](manual/README.md) also documents the intended Flux v1 surface.

| Area | Available in the source | Remaining work |
| --- | --- | --- |
| **Analysis and FVM** | Lezer parser, AST lowering, dimensional inference, typed DAG, bounded lowering and memory planning, optimizer, batch and incremental TypeScript execution, Binaryen WebAssembly compiler and runtime. | The project is still in development. See the [language design](DESIGN-flux-lang.md) and [FVM verification](manual/reference/fvm/verification.md). |
| **Execution hosts** | Node and browser worker machinery, shared-memory scheduling, chart host adapters, and a WebAssembly runtime with warmup, incremental advance, snapshots and restore. | Host deployment and larger application services have their own designs. The [host integration reference](manual/reference/fvm/host-integration.md) describes the contracts. |
| **Canvas and transitions** | Scene plans, draw lists, WebGPU overlay hosting, input routing, animation and video foundations. | The full display toolkit and transition API specified in the [display design](DESIGN-flux-display.md) and [transition reference](manual/reference/spec/transitions.md) remain staged in part. |
| **Editor and distribution** | CodeMirror language service with worker, completion, formatter and preview. FluxPack writer, loader, verifier and reproducible-build checks. | The broader module import and package resolution model is specified in the [package reference](manual/reference/fvm/packages.md). |
| **Liquid Layout Engine** | Native TypeScript layout model and split solver, slots and ports, DOM host and reconciliation, gesture and resize control, panel state, persistence, hub transport and compositor primitives. | Hosts supply their own application composition. The [layout API map](../src/layout/README.md) lists the entry points. |
| **Flux application plane** | Parser, AST and inference for the app surface. The layout host includes a native TypeScript descriptor, deterministic `stepApp` and `foldApp`, inert commands and subscriptions, a slot registry, and a bounded generation-checked slot map. | Executing a compiled Flux `app` through that host still needs the Flux-to-layout bridge, application journal and capability dispatch, plus live subscription drivers. See the [APP design](DESIGN-flux-app-plane.md). |

## FDK APIs

- **Written in Flux.** [The standard-library source](../src/flux/lang/stdlib-fns.ts) embeds 24 Flux `def` bodies under `order`, `pred`, `fn` and `agg`. The compiler parses and lowers those definitions as Flux. Examples include `order.by`, `pred.above`, `fn.compose` and `agg.sum`. The [differential tests](../src/flux/lang/fns.test.mjs) exercise them through the interpreter and WebAssembly.
- **Callable from Flux.** The compiler includes compute and time-series operations, tables and matrices, bounded collections `Vec`, `Deque`, `Map`, `Set` and `Tree`, units, color and supported asset operations. The covered portions of each namespace are documented in the [FDK reference](manual/reference/fdk/overview.md) and the [source tests](../src/flux/lang/). Within `layout`, `partition` and `treemap` are tested through both engines. Other proposed operations, including `tidyTree`, `radial`, `distribute` and `force`, remain staged.
- **Network code runs on the TypeScript host.** [NET](../src/flux/net/) implements bounded message framing and codecs, schemas and cursors, pagination, authentication and grant handling, session primitives, and governance and telemetry work. The [NET handoff](HANDOFF-flux-net-impl.md) records N14 under review and N15–N16 still open. Driver and composition work precedes Flux-level request and subscription delivery.
- **Remaining FDK surface.** Text, structured i18n, host services, server integration and parts of display and asset handling include designs or partial implementations. See the [factorisation plan](DESIGN-flux-factorisation.md) and the individual FDK pages.

## Resume development

1. Connect the compiled APP representation to the existing [headless application fold](../src/layout/app-descriptor.ts), slot contracts and host. The [APP design](DESIGN-flux-app-plane.md) records the runtime and journal requirements.
2. Continue NET at [N14–N16](HANDOFF-flux-net-impl.md). Complete host drivers and composition, then connect typed commands and subscriptions through the APP runtime.
3. Continue the remaining FDK and display slices against the design and conformance docs. The [first-class-functions handoff](HANDOFF-flux-first-class-fns.md) records the library surface and pending review work.
