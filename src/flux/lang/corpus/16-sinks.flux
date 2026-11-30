fill bb.upper..bb.lower
color bars: if close > ema(close, 200)@"1d" then up else down
alert close cross_up open "crossed"
assert rsi(close, 14) <= 100 "rsi borné"
assert equity > 0 "positive" at 500
mark doji(open, high, low, close) "doji" { size: 8 }
