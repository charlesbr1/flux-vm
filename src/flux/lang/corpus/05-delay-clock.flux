prev = close[1]
htf = ema(close, 50)@"1d"
lower = sma(close, 9)@tf("4h")
paren = close@(clockOf(x))
chain = bollinger(close, 20)[1]@"1d".upper
