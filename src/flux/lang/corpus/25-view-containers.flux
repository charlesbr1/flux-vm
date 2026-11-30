row { text "a"; text "b" }
panel(slot: side) { col { for s in slots { renderSlot(s) }} }
grid(cols: 2) { when m.on: text "on"; sub(1) { text "deep" } }
