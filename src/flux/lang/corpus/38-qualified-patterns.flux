// Q4b — le ctor QUALIFIÉ en motif, verrouillé en forme d'arbre et de valeurs.
// `T.A` (QualPat) rétablit la symétrie avec l'expression (C20) : résolution EXACTE par la
// clé `T.A` (jamais de repli sur le nom nu), lecture-membre F2 sur le nu-à-charge, et la
// forme vaut à CHAQUE profondeur (`W(In.A)`) comme en alternance (`T.A | B`).
variant T { A | B }
variant In { A2 | B2 }
variant Out { W(i: In) | Z }
x = if close > 0 then T.A else T.B
plein = match x {
  T.A -> 1
  T.B -> 2
}
mixte = match x {
  T.A | B -> 10
}
y = if close > 0 then Out.W(In.A2) else Out.Z
profond = match y {
  W(In.A2) -> 100
  W(In.B2) -> 200
  Out.Z -> 300
}
plot plein + mixte + profond
