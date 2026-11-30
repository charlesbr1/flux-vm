// src/layout/app-descriptor.api-check.ts — compile-only consumer that PINS the AppDescriptor
// contract (F5). Never bundled or run. The load-bearing negatives: `update`'s result is the
// NAMED record (a positional tuple must not compile — §1 pt 2), and the Cmd/Sub catalogues
// are CLOSED (exhaustive switches with never sinks; an invented kind must not compile).

import { foldApp, stepApp, NO_SUB, CMD_KINDS, SUB_KINDS } from './app-descriptor.ts';
import type { AppDescriptor, AppParams, UpdateResult, Cmd, CmdKind, Sub, SubKind, CapRef, ContributesSpec, CmdEpoch } from './app-descriptor.ts';
import { h } from './vnode.ts';
import type { VNode } from './vnode.ts';

interface Model { readonly doc: { readonly n: number }; readonly ui: { readonly epoch: number } }
type Msg = { readonly t: 'inc' } | { readonly t: 'saved'; readonly epoch: CmdEpoch; readonly ok: boolean };

const savedCtor = (epoch: CmdEpoch, ok: boolean): Msg => ({ t: 'saved', epoch, ok });

const app: AppDescriptor<Model, Msg> = {
  id: 'sample',
  capabilities: ['storage:own', 'ui:contribute:panels'],
  init: (params: AppParams): Model => ({ doc: { n: Number(params.start ?? 0) }, ui: { epoch: 0 } }),
  update: (model, msg): UpdateResult<Model, Msg> => {
    switch (msg.t) {
      case 'inc': return {
        model: { ...model, doc: { n: model.doc.n + 1 } },
        cmds: [
          { kind: 'after', ms: 100, msg: { t: 'inc' } },
          { kind: 'host-effect', name: 'sfx', payload: 'tick' },
          { kind: 'persist-save', key: 'n', payload: model.doc.n, epoch: model.ui.epoch, done: savedCtor },
          { kind: 'persist-load', key: 'n', epoch: model.ui.epoch, done: (epoch, payload) => savedCtor(epoch, payload !== null) },
          { kind: 'journal', action: 'undo-to-mark' },
        ],
      };
      case 'saved': return { model, cmds: [] };
      default: { const never: never = msg; return never; }
    }
  },
  view: (model): VNode | null => (model.doc.n === 0 ? null : h('div', null, String(model.doc.n))),
  subs: (model) => [model.ui.epoch > 0 ? { kind: 'tick', everyMs: 500, make: () => ({ t: 'inc' }) } : NO_SUB],
  contributes: [{ slot: 'right.panel', kind: 'panels' }] satisfies readonly ContributesSpec[],
};

const stepped: UpdateResult<Model, Msg> = stepApp(app, app.init({}), { t: 'inc' });
void stepped;
const folded: { model: Model; cmdLog: readonly (readonly Cmd<Msg>[])[] } = foldApp(app, {}, [{ t: 'inc' }], (m, i) => { void m.doc.n; void i; });
void folded;

// ── Pin: the result is a NAMED record — a positional tuple must not compile.
// @ts-expect-error — [model, cmds] is not an UpdateResult (named fields required, §1 pt 2)
const tupleResult: UpdateResult<Model, Msg> = [app.init({}), []];
void tupleResult;

// ── Pin: closed catalogues — exhaustive switches with never sinks.
function pinCmdKind(k: CmdKind): number {
  switch (k) {
    case 'after': return 0;
    case 'host-effect': return 1;
    case 'persist-save': return 2;
    case 'persist-load': return 3;
    case 'journal': return 4;
    default: { const never: never = k; return never; }
  }
}
function pinSubKind(k: SubKind): number {
  switch (k) {
    case 'tick': return 0;
    case 'frame': return 1;
    case 'chart-click': return 2;
    case 'hover': return 3;
    case 'series': return 4;
    case 'rand': return 5;
    case 'reveal': return 6;
    case 'none': return 7;
    default: { const never: never = k; return never; }
  }
}
void pinCmdKind; void pinSubKind;
const cmdKindsHead: 'after' = CMD_KINDS[0];
const subKindsHead: 'tick' = SUB_KINDS[0];
void cmdKindsHead; void subKindsHead;

// ── Pin: the runtime kind ARRAYS cannot drift from the unions (bidirectional assignability —
// growing Cmd/Sub without updating CMD_KINDS/SUB_KINDS, or vice versa, must fail HERE).
declare const cmdKindFromUnion: Cmd<never>['kind'];
declare const cmdKindFromArray: CmdKind;
const cmdArrayCoversUnion: CmdKind = cmdKindFromUnion;
const cmdUnionCoversArray: Cmd<never>['kind'] = cmdKindFromArray;
void cmdArrayCoversUnion; void cmdUnionCoversArray;
declare const subKindFromUnion: Sub<never>['kind'];
declare const subKindFromArray: SubKind;
const subArrayCoversUnion: SubKind = subKindFromUnion;
const subUnionCoversArray: Sub<never>['kind'] = subKindFromArray;
void subArrayCoversUnion; void subUnionCoversArray;
// @ts-expect-error — an invented Cmd kind must not compile
const badCmd: Cmd<Msg> = { kind: 'launch-missiles' };
void badCmd;
// @ts-expect-error — an invented Sub kind must not compile
const badSub: Sub<Msg> = { kind: 'dom-event', make: () => ({ t: 'inc' }) };
void badSub;

// ── Pin: CapRef template.
const capOk: CapRef = 'chart:read';
void capOk;
// @ts-expect-error — a bare word is not namespace:verb
const capBad: CapRef = 'chartread';
void capBad;
