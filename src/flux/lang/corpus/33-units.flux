// A14 `meas[u]` (units) — la SURFACE complète : constructeurs, verbe toUnit (cible =
// position SYMBOLE), sorties meas.*, meta-head unit:, constructeurs affines duaux, UFCS.
// 0 grammaire : tout est Call/Member/Ident/metaArg existants.
d = unit.km(2)
area = unit.km(1) * unit.m(30)
r = unit.km(2) / unit.m(500)
conv = toUnit(d, m)
chain = d.toUnit(m)
v = meas.value(d)
vin = meas.valueIn(d, m)
knob = input(5, 0..100, unit:"km")
speed = input(1, unit:"km·h⁻¹")
inches = unit.inch(12)
warm = unit.tempC(20)
dw = unit.tempCDelta(5)
kelv = unit.tempK(300)
mid = (unit.tempC(20) + unit.tempC(30)) / 2
anomaly = warm - mid
cooled = toUnit(dw, F)
exitc = meas.valueIn(warm, F)
sm = sma(warm + 0, 5)
dist = speed * (time - time[1])
eta = unit.m(600) / input(2, unit:"m·s⁻¹")
lbl = fmt.meas(warm)
plot r
plot meas.value(conv)
plot meas.value(chain)
plot v
plot vin
plot meas.value(knob)
plot meas.value(dist)
plot exitc
plot meas.value(anomaly)
plot meas.value(cooled)
plot meas.valueIn(sm, C)
plot eta / eta
