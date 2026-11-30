r = let x = close - open in x * x
{upper, lower} = bollinger(close, 20)
d = let {a, b} = pair(x) in a - b
