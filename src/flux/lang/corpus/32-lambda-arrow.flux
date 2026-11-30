// §4.4 — lambdas Arrow en argument (bénit le nœud Arrow dans les goldens CST/AST/diag)
def ema0(s,n) = let a = 2/(n+1) in scan(s, (p) -> a*s + (1-a)*p)
def macd0(s)  = let l = ema0(s,12) - ema0(s,26) in { macd: l, signal: ema0(l,9), hist: l - ema0(l,9) }
plot macd0(close).macd, macd0(close).signal
