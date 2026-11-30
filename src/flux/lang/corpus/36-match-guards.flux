// S3 — gardes de bras et alternances, verrouillées en forme d'arbre.
// La garde est un condExpr (elle ne peut pas avaler la flèche du bras) ; les alternances
// NULLAIRES d'ici gardent leur forme historique (depuis F/β, les charges alternent aussi —
// corpus 37). Une garde ne couvre RIEN : chacun de ces matchs garde un bras NON gardé.
variant Phase { ask | suspense | revealed }
variant Tool { Select | Event(kind: num) | At(price) }
step = match m.phase {
  ask | suspense -> revealed
  revealed -> ask
}
lit = match t {
  Event(k) if k > 0 -> k
  Event(k) -> 0
  At(p) -> -1
  Select -> -2
}
guarded = match close {
  v if v > 0 -> v
  na -> 0
  w -> -w
}
plot lit
