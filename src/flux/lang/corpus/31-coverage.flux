shake target { dur: 100ms }
on drag -> set p.x = 5
on wheel -> pulse
on enter -> flash
on exit -> bounce
on move -> set p.y = 2
circle { r: 4 }
square { s: 2 }
poly { n: 6 }
path { d: shape }
svg asset("logo") { w: 24 }
image url("x.png")
record Neg { bands: vec(osc(-100, 100), 4); off: decimal(18, -2) }
