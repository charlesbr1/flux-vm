// F/β — motifs PROFONDS, verrouillés en forme d'arbre et de valeurs.
// La charge d'un ctorPat est un MOTIF récursif (lecture sémantique §4.1.2 à chaque
// profondeur) ; l'alternance à charge s'unifie par liaisons (mêmes noms, kinds identiques,
// la garde les voit) ; le na DE CHARGE n'est pas crédité par la totalité (doctrine
// résiduelle R9) mais son bras est EFFECTIF au runtime. Tout match ici est TOTAL — le
// témoin (« motif non couvert : « W(B) » ») ne parle que dans les lois match-deep.
variant In { A | B }
variant Out { W(i: In) | Z }
variant Pay { S(x: num) | N }
variant Duo { L(a: num) | R(a: num) | Rien }
x = if close > 0 then Out.W(In.A) else Out.W(In.B)
deep = match x {
  W(A) -> 1
  W(B) -> 2
  Z -> 3
}
lie = match x {
  W(i) -> match i {
  A -> 10
  B -> 20
}
  Z -> 0
}
y = if close > 0 then 7 else na
p = Pay.S(y)
naDeCharge = match p {
  S(na) -> -1
  S(v) -> v
  N -> 0
}
d = if close > 0 then Duo.L(5) else Duo.R(9)
unifie = match d {
  L(v) | R(v) if v > 6 -> v
  L(v) | R(v) -> -v
  Rien -> 0
}
constTag = match Out.W(In.B) {
  W(A) -> 4
  W(B) -> 5
  Z -> 6
}
plot deep + lie + naDeCharge + unifie + constTag
