app structureGame {
  capabilities: [chart:read, storage:own, levels:write, sfx, app:launch]
  init(p) = {score: 0, phase: ask}
  update(m, msg) = match msg {
    Tick(dt) -> m with {score: m.score + dt}
    _ -> m
  }
  view(m) = panel(slot: side) {
    row { text "score {m.score}"; when m.done: button(reset) }
    for t in TOOLS { button(t) }
  }
  subs(m) = [OnTick(Tick)]
  contributes(slot) = leftRail { button(open) }
}
