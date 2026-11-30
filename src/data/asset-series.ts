'use strict';
/*
 * asset-series.js — the ONE (asset, timeframe) → Series data layer, shared by the editor (editor.js)
 * and the games runtime (training.js). Every series — btc:1d included — loads from data-provider.js (Supabase
 * candles bucket → IndexedDB → decoded Series). BTC_DAILY (export const, src/data/btc.ts) is the eager 2017+ banner array (background
 * charts read it directly); it is NOT used to resolve a level, so its shorter range is harmless there.
 *
 * Only THREE base timeframes are STORED in the bucket: 1d, 1h, 5m. Every other timeframe the UI offers is
 * DERIVED on the fly by aggregating a base series (no extra storage, no extra requests). The set of
 * derivable timeframes is OPEN-ENDED: any duration that is an integer multiple of a stored base resolves.
 *   - canonical combo stops:  15m,30m,45m ← 5m   ·   2h,4h,8h,12h ← 1h   ·   3d,1w ← 1d
 *   - intermediate (slider):  10m,20m,25m,…  ·  1h15,1h30,1h45,2h30,3h30 ← 5m  ·  5h…11h,16h,20h ← 1h  ·  2d,…,6d ← 1d
 *
 * A timeframe is a self-describing DURATION TOKEN string — its own smart label:
 *   "<n>m" (6m, 45m) · "<n>h" (5h, 12h) · "<n>h<mm>" (1h30, 2h30) · "<n>d" (2d) · "<n>w" (1w)
 * The 12 canonical timeframes are already in this grammar, so existing levels need no migration.
 * stepSec(tf) parses a token → candle duration in seconds; everything else derives from that.
 *
 *   window.AssetSeries.resolve(asset, tf)   -> Series | null    — SYNC: cache hit / derive-if-base-cached, else null
 *   window.AssetSeries.ensure(asset, tf)    -> Promise<Series>  — resolve, else fetch base via DataProvider + derive
 *   window.AssetSeries.availableTfs(stored) -> tf[]             — stored + derivable canonical stops, canonical order
 *   window.AssetSeries.ladder(stored)       -> rung[]           — every slider stop (canonical + intermediate), small→large
 *   window.AssetSeries.stepSec(tf)          -> seconds          — candle duration of a token
 *   window.AssetSeries.baseOf(tf)           -> {base,factor}    — coarsest stored base that divides the token
 *   window.AssetSeries.formatTf(tf)         -> "1H30"           — display label
 *
 * A Series is { asset, tf, sc, t0, st, length, bars, vol, timeAt(i), idxAt(sec), priceDecimals } where
 * `bars` is the cols-only BarStore {o,h,l,c:Float64Array, vol, length, __barStore:true} (the shape
 * authority is chart-render/bar-store.js — DROP S4 emits it directly; no AoS tuples).
 */
import { setAssetSeries, getDataProvider } from '../chart-ui/data-layer-registry.ts';   // register this singleton + read DataProvider through the SAME seam (so ensure() is injectable — was window.DataProvider)

// Typed `any` on purpose: the window global this replaces was `any` (globals.d.ts), and the tier-safe seam
// (getAssetSeries) returns `any` too — so consumers keep the SAME untyped surface + their own narrow local
// interfaces (chart/data.ts's DataProvider port, schema-form's AssetSeriesLike, …). A precise export type
// would surface the pre-existing asset-series-`Series` vs chart-api-`Series` divergence, out of scope here.
export const AssetSeries: any = (function () {
  // ── Types (kept function-scoped inside the IIFE, which is now the body of `export const AssetSeries`).
  // The DataProvider singleton is imported directly (T4→T4); consumers reach AssetSeries via the
  // data-layer-registry seam (tier-safe) or a direct import — no `window` global any more. ──

  /** The cols-only Structure-of-Arrays bar store (chart-render/bar-store.ts BarStore) — parallel
   *  Float64Array columns + length + the explicit `__barStore` tag the renderer gates on. */
  interface BarStore {
    o: Float64Array;
    h: Float64Array;
    l: Float64Array;
    c: Float64Array;
    vol: Float64Array | null;
    length: number;
    __barStore: true;
  }
  /** A loaded (asset, tf) price series — the exact shape the engine reads (matches chart/data.ts ChartSeries
   *  and data-provider.ts construction sites). `bars` is the cols-only BarStore. */
  interface Series {
    asset: string;
    tf: string;
    sc: number;       // price scale (10^decimals)
    t0: number;       // first-bar epoch seconds
    st: number;       // step seconds per bar
    length: number;
    bars: BarStore;
    vol: Float64Array | null;
    priceDecimals: number;
    timeAt: (idx: number) => number;
    idxAt: (timeSec: number) => number;
  }
  /** The coarsest stored base whose step divides a token evenly. factor 1 ⇒ the token IS that base. */
  interface BaseFactor { base: string; factor: number; }
  /** A single slider stop — its source base+factor (for the live readout) and a `major` flag
   *  (true = it's also a canonical combo item, so it aligns + hovers). */
  interface Rung { tf: string; sec: number; base: string; factor: number; major: boolean; }

  const DP = () => getDataProvider();
  const _cache: Record<string, Series> = Object.create(null);  // 'asset:tf' -> Series (session-scoped; a derived series is frozen at
                                               // first derivation — fine since the client never live-tails).
  // DERIVED series are cheap to recompute (re-aggregate from a cached base) but can be large, and the slider can
  // touch ~40 per asset → cap them with a FIFO bound so a long browsing session can't grow memory unboundedly.
  // STORED bases (5m/1h/1d, btc:1d included) are PINNED (never tracked here): re-fetching them is a network round-trip.
  const _derivedFifo: string[] = [];           // evictable derived keys, oldest first
  const DERIVED_CAP = 48;                      // ≥ one asset's full ladder so the active asset stays fully warm
  function putDerived(k: string, ser: Series) {
    _cache[k] = ser; _derivedFifo.push(k);
    while (_derivedFifo.length > DERIVED_CAP) { const old = _derivedFifo.shift(); if (old !== k) delete _cache[old as string]; }
    return ser;
  }
  const key = (a: string, tf: string) => a + ':' + tf;
  const TF_TOKEN_RE = /^(\d+)(w|d|m|h(?:(\d{2}))?)$/; // duration token (hoisted: no per-call RegExp alloc)

  const MIN = 60, HOUR = 3600, DAY = 86400, WEEK = 604800, MON_REF = 4; // 1970-01-05 (a Monday) is day-index 4
  // Canonical named timeframes the combo offers, and the stored base each derives from. Both are kept as a
  // fast-path table + the source for availableTfs(); stepSec()/baseOf() generalise BEYOND this list.
  const STEP_SEC: Record<string, number> = { '5m': 300, '15m': 900, '30m': 1800, '45m': 2700, '1h': 3600, '2h': 7200, '4h': 14400, '8h': 28800, '12h': 43200, '1d': 86400, '3d': 259200, '1w': 604800 };
  const DERIVED: Record<string, string> = { '15m': '5m', '30m': '5m', '45m': '5m', '2h': '1h', '4h': '1h', '8h': '1h', '12h': '1h', '3d': '1d', '1w': '1d' };
  // largest → smallest, the order combos display the canonical stops (intermediates like 10m/20m are slider-only)
  const TF_ORDER = ['1w', '3d', '1d', '12h', '8h', '4h', '2h', '1h', '45m', '30m', '15m', '5m'];
  // the three STORED base series, coarsest → finest — every derived tf aggregates from one of these
  const BASES: Array<[string, number]> = [['1d', DAY], ['1h', HOUR], ['5m', 300]];

  // ── timeframe token ⇆ seconds ───────────────────────────────────────────────────────────────────────
  // parse "6m" / "1h" / "1h30" / "2d" / "1w" → candle duration in seconds (0 if malformed).
  function stepSec(tf: string) {
    if (STEP_SEC[tf]) return STEP_SEC[tf];
    const m = TF_TOKEN_RE.exec(typeof tf === 'string' ? tf : ''); // hour minutes are 2-digit (1h05), matching level-format's TF_RE
    if (!m) return 0;
    const n = +m[1], unit = m[2][0], mm = m[3] != null ? +m[3] : 0;
    if (unit === 'w') return n * WEEK;
    if (unit === 'd') return n * DAY;
    if (unit === 'm') return n * MIN;
    return n * HOUR + mm * MIN;                  // hours, optionally + a quarter (1h15/1h30/1h45)
  }
  // the ONE canonical token for a step in seconds — so a duration round-trips to a single cache key/label.
  function canonicalToken(sec: number) {
    if (sec <= 0 || sec % MIN !== 0) return null;
    if (sec % WEEK === 0) return (sec / WEEK) + 'w';
    if (sec % DAY === 0) return (sec / DAY) + 'd';
    if (sec % HOUR === 0) return (sec / HOUR) + 'h';
    const mins = sec / MIN;
    if (mins < 60) return mins + 'm';
    return Math.floor(mins / 60) + 'h' + String(mins % 60).padStart(2, '0');
  }
  // coarsest STORED base whose step divides this one evenly → {base, factor}. factor 1 ⇒ the token IS a base.
  function baseOfSec(sec: number): BaseFactor | null {
    for (const [b, bs] of BASES) if (bs <= sec && sec % bs === 0) return { base: b, factor: sec / bs };
    return null;
  }
  const baseOf = (tf: string) => { const s = stepSec(tf); return s ? baseOfSec(s) : null; };
  const formatTf = (tf: string) => String(tf || '').toUpperCase();

  // UTC-anchored bucket start (sec) for a base-bar time `t`, given the aggregate step. Intraday/odd steps
  // align to epoch; whole-multi-day steps (2d,3d,…,1w) align to Mondays so weekly candles start Monday.
  function bucketStartSec(t: number, step: number) {
    if (step % DAY === 0 && step > DAY) { const di = Math.floor(t / DAY), f = step / DAY; return (Math.floor((di - MON_REF) / f) * f + MON_REF) * DAY; }
    return Math.floor(t / step) * step;
  }

  // aggregate a base Series up to `tf` (o=first, h=max, l=min, c=last, vol=sum per bucket). Result keeps the
  // Series shape; uniform when buckets are contiguous (crypto), else gapped (FX weekends) with a binary-search idxAt.
  function aggregateToSeries(base: Series, tf: string): Series {
    const step = stepSec(tf), n = base.length, hasVol = !!base.vol;
    // Pre-size to the bucket-count upper bound (~n/factor + headroom for gap-split buckets) and write by index —
    // avoids the geometric .push reallocation when deriving a fine tf off a large base on the live-drag path.
    const factor = Math.max(1, Math.round(step / (base.st || step)));
    let cap = Math.ceil(n / factor) + 8;
    // DROP S4: fold straight into typed COLUMN scratch — the cols-only object store IS the output
    // (no AoS tuples, no post-fold derive pass). The input is read via its columns too.
    let oC = new Float64Array(cap), hC = new Float64Array(cap), lC = new Float64Array(cap), cC = new Float64Array(cap);
    let tC = new Float64Array(cap), vC = hasVol ? new Float64Array(cap) : null;
    const bO = base.bars.o, bH = base.bars.h, bL = base.bars.l, bC = base.bars.c; // DROP S4: input columns (was const b = base.bars[i]; b[0..3])
    const grow = () => {                                          // rare: gap-split buckets can exceed the cap estimate (the old AoS Array grew implicitly)
      cap *= 2;
      const g = (a: Float64Array) => { const b2 = new Float64Array(cap); b2.set(a); return b2; };
      oC = g(oC); hC = g(hC); lC = g(lC); cC = g(cC); tC = g(tC); if (vC) vC = g(vC);
    };
    let w = 0, curT = -1, o = 0, h = 0, l = 0, c = 0, v = 0;
    for (let i = 0; i < n; i++) {
      const t = base.timeAt(i), bs = bucketStartSec(t, step);
      if (bs !== curT) {
        if (curT >= 0) { if (w >= cap) grow(); oC[w] = o; hC[w] = h; lC[w] = l; cC[w] = c; tC[w] = curT; if (vC) vC[w] = v; w++; }
        curT = bs; o = bO[i]; h = bH[i]; l = bL[i]; c = bC[i]; v = hasVol ? base.vol![i] : 0; // vol! : hasVol = !!base.vol, so non-null in this branch
      } else {
        if (bH[i] > h) h = bH[i];
        if (bL[i] < l) l = bL[i];
        c = bC[i];
        if (vC) v += base.vol![i];                 // vol! : vC is allocated iff hasVol iff base.vol non-null
      }
    }
    if (curT >= 0) { if (w >= cap) grow(); oC[w] = o; hC[w] = h; lC[w] = l; cC[w] = c; tC[w] = curT; if (vC) vC[w] = v; w++; }
    // Exact-size the columns (slice the cap headroom off) → the column-length invariant col.length === length
    // (liveOverlay's o.set(hb.o) and the stitch .set depend on it — see the BarStore typedef).
    const volOut = vC ? vC.slice(0, w) : null;
    const ohlc: BarStore = { o: oC.slice(0, w), h: hC.slice(0, w), l: lC.slice(0, w), c: cC.slice(0, w), vol: volOut, length: w, __barStore: true }; // the BarStore shape (chart-render/bar-store.js)
    const len = w, t0 = len ? tC[0] : 0;
    let uniform = true;
    for (let i = 1; i < len; i++) if (tC[i] - tC[i - 1] !== step) { uniform = false; break; }
    const T = uniform ? null : tC.slice(0, len);
    // T! throughout: idxAtGapped + the gapped timeAt are ONLY ever selected on the `!uniform` branches below,
    // where T was assigned the non-null tC.slice — TS can't track that the closure is bound only when T !== null.
    const idxAtGapped = (sec: number) => {
      if (!len) return 0;
      if (sec <= T![0]) return 0; if (sec >= T![len - 1]) return len - 1;
      let lo = 0, hi = len - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (T![m] < sec) lo = m + 1; else hi = m; }
      return (lo > 0 && Math.abs(T![lo - 1] - sec) <= Math.abs(T![lo] - sec)) ? lo - 1 : lo;
    };
    return {
      asset: base.asset, tf, sc: base.sc, t0, st: step, length: len, bars: ohlc, vol: volOut,
      timeAt: uniform ? (i) => t0 + i * step : (i) => T![i],
      idxAt: uniform ? (sec) => { if (!len) return 0; const i = Math.round((sec - t0) / step); return Number.isNaN(i) ? 0 : (i <= 0 ? 0 : (i >= len ? len - 1 : i)); } : idxAtGapped, // NaN/undefined → 0 (matches the gapped path), ±Inf clamp
      priceDecimals: base.priceDecimals,
    };
  }

  // stored tfs (manifest keys) → the canonical combo stops the UI can offer: every stored one + every derived
  // one whose base is stored, in canonical largest→smallest order.
  function availableTfs(storedTfs: string[]) {
    const stored = new Set(storedTfs || []);
    return TF_ORDER.filter((tf) => stored.has(tf) || (DERIVED[tf] && stored.has(DERIVED[tf])));
  }

  // every slider stop, smallest→largest, for the given stored bases. Each rung carries its source base+factor
  // (for the live readout) and a `major` flag (true = it's also a canonical combo item, so it aligns + hovers).
  //   5m→1h: +5m  ·  1h→2h: +15m  ·  2h→4h: +30m  ·  4h→12h: +1h  ·  12h→1d: +4h  ·  1d→1w: +1d
  function ladder(storedTfs: string[]): Rung[] {
    const storedArr = storedTfs && storedTfs.length ? storedTfs : ['1d'];
    const stored = new Set(storedArr);
    const major = new Set(availableTfs(storedArr));
    const secs: number[] = [];
    for (let s = 300; s < HOUR; s += 300) secs.push(s);                // 5m … 55m  (+5m)
    for (let s = HOUR; s < 2 * HOUR; s += 900) secs.push(s);           // 1h, 1h15, 1h30, 1h45  (+15m)
    for (let s = 2 * HOUR; s < 4 * HOUR; s += 1800) secs.push(s);      // 2h, 2h30, 3h, 3h30  (+30m)
    for (let s = 4 * HOUR; s < 12 * HOUR; s += HOUR) secs.push(s);     // 4h … 11h  (+1h)
    for (let s = 12 * HOUR; s < DAY; s += 4 * HOUR) secs.push(s);      // 12h, 16h, 20h  (+4h)
    for (let s = DAY; s <= WEEK; s += DAY) secs.push(s);               // 1d … 1w  (+1d)
    const out: Rung[] = [];
    for (const s of secs) {
      const bo = baseOfSec(s);
      if (!bo || !stored.has(bo.base)) continue;                   // not derivable from a stored base
      const tf = canonicalToken(s)!;   // tf! : every `s` here is a whole-minute multiple ≥300 (the loops below step by 300/900/1800/HOUR/4h/DAY), so canonicalToken is non-null
      out.push({ tf, sec: s, base: bo.base, factor: bo.factor, major: major.has(tf) });
    }
    return out;
  }

  // btc:1d is a NORMAL stored base — the full Supabase chunk (2011+, with volume), exactly like eth:1d/doge:1d.
  // So a level's stored TIMESTAMP resolves to a bar index against ONE anchor; there is no second (2017+) anchor to
  // disagree. The eager 2017+ BTC_DAILY banner (src/data/btc.ts) is banner-only: the background banners import it directly and never
  // resolve a level, so its shorter range / different t0 is harmless there.
  function resolve(asset: string, tf: string): Series | null {
    const k = key(asset, tf);
    if (_cache[k]) return _cache[k];
    const bo = baseOf(tf);
    if (!bo) return null;
    if (bo.factor === 1) return null;            // tf IS a stored base, not yet cached — sync resolve can't fetch
    const base = resolve(asset, bo.base);
    return base ? putDerived(k, aggregateToSeries(base, tf)) : null;
  }

  async function ensure(asset: string, tf: string): Promise<Series> {
    const k = key(asset, tf);
    if (_cache[k]) return _cache[k];
    const bo = baseOf(tf);
    if (!bo) throw new Error('timeframe inconnu : ' + tf);
    if (bo.factor === 1) {                        // a stored base — fetch it via the provider
      if (!DP()) throw new Error('DataProvider indisponible : ' + k);
      return (_cache[k] = await DP().ensure(asset, tf));
    }
    const base = await ensure(asset, bo.base);    // a derived tf — get the base, then aggregate
    return putDerived(k, aggregateToSeries(base, tf));
  }

  // Pre-derive the slider LADDER for `asset` on IDLE so the first glide/drag scrub is a cache hit (no
  // per-frame aggregation jank). Only rungs derivable from an ALREADY-CACHED base are warmed (no network);
  // bounded by DERIVED_CAP. Best-effort: a no-op where requestIdleCallback is absent (node/tests). A new
  // call supersedes the prior run (asset switch). The thumb is decoupled from this, so a cold ladder only
  // ever skips a few intermediates mid-glide; warming removes even that.
  const _ric = (typeof requestIdleCallback !== 'undefined') ? requestIdleCallback : null;
  const _cic = (typeof cancelIdleCallback !== 'undefined') ? cancelIdleCallback : function () {};
  let _warmRic = 0;
  function warm(asset: string, storedTfs: string[]) {
    if (!_ric) return;
    const todo = ladder(storedTfs)   // rungs already carry base + factor — no baseOfSec recompute
      .filter(function (r) { return r.factor > 1 && _cache[key(asset, r.base)] && !_cache[key(asset, r.tf)]; })
      .map(function (r) { return r.tf; });
    if (!todo.length) return;        // nothing new to warm (a same-asset tf commit) → DON'T cancel an in-flight run
    if (_warmRic) { _cic(_warmRic); _warmRic = 0; }   // a genuine new set (asset/base changed) supersedes the prior run
    let i = 0;
    const stepWarm = function (deadline: IdleDeadline) {
      _warmRic = 0;
      while (i < todo.length && (!deadline || deadline.timeRemaining() > 4)) { try { resolve(asset, todo[i]); } catch (e) { /* skip a bad rung */ } i++; }
      if (i < todo.length) _warmRic = _ric(stepWarm);
    };
    _warmRic = _ric(stepWarm);
  }

  return { resolve, ensure, warm, availableTfs, ladder, aggregateToSeries, bucketStartSec, stepSec, baseOf, formatTf, canonicalToken, STEP_SEC, DERIVED, TF_ORDER };
})();

setAssetSeries(AssetSeries);   // populate the tier-safe seam (downward T4→T2); esbuild splitting → one shared instance
