# Flux manual

[Manuel technique en français](../fr/README.md)

Flux is a deterministic dataflow language for streaming computation and interactive interfaces.

Read the [project presentation](presentation.md), follow the guide below, or see the [current implementation status](../IMPLEMENTATION.md). The [live site](https://flux.xmit.dev/) runs the interactive examples.

## Guide

- [The vision](guide/00-vision.md)
- [What is Flux?](guide/01-what-is-flux.md)
- [Why Flux is built this way](guide/02-why-built-this-way.md)
- [Your first session](guide/03-your-first-session.md)
- [Streams, delay and running state](guide/04-streams-delay-state.md)
- [Kinds — types that carry meaning](guide/05-kinds.md)
- [More than one clock](guide/06-more-than-one-clock.md)
- [Signals, marks and alerts](guide/07-signals-marks-alerts.md)
- [The four planes](guide/08-the-four-planes.md)
- [A scene that moves](guide/09-a-scene-that-moves.md)
- [Building an application](guide/10-building-an-application.md)
- [Determinism, replay and trust](guide/11-determinism-replay-trust.md)
- [Working in the editor](guide/12-working-in-the-editor.md)
- [Cookbook — recipes that run](guide/13-cookbook.md)
- [What Flux deliberately doesn't do](guide/14-what-flux-doesnt-do.md)
- [Where to go next](guide/15-where-to-go-next.md)

## The Language

- [Overview — a dataflow language](reference/language/overview.md)
- [The map](reference/language/the-map.md)
- [The seven design pillars](reference/language/seven-design-pillars.md)
- [The four planes & the firewall](reference/language/four-planes-firewall.md)
- [Non-goals (v1)](reference/language/non-goals.md)
- [Conventions & notation](reference/language/conventions.md)
- [Implementation status](reference/language/implementation-status.md)

## Language Spec

- [Lexical structure](reference/spec/lexical-structure.md)
- [Grammar](reference/spec/grammar.md)
- [Kinds — the dimensional type system](reference/spec/kinds.md)
- [Operators](reference/spec/operators.md)
- [Inference & the error policy](reference/spec/inference.md)
- [Time & state (Analysis)](reference/spec/time-and-state.md)
- [The Canvas plane](reference/spec/canvas.md)
- [The Transition plane](reference/spec/transitions.md)
- [The App plane](reference/spec/app-plane.md)

## The FVM

- [Overview — two engines, one contract](reference/fvm/overview.md)
- [Compiler & runtime](reference/fvm/compiler-and-runtime.md)
- [The optimizer](reference/fvm/optimizer.md)
- [Memory model](reference/fvm/memory-model.md)
- [Concurrency & the 1≡N proof](reference/fvm/concurrency.md)
- [Host integration](reference/fvm/host-integration.md)
- [Packages & distribution](reference/fvm/packages.md)
- [Verification & reproducible builds](reference/fvm/verification.md)

## The FDK

- [Overview & the prelude](reference/fdk/overview.md)
- [compute](reference/fdk/compute.md)
- [collections](reference/fdk/collections.md)
- [units](reference/fdk/units.md)
- [asset & currency](reference/fdk/asset-currency.md)
- [text](reference/fdk/text.md)
- [i18n](reference/fdk/i18n.md)
- [color](reference/fdk/color.md)
- [display](reference/fdk/display.md)
- [net](reference/fdk/net.md)
- [host-services](reference/fdk/host-services.md)
- [server](reference/fdk/server.md)

## Support

- [Guarantees](support/guarantees.md)
- [FAQ](support/faq.md)
- [Glossary](support/glossary.md)
