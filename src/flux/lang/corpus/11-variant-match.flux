variant Phase { ask | suspense | revealed }
variant Tool { Select | Event(kind: num) | At(price) }
next = match m.phase {
  ask -> suspense
  suspense -> revealed
  _ -> ask
}
which = match t { Event(k) -> k; At(p) -> 0; _ -> na }
q = SaveState.Saved
