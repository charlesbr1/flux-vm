# Flux architecture diagrams

[Schémas et aide à la lecture en français](fr/schemas.md) · [Manual](manual/README.md)

## From Flux source to running code

![Flux source becomes a typed graph, passes the causality checks and gets a static memory plan](flux/assets/compile-pipeline.svg)

[Compiler and runtime](manual/reference/fvm/compiler-and-runtime.md)

![The interpreter and the WebAssembly module must produce identical bytes on the verification corpus](flux/assets/one-graph-two-engines-one-gate.svg)

[Verification and reproducible builds](manual/reference/fvm/verification.md)

## The four planes

![Analysis, Canvas, Transition and App have separate clocks and controlled interfaces](flux/assets/four-planes.svg)

[The four planes](manual/guide/08-the-four-planes.md) · [The APP plane](manual/reference/spec/app-plane.md)

## FDK libraries and host capabilities

![The five collection kinds carry different traversal and update contracts](flux/assets/collections-five-kinds.svg)

[Collections](manual/reference/fdk/collections.md) · [FDK overview](manual/reference/fdk/overview.md)

![A host capability request flows through consent and permission checks](flux/assets/capability-request-flow.svg)

[Host services](manual/reference/fdk/host-services.md) · [Current status](IMPLEMENTATION.md)

## The layout host and its handles

![A bounded slot map keeps handles stable and tracks live entries](flux/assets/app-slotmap.svg)

[Liquid Layout Engine presentation and API](../src/layout/README.md)

## Execution on workers and distribution

![Several workers read shared input columns and own their mutable state](flux/assets/worker-substrate-ownership.svg)

[Worker concurrency and bitwise equality](manual/reference/fvm/concurrency.md)

![A FluxPack carries compiled WebAssembly, manifest, provenance and optional source](flux/assets/fluxpack-anatomy.svg)

[Packages and distribution](manual/reference/fvm/packages.md) · [All 67 original SVG figures](flux/assets/)
