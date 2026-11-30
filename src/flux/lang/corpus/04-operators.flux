a = -close * 2 + high / low % 3
b = not (close > open) and low <= high or close == open
c = close != open
d = close cross_up ema(close, 20)
e = close cross_down ema(close, 50)
t = close > open ? 1 : 0
z = maybe ?? 0
s = bb?.upper
