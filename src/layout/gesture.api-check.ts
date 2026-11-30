// src/layout/gesture.api-check.ts — compile-only consumer PINNING the W1 gesture contract.
// Never bundled or run. Freezes: the intent union (exhaustive switch — adding a member breaks
// here first), the closed target union, the sample shape, and the controller surface.

import {
  GESTURE_SLOP_PX, LONG_PRESS_MS, THROW_PRESET, NO_MODIFIERS,
  createGestureController, gestureMachineDef,
} from './gesture.ts';
import type {
  DragKind, GestureController, GestureIntent, GestureModifiers, GesturePointerType,
  GestureTarget, PointerSample, ResizeHandleId,
} from './gesture.ts';
import type { TimerHost } from './effect-runtime.ts';

declare const timers: TimerHost;

// ── Pin: constants are readable and typed.
const slopMouse: number = GESTURE_SLOP_PX.mouse;
const lp: number = LONG_PRESS_MS;
const lambda: number = THROW_PRESET.lambdaPerS;
void slopMouse; void lp; void lambda;

// ── Pin: the controller surface.
const c: GestureController = createGestureController({
  onIntent: (intent: GestureIntent) => void intent,
  timers,
});
const mods: GestureModifiers = NO_MODIFIERS;
const sample: PointerSample = { x: 0, y: 0, tMs: 0, pointerId: 1, pointerType: 'mouse', modifiers: mods };
const target: GestureTarget = { kind: 'handle', paneId: 'pane:x', handle: 'se' };
c.down(target, sample);
c.move(sample);
c.up(sample);
c.cancel('blur');
const consumed: boolean = c.key('Escape');
c.setThrowBounds({ diagPx: 1200 });
const st: 'idle' | 'pressed' | 'dragging' = c.state();
c.dispose();
void consumed; void st;

// ── Pin: the machine def compiles against the T2 generic (regression: table stays total).
const def = gestureMachineDef();
const machineId: string = def.id;
void machineId;

// ── Pin: intent union is EXHAUSTIVE — a new member must be handled here or this stops compiling.
function routeIntent(i: GestureIntent): string {
  switch (i.kind) {
    case 'tap': return i.target.kind;
    case 'long-press': return `${i.x},${i.y}`;
    case 'press': return `${i.target.kind}@${i.x},${i.y},${i.tMs}`;
    case 'drag-start': { const k: DragKind = i.session; const pt: GesturePointerType = i.pointerType; return `${k}:${pt}`; }
    case 'drag-move': return `${i.dx},${i.dy}`;
    case 'drop': return `${i.landX},${i.landY},${i.vx}`;
    case 'cancel': return i.reason;
    default: { const never: never = i; return never; }
  }
}
void routeIntent;

// ── Pin: handle ids are the 8 §9 directions.
const handles: readonly ResizeHandleId[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'se', 'sw'];
void handles;

// ── Negative pins (must STAY errors — tsc fails on an unused @ts-expect-error).
// @ts-expect-error — the target union is CLOSED: an unknown kind is rejected
const badTarget: GestureTarget = { kind: 'toolbar' };
void badTarget;
// @ts-expect-error — a sample without modifiers is rejected (the adapter must normalize)
const badSample: PointerSample = { x: 0, y: 0, tMs: 0, pointerId: 1, pointerType: 'mouse' };
void badSample;
// @ts-expect-error — host cancels are only pointer-cancel | blur (escape/disposed are internal)
c.cancel('escape');
// @ts-expect-error — pointerType is the closed 3-member union
const badType: GesturePointerType = 'stylus';
void badType;
