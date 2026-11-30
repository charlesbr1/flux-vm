representation pnf(box, rev) {
  transform: rebin(close, box, rev)
  render: column { w: 1 }
  reduce: fold(cols, merge)
  liveReduce: last(cols)
  updateLastUnit: patch(cols)
  persistKey: "pnf-v1"
}
