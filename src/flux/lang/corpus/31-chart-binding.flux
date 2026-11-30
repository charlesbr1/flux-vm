// ⑦ THE CHART BINDING — the acceptance program: analysis computed in flux, presented by the
// chart, through the sanctioned window and nothing else.
//
//   chart:read carries the bars IN   →  update recomputes  →  chart:ctl carries the drawing OUT
//
// What this file is a gate FOR: that the `Chart(…)` vocabulary is EXPRESSIBLE in the sealed
// grammar with no grammar change at all (the ⑦ §14 ledger clause: 0 new Cmd, 0 new ui
// constructor, 0 grammar). Every payload shape appears exactly once — none, anonymous for one
// declared parameter, a named record for two or more — plus a rate-shaped subscription and an
// unshaped one, because `barsAppended` is an @edge and `.throttle()` on it is refused.
//
// What it is NOT a gate for, stated so a green golden cannot be read as more than it is: the
// checker has no app-plane capability table yet, so `Chart`, `OnSeries` and `OnDrawingChange`
// come out UNBOUND — exactly as `panel`, `button` and `OnTick` already do in 23-app.flux, whose
// own diag golden carries the same class of finding. The diag golden RECORDS that gap rather than
// hiding it; the day the checker learns the capability table, its diff is the proof it did.
//
// TWO ARMS HAVE NO SOURCE TODAY, and that is the point rather than an oversight (review pass 1):
// `subs` can deliver `Closes` and `Toggle`, but nothing delivers `Appended` — because the sealed
// subscription catalogue has NO chart-append constructor at all. That is the ⑦ gap measured in
// `chart-read.ts`: six sealed chart subscriptions against twenty-four engine events. `Framed` has
// no source either, and stands only to show the two-parameter record form beside the bare one.
// When the catalogue gains the missing constructors, both arms get a `subs` line and this note goes.

record Model { bars: num, mean: price, live: signal, marks: vec(price, 64), fresh: vec(price, 64) }
variant Msg { Appended(start: num, end: num) | Closes(v: price) | Framed | Toggle }

app liveMean {
  capabilities: [chart:read, chart:ctl]

  init(p) = {bars: 0, mean: 0, live: 1, marks: [], fresh: []}

  update(m, msg) = match msg {
    // an @edge event: each carries an index RANGE, so it is never rate-shaped and never coalesced
    Appended(start, end) -> { model: m with {bars: end}, cmds: [Chart(AppendBars(m.fresh))] }
    // the computed value goes back as a drawing — the door's OWN parameter names, not invented ones
    Closes(v) -> { model: m with {mean: v},
                   cmds: [Chart(SetDataLabels(points: m.marks, opts: {sizePx: 11}))] }
    // two declared parameters ⇒ a record; no parameter ⇒ the bare constructor
    Framed -> { model: m, cmds: [Chart(SetVisibleRange(start: 0, end: 240)), Chart(FitContent)] }
    Toggle -> { model: m with {live: 0}, cmds: [Chart(Undo)] }
  }

  view(m) = panel(slot: side) {
    row { text "bars {m.bars} · mean {m.mean}" }
  }

  subs(m) = [OnSeries("close", Closes).throttle(100),
             OnDrawingChange(Toggle)]
}
