record Level { price: price; kind: num = 3; label: string }
record Inline {
  state: variant { Connecting | Ready }
  bounds: record { x: ratio; y: ratio }
  slots: vec(Level, 100)
  bands: osc(-100, 100)
}
