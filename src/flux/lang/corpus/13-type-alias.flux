type long = decimal(18, 0)
type Series(T) = vec(T, 500)
record Wallet { total: long; hist: Series(price) }
