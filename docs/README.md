# Flux development documentation

- [Documentation en français](fr/README.md) — FVM, bibliothèques FDK et API du moteur de layout.
- [Manual](manual/README.md) — read the project's guide, language specification, FVM reference and FDK reference directly on GitHub.
- [Implementation status](IMPLEMENTATION.md) — source and API status, with entry points for resuming work.
- [Architecture diagrams](DIAGRAMS.md) — illustrated reading paths through the FVM, FDK and layout host.
- [Handbook sources](flux/README.md) — the original technical handbook and figures.
- [Project website](https://flux.xmit.dev/) — the web edition and interactive examples.

## Design and handoffs

| Area | Start here |
| --- | --- |
| Language and types | [Language design](DESIGN-flux-lang.md), [syntax refinements](DESIGN-flux-syntax-refinements.md), [first-class functions](DESIGN-flux-first-class-fns.md), [functions handoff](HANDOFF-flux-first-class-fns.md) |
| Compiler and execution | [WASM runtime](DESIGN-flux-wasm-runtime.md), [optimizer](DESIGN-flux-optimizer.md), [windowed pull](DESIGN-windowed-pull.md), [verification handoff](HANDOFF-flux-verifypack-provenance.md) |
| FDK | [Factorisation](DESIGN-flux-factorisation.md), [compute](DESIGN-flux-compute.md), [collections](DESIGN-flux-collections-asbuilt.md), [units](DESIGN-flux-units.md), [network](DESIGN-flux-net.md), [network handoff](HANDOFF-flux-net-impl.md) |
| Canvas, display and animation | [Display](DESIGN-flux-display.md), [scene events](DESIGN-flux-scene-events.md), [animation](DESIGN-flux-scene-anim.md), [video](DESIGN-flux-scene-video.md) |
| Apps and layout | [APP plane](DESIGN-flux-app-plane.md), [Layout Engine API](../src/layout/README.md), [Liquid Layout Engine design](DESIGN-liquid-layout-engine.md), [multi-window design](DESIGN-p7-xwindow.md) |

The surrounding design and handoff files record decisions, experiments and review checkpoints from development. Consult the implementation status for the source that is available today.
