spawn dot { at:(bar.i, close) }
burst(40) ring { r: 3 }
emit rate(12) triangle { rot: 45 }
repeat 8 as i { plot ema(close, 8 * (i + 1)) }
group { backdrop { fill: mix(down, up, norm(x)) } }
