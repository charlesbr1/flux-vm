/* S1 — les deux raffinements de lexer, verrouillés en forme d'arbre.
   B : le `_` se lit entre deux chiffres, dans les TROIS parties du littéral, et la
   famille des suffixes le porte entière. C : le bloc est du blanc — en tête, au
   milieu d'une expression, empilé, ou étalé sur plusieurs lignes. */
big = 1_000_000
frac = 1_234.567_8
sci = 1.5e1_0
dec = 1_000.50d
dur = 1_500ms
pct = 5_0%
px = 1_6px
rate = 4_0/s
sp = 20_0 bars
win = sma(close, 2_0)
mid = close /* au milieu */ + 1_0
stacked = close /* a */ /* b */ - open
/* un bloc
   sur plusieurs lignes
   ne coupe aucun énoncé */
plot mid, stacked
