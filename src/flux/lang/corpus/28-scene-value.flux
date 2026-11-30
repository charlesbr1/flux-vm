def overlayOf(d) = scene {
  line { a: d.a; b: d.b }
  for it in items(d) { dot { at:(it.bar, it.price) } }
}
