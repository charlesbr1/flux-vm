tween p.r 6->24 over 300ms
set p.x = 5
flash price.line { dur: 200ms }
bounce
sig = tween(0->1, ease: out)
