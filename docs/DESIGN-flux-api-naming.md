# The flux API naming rules — for every plan that adds a capability

**Status: standing decision, 2026-07-26.** Derived while building ⑦ (the chart-flux binding), but
none of it is chart-specific. **If you are picking up an FDK plan that declares a capability, a
command or a vocabulary, read this first and correct the plan where it disagrees.** One plan has
already been amended by it (`SetChart` → `Chart`, DESIGN-flux-display §6.2).

Every rule below is here because breaking it produced a measurable defect, and each one names the
measurement. None of them is a preference.

---

## 1. A capability command is a bare SUBSYSTEM NOUN. The verb lives in the constructor it carries.

```flux
cmds: [ Journal(UndoToMark) ]                      // sealed, and the pattern
cmds: [ Chart(SetDataLabels(points: pts)) ]        // ⑦
cmds: [ Chart(AppendBars(bars)) ]
cmds: [ Chart(Undo) ]
```

Not `SetJournal`. Not `SetChart`. **Test it before you name it:** take every member of the
vocabulary and read the envelope's verb against it. If the verb is wrong for one member, the
envelope must not carry a verb.

> Measured: `SetChart` was wrong for **22 of the 45** chart write doors — `SetChart(Undo)`,
> `SetChart(FitContent)`, `SetChart(AppendBars(…))`, `SetChart(Destroy)`, `SetChart(Resize)`. Half
> the vocabulary is not `set` anything. A noun envelope is right for all 45 because it claims
> nothing about the verb.

Rejected alternatives and why: `updateChart` — `update` is THE word of the architecture
(`update(m, msg)`), and `cmds: [ UpdateChart(…) ]` puts two different "update"s a line apart;
`openChart` / `drawChart` / `newChart` — nothing is opened, painted or created, the target already
exists as a declared view.

## 2. Capitalized = type or constructor. lowercase = function, view element, kind.

A `cmds: [ … ]` entry is a **value** — a constructor application, not a call — so it is Capitalized,
like every capability constructor in the sealed table: `Journal`, `PlaySfx`, `Persist`, `Fetch`,
`OnSeries`, `After`, `NoSub`. Functions (`init`, `update`, `view`, `subs`), view elements (`row`,
`text`, `button`) and kinds (`num`, `string`, `price`) stay lowercase.

Java agrees, which is the useful way to remember it: you would write `new Chart(new SetDataLabels(pts))`
— constructors, capitalized. A *method* would be lowercase, and this is not one.

## 3. Never rename what you mirror.

When a vocabulary mirrors an existing surface, the constructor is that surface's name, PascalCased,
**verbatim**: `setDataLabels` → `SetDataLabels`. A renaming rule — "strip the leading `set`", "drop
the prefix" — is a mapping an author must learn and a generator must maintain, and it is a place
things drift.

If the mirror stutters (`SetChart(SetDataLabels(…))`), **fix the envelope, not the constructors.**
Rule 1 usually already does it.

## 4. Payloads: none · anonymous for ONE declared parameter · a named record for two or more.

```flux
Chart(FitContent)                                  // no parameter
Chart(AppendBars(bars))                            // one DECLARED parameter → anonymous
Chart(SetVisibleRange(start: 0, end: 240))         // two or more → a record
Chart(SetAsset(asset: "btc"))                      // setAsset(asset, tf?) DECLARES two
```

"One" means one **declared** parameter, not one supplied. The shorter rule — anonymous whenever a
single field is supplied — is genuinely ambiguous: a command whose one parameter is itself a record
could not tell the payload from the field bag. A crisp rule that is occasionally verbose beats a
clever one that is occasionally wrong.

**The record form is not sugar.** It is the only form in which a mistyped label can be caught: a
positional call cannot tell `opts` from `optz`, it silently drops the options and the result looks
deliberate. Refuse the unknown field and name the one that was meant.

## 5. Field names are the mirrored surface's own parameter names.

Never invented, never "improved". Rename a parameter upstream and the call site's label moves with
it on the next generate. flux variants take named payloads
(`variant Tool { Select | Event(kind: num) | At(price) }`), so labelled arguments cost nothing.

## 6. One fulfilled shape. Refusals cross VERBATIM; acceptances are normalised.

`{ ok: true, value }` — always, with `value: na` where the command answers nothing. Two success
shapes (a bare `{ok:true}` from one command, a value from another) force every `match` to handle a
difference that carries no information.

A **refusal** is the opposite: it crosses untouched — the same objects, codes, messages, channels
and sampled rows the engine wrote. Paraphrasing an engine's refusal is a second validator that is
right today and subtly wrong the first time the engine tightens a rule.

## 7. A capability boundary is DECLARED, never inferred from a return type.

`ctl` (writes) vs `read` (observes) is a **security** boundary. Several doors both write and answer:
`setScaleMode` returns the applied mode, `setType` the applied type, `addInstance` the new key,
`undo` whether anything happened. Classifying by return type filed all of them as reads.

Infer only where the shape is unambiguous (`void`/verdict ⇒ ctl, `get…`/`is…`/`can…`/`list…` ⇒
read); everything else **declares** it (`@ctl` / `@read` in its own doc comment), and the generator
**refuses to emit** a member that is ambiguous and silent. A boundary decided by an accident of
signature is a boundary decided by an accident of signature.

Keep the two questions apart in the data model too: *which capability* (`side`) and *how it answers*
(`answers: verdict | nothing | value`) are independent facts.

## 8. Enumerate the membrane's own error codes.

The dispatcher's refusals (`unknown-command`, `not-a-command`, `bad-payload`, `missing-field`,
`unknown-field`, `no-chart`, `door-threw`, `queue-full`) are exported as a frozen list. A caller can
then tell "my call was malformed" from "my data was rejected" without knowing every engine code —
and a test can assert the membrane never invents one outside its declared set.

**One list per capability half**, for rule 9's reason: `chart:read` has its own
(`unknown-event`, `throttle-on-edge`, `bad-throttle`, `no-chart`, `subscribe-threw`), so a caller
holding one capability never has to read the other's vocabulary to understand its own failures.

## 9. Name a describe/palette function for the CAPABILITY half, not for the subsystem.

`describeChartCtl()` and `describeChartRead()`, not `describeChart()`. The manifest carries 65
doors and only 45 are commands; a subsystem-wide name would claim the whole surface while showing
two thirds of it, and leave the other half to name itself around a borrowed word.

## 10. Anything that changes what a caller may SAFELY do is declared too, and the generator refuses silence.

Rule 7 is the first instance of a wider rule, and the second one arrived from ⑦(2): every chart
event declares a **tempo**, `@level` or `@edge`, answering "may an intermediate delivery be
dropped?" A level is reconstructible from the latest one; an edge carries a distinct occurrence.
`.throttle(ms)` is lossless on a level and *silently lossy* on an edge, so on an edge it is
refused.

The shape is the same every time: the fact cannot be read off a name, a type or a signature; the
wrong default is invisible (a throttle that ate appended bars looks exactly like a quiet market);
so it is **declared per member**, and the generator **throws** rather than emitting a member that
did not say. Reach for this whenever the answer to "what happens if I guess wrong here?" is
"nothing anyone would notice until it matters".

> Measured: the append event carries `{ start, end }` — an index RANGE. Coalescing two of them
> collapses two ranges into one and drops the bars in between, with no error anywhere.

## 11. Derived, or nothing — and prove it with a test that reads the source.

A vocabulary that mirrors an engine is **generated from the one description** both worlds read, and
the generated file is byte-checked by `npm run check` (see `scripts/check-bundled-artifacts.mjs`).
The consumer module must not quote a single mirrored name; a test reads its own source and fails on
one, because a name typed there is the first line of the hand-written twin the whole lane exists to
forbid.

---

## Where this is applied today

| Rule | Applied in |
|---|---|
| 1, 2, 3 | `src/flux/display/chart-ctl.ts` — `Chart(SetDataLabels(…))` |
| 4, 5 | `argsFor()` in the same module; `signatureOf()` renders the call site |
| 6 | `ChartCtlResult`; the verbatim-refusal battery in `chart-ctl.test.mjs` |
| 7 | `sideOf()` in `scripts/gen-chart-doors.mjs`; the `@ctl`/`@read` tags in `chart-api.d.ts` |
| 8 | `CHART_CTL_ERROR_CODES` and `CHART_READ_ERROR_CODES` — one list per capability half |
| 9 | `describeChartCtl()` / `describeChartRead()` |
| 10 | the `@level`/`@edge` tempo on every `ChartEvent` arm; `extractEvents()` throws on a silent one |
| 11 | `src/core/chart-doors.generated.ts` + the "THE LAW" test, in both halves |

Amended by this document: `DESIGN-flux-display.md` §6.2, `docs/flux/reference/app-plane.md`,
`docs/flux/fdk/display.md` and their two site mirrors (**a site redeploy is pending**).
