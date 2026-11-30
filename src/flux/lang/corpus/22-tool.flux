tool fib(a, b) {
  barExtent: (a.bar, b.bar)
  priceExtent: (a.price, b.price)
  render: line { x1: a.bar; y1: a.price; x2: b.bar; y2: b.price }
}
