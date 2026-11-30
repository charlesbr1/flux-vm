// S2 — la compréhension à ACCOLADES : plusieurs enfants par itération, spliced dans
// l'ordre du bloc. La forme fléchée reste légale (elle est le cas à un seul enfant) et
// les deux abaissent le même terme.
def overlayOf(d) = scene {
  for it in items(d) {
    dot { at:(it.bar, it.price) }
    text "x" { at:(it.bar, it.price) }
  }
  for it in items(d) { circle { at:(it.bar, it.price) } }
}
panel(slot: side) {
  for s in slots { renderSlot(s); renderBadge(s) }
}
