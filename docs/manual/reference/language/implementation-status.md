# Implementation status

The manual describes the intended Flux v1 design. See the [implementation map](../../../IMPLEMENTATION.md)
for the source and tests available on GitHub today.

**New here? Start with [What is Flux?](../../guide/01-what-is-flux.md).**

## What "as specified" means

The language specification defines the grammar, dimensional kinds, four planes, FDK surface
and capability model. The reference also records design decisions for parts that are still
being implemented. The implementation map links the existing entry points and the work left to do.

## Status at a glance

| Component | Status |
| --- | --- |
| Analysis and VM | The parser, inference, typed DAG, TypeScript interpreter, WebAssembly runtime, optimizer, worker paths and differential tests are in the repository. [FVM reference](../fvm/overview.md) |
| FluxPack and editor | The writer, loader, verification and rebuild checks are available. The CodeMirror language service supports analysis, completion, formatting and preview. [Package format](../fvm/packages.md) · [Editor guide](../../guide/12-working-in-the-editor.md) |
| Canvas and transitions | Scene plans, draw lists, browser overlay hosting, input routing, animation and video foundations are implemented. [Canvas specification](../spec/canvas.md) · [Transition specification](../spec/transitions.md) |
| Liquid Layout Engine | The native host provides a workspace model, slots, a split solver, DOM reconciliation, renderer ports and multi-window primitives. [Host API](../../../../src/layout/README.md) |
| APP | The language parses and type-checks the app surface. The native TypeScript host has an application descriptor and headless message fold. Executing a compiled Flux `app` still needs the bridge, journal, capability dispatch and subscription drivers. [APP specification](../spec/app-plane.md) |
| FDK | Core compute and bounded collections, units, color and asset slices are available. The standard library includes 24 functions written in Flux. NET has a TypeScript host implementation with additional APP integration pending. [FDK reference](../fdk/overview.md) |

## Where the design holds something back

- **Distribution.** FluxPack writing, loading and verification exist. The registry, general module
  resolution and version workflow remain design areas. [Packages and distribution](../fvm/packages.md)
- **Application integration.** The host and its headless execution contracts are available.
  The APP bridge and typed effect delivery are the next runtime work.
  [Implementation map](../../../IMPLEMENTATION.md)
- **FDK coverage.** The design specifies further text, i18n, host services, server and display APIs.
  The language implementation is evolving by namespace and feature.
  [FDK reference](../fdk/overview.md)

## See also

- [Conventions and notation](conventions.md)
- [Verification and reproducible builds](../fvm/verification.md)
- [Guarantees](../../support/guarantees.md)
- [The map](the-map.md)
