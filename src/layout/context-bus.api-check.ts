// src/layout/context-bus.api-check.ts — compile-only consumer PINNING the ambient-bus contract.
// Never bundled or run; mirrors the other api-check files. Freezes: the typed snapshot surface
// (well-known keys read their domain type `| undefined`; open keys read `unknown`), the
// exhaustive two-way sync between WellKnownContext and WELL_KNOWN_CONTEXT_KEYS (satisfies pins
// list ⊆ interface in-source; the Exclude pin here closes interface ⊆ list), and the
// literal-checked init on well-known keys.

import { createContextBus, WELL_KNOWN_CONTEXT_KEYS } from './context-bus.ts';
import type { ContextBus, ContextInit, ContextSnapshot, WellKnownContext } from './context-bus.ts';

// ── Pin: interface ⊆ list (a key added to WellKnownContext but not to the list breaks here).
type ListedKey = (typeof WELL_KNOWN_CONTEXT_KEYS)[number];
type MissingFromList = Exclude<keyof WellKnownContext, ListedKey>;
const noMissing: MissingFromList extends never ? true : never = true;
void noMissing;
const knownHead: 'asset' = WELL_KNOWN_CONTEXT_KEYS[0];
void knownHead;

// ── Pin: the typed snapshot reads.
declare const snap: ContextSnapshot;
const rm: boolean | undefined = snap.reducedMotion;
const asset: string | undefined = snap.asset;
const vis: 'visible' | 'hidden' | undefined = snap.visibility;
const cell: string | null | undefined = snap.hostChartCell;
const open: unknown = snap['app.customKey'];
void rm; void asset; void vis; void cell; void open;
// @ts-expect-error — a well-known key is `| undefined` until published (never bare)
const bare: string = snap.asset;
void bare;
// @ts-expect-error — the domain type is pinned (reducedMotion is a boolean, not a string)
const wrongDomain: string | undefined = snap.reducedMotion;
void wrongDomain;

// ── Pin: literal-checked init on well-known keys; open keys stay open.
const bus: ContextBus = createContextBus({ asset: 'btc', reducedMotion: false, 'app.custom': 42 });
// @ts-expect-error — a mistyped well-known key must not compile
createContextBus({ reducedMotion: 'yes' });
const init: ContextInit = { visibility: 'hidden' };
void init;
// @ts-expect-error — visibility is the 'visible' | 'hidden' union
const badInit: ContextInit = { visibility: 'shown' };
void badInit;

// ── Pin: the live channel stays string→unknown (the snapshot is the typed surface).
const value: unknown = bus.get('asset');
void value;
bus.set('tf', '1d');
const unsub = bus.subscribe('tf', (v: unknown) => void v);
unsub();
const snap2: ContextSnapshot = bus.snapshot();
void snap2;
