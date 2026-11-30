# DESIGN — Flux : UNITS (generalist quantities — linear units, affine scales, exact conversions) — ADDITIVE

> # ✅ **Status: CLOSED — 2026-07-25.**
> **Livré, scellé, contresigné, et ses questions ouvertes statuées.** L'amendement gouverné
> `meas[u]` est en production sur `wyckoff-game-draft` : le LANGAGE (algèbre, bit affine,
> conversions exactes) est mergé depuis le sceau `26d05447e` et ses **16 décisions dérivées
> contresignées le 2026-07-17** (KEEP×16, revue SOTA — ledger
> [`HANDOFF-flux-units-asbuilt.md`](HANDOFF-flux-units-asbuilt.md) §1) ; le CONSOMMATEUR
> D'AFFICHAGE (§6) l'a rejoint avec la tranche **U-D1** (`87c4ce88b` · `e5a577b88` ·
> `3df93e721`), scellée 2-streak — l'unité est lue au tag, voyage au def et au manifeste,
> s'affiche au label de pane, et `fmt.meas` la rend.
>
> **§8 : 6 questions sur 7 STATUÉES le 2026-07-25** (Q1 settled · Q2 réglée · Q3 settled ·
> Q4 fermée à déclencheur falsifiable · Q5 **rejetée définitivement** · Q7 réglée). **Une seule
> reste ouverte : Q6** (Design A), différée sur un déclencheur PRODUIT nommé — et A14 en est le
> prérequis, pas le concurrent.
>
> **Ce qui n'est PAS d'A14** (frontières nommées, pas des omissions) : le readout crosshair en
> unité = livrable du **pilier display** (le crochet `def.unit` / `PackPresentationSink.unit`
> est déjà posé, coût units ≈ nul) ; la variante `locale` de `fmt.meas` = **pilier i18n/CLDR**
> (gatée en `unsup`, jamais en erreur de langage).
>
> **Rouvrir ce plan demande un GO owner explicite** — les rulings §8 sont là pour empêcher une
> réouverture spéculative.
>
> *(statut antérieur : DESIGN/PLAN — governed kind amendment, owner sign-off required at freeze)*
> Generalist unit safety (m, kg, L, octets, °C…) **without touching the dimensional keystone**:
> no new generator joins `{P, V, T, I, rad}`. The mechanism is the sanctioned tag pattern — a
> **finite-by-family annotation axis carried by `num`**, structurally the `fx`-pair-on-`ratio`
> precedent (0 sort, 0 lattice height), with the **A9 identity-gate discipline** on `±`/compare.
> Its settled sibling is **`metric[id]`** (compute §10 Q7) — the other `num` annotation; their
> coexistence is specified in §2. Finance stays on its own axes: money/currency = A9, calendar
> time = A10, angles = `@deg|@rad` — walls made **explicit as enumerated edges** in §2/§7.
> Companion docs: `DESIGN-flux-lang.md` (§3.2.2 tag joins, §3.2.3 [Add]/[Affine]/[CmpOrd],
> §3.2.8 A9/A10/A11, §3.2.9 E, §4.6.4 enumeration), `DESIGN-flux-asset-currency.md` (tag-algebra
> precedent), `DESIGN-flux-asset-dynamic.md` (§2 `currency:` meta-head, §3 quick-fix precedent),
> `DESIGN-flux-compute.md` (§10 Q7 `metric[id]`), `DESIGN-flux-i18n.md` (locale machinery).
>
> **Naming.** The measure type is written **`meas[u]`** and its **exit/strip ops** live under **`meas.*`** (the conversion verb `toUnit` stays bare — the A11 `toDecimal`/`toFloat` precedent) —
> the name `qty` is *sealed elsewhere* as the APP alias `qty ≡ volume[B]` (A11/asset-currency)
> and is not reused here. Constructors stay under `unit.*` (`unit.m(5)`). In `meas[u]` brackets,
> symbols are catalogue entries (`B` = byte); the asset-tag metavariables `[B,Q]` of A9 are an
> unrelated notation on disjoint kinds.

## 1. Thesis — three regimes, one rule each

Real-world units fall into exactly three convexity classes, and each gets its own treatment
(the SOTA consensus — F# units-of-measure are linear-only; Boost.Units splits absolute vs
relative quantities; Frink routes temperatures through functions):

1. **Linear units** (the overwhelming majority: length, mass, volume, data size, speeds/rates…)
   → the tag + exact multiplicative conversion (§2–§3).
2. **Affine scales** (temperature °C/°F/K) → the same tag **plus a `point|delta` bit** that
   selects the correct conversion formula and outlaws meaningless arithmetic (§4). **All scales
   remain fully supported — nothing is removed**; the bit exists precisely so °C and °F convert
   *correctly*.
3. **Nonlinear scales** (dB, pH, magnitudes) → **not units**: explicit pure functions (§5) —
   a unit conversion never leaves its convexity class.

## 2. The tag — `meas[u]`, a unit-annotation axis on `num`

- **Form:** `u` = a product of unit symbols with integer exponents over a **closed, versioned
  symbol catalogue** — `meas[m]`, `meas[m·s⁻¹]`, `meas[kg·m·s⁻²]`, `meas[B]`(bytes), `meas[px]`.
  Each symbol declares: its **family** (length, mass, volume, data, temperature…), its
  **exact factor to the family's canonical unit** (a pinned rational: `km = 1000 m`,
  `mi = 1609344/1000 m`, `KiB = 1024 B`, `KB = 1000 B`), and (temperature only) its affine
  `(slope, offset)` (§4).
  **Time symbols (`s`/`min`/`h`) exist as RATE COMPONENTS only** — legal inside a composite
  exponent map (`meas[m·s⁻¹]`, `meas[km·h⁻¹]`); the catalogue exposes **no standalone time
  constructor** (no `unit.s(x)`), and the algebra **cannot strand one** (the pure-time bridge
  below): a duration **value** has exactly one home, A10's `duration`.
  **Derived-unit symbols** — a symbol may declare its family as a **power of another family**:
  `L` (litre) has family length³ with factor 1/1000 to the composite canonical `m³`; `ha` has
  family length² with factor 10⁴ to `m²`. The algebra is unchanged (`meas[L]` and `meas[m³]` are
  distinct tags of one convertible family — `±` still gates, `toUnit` converts, and `×/÷` unifies
  them through the collision rule below, exactly like `km` vs `m`).
- **Lattice placement:** the annotation is carried **only by `num`** (riding `vec/window/record`
  composites structurally); **top = bare `num`**. 0 new sort, 0 lattice height; the axis is
  **finite by family** and enters the §4.6.4 enumeration like the `fx` pair axis did. **Meet (`⊓`) is dual** (asset-currency §2.5 precedent): on the flat tag-axis it yields the axis-⊥ (`[ErrDim]`-class in a demanding position) and does **not** pass the sealed L1 scalar-incomparability correction (which governs incomparable *kinds*, `dir⊓signal=lit`, not the tag components of one kind), so `meas[m] ⊓ meas[ft]` is the axis bottom, never `lit`.
- **The sibling `num` annotation — `metric[id]` (compute §10 Q7) — and the tag ceiling.** `num`
  may carry at most **{representation, `metric[id]`, `meas[u]`}** — the per-kind three-tag
  ceiling of asset-currency §2, restated for `num`. The two annotations are **orthogonal and may
  coexist** (a weather feed is `metric[temp-paris]` *and* `meas[°C·point]`); every rule below
  applies **per-axis**: `±`/compare gate on **both** identities; `⊔` widens **each axis
  independently** toward its bare top; `÷` drops `metric` (→ its ratio behavior) while `meas`
  composes exponent maps. Both axes land as §3.2.8 A-rules, each governed.
- **Algebra (linear regime; §4 refines the affine bit):**
  - `±` requires **identical tags on every axis** — `meas[m] + meas[ft]` = `[ErrDim]`-class
    error (the whole point); `meas[m] + num(bare)` = error too (an untagged operand must be
    tagged, or the tagged one explicitly stripped via `meas.value` (`valueIn` on an affine point), §3) — **except a `lit`**, which **adopts the tag** of its operand (the sealed `lit±x→x` edge, applied to the axis: `meas[m] + 10 → meas[m]`; on affine, the `lit`'s bit is a **PINNED table** (a decree refining the sealed `lit±x→x` edge to the bit — NOT derivable from well-formedness, since several cells admit two well-formed readings under the `[Add]`/Σλ edges): the `lit` reads **delta** in EVERY `±` with an affine operand, both operand orders (`point ± lit` → point — `tempC(20) + 5 → tempC(25)`, `tempC(20) − 5 → tempC(15)` ; `delta ± lit` → delta ; `lit + point` → point ; `lit ± delta` → delta — `50 − tempCDelta(10) → tempCDelta(40)`) — with ONE exception, **`lit − point`**, where the delta reading is ill-formed (`delta − point` is no `[Add]` edge) and the `lit` reads **point** → a delta (`50 − tempC(20)` = a 30-degree delta); a `lit` compared to a point adopts that point's scale, `tempC(20) < 25`). This is the **A9
    identity-gate discipline** (`±` exige `(B,Q)` identiques) — *not* the `fx` `±` (which drops
    its pair annotation even same-pair): structurally fx-precedent, operationally A9-precedent.
  - **Comparisons gate like `±`** — `[CmpOrd]`/`[CmpEq]` require identical tags (unit map AND
    `point|delta` bit): `meas[m] < meas[ft]` = error + quick-fix `toUnit` (the sealed A9 rule that `[CmpEq]`, `[CmpOrd]` **and** `[Affine]` gate on tag identity, §3.2.3). Safety therefore
    never rests on the `⊔`-widening path.
  - `× / ÷` **compose exponent maps** — `meas[m] × meas[m] → meas[m²]`,
    `meas[m] ÷ duration → meas[m·s⁻¹]` (see the time edges below). **The cross-symbol collision rule:** when composition brings together two DIFFERENT symbols of ONE family (either side of the fraction bar, any powers), they **unify to the family's canonical FORM** (the canonical symbol — or, for derived-unit symbols, the composite canonical their family declares: `meas[L] ÷ meas[m³] → ratio` ×1/1000) — each exact pinned rational (the slope for an affine symbol) **folded into the value deterministically, the same fold `toUnit` uses** — so `meas[km] × meas[m] → meas[m²]` (value ×1000, exact) and cancellation is **total**: `meas[km] ÷ meas[m] → ratio` (value ×1000 — the true ratio), never a stranded `meas[km·m⁻¹]`-class tag; same-symbol maps compose directly (no fold); time symbols keep their stronger UNCONDITIONAL `h`/`min` → `s` normalization (the time edges below — their canonicalized family-power test is this same machinery). **Full cancellation yields
    `ratio`** (`meas[m] ÷ meas[m] → ratio` — the centered-1 multiplicative dimensionless, exactly
    `price÷price→ratio` and `metric[A]÷metric[B]→ratio`; never bare `num`). A **dimensionless co-operand** (`ratio`/`osc`/bare `num`/`lit`) contributes the **empty unit-map**, so `meas[u] ×/÷ dimensionless → meas[u]` — the magnitude scales, the tag rides through (the sealed `D×ratio→D` precedent, applied to the axis), never widened to bare `num` (on an affine **point** operand this generic rule is PRE-EMPTED by the §4 point-product dispatch — a point never scales silently).
  - **Mixed products with dimensional kinds are an EXPLICIT wall** — the sealed algebra makes
    `D × dimensionless` legal (`D×ratio→D`, A2 group law), so the wall cannot be left implicit:
    **`D ×/÷ meas[u]` and `meas[u] ×/÷ D` (u non-empty, `D` a NON-`duration` dimensional kind) = `[ErrDim]`, its own enumerated edge — symmetric in both operand orders; `duration` is carved out (the time edges below own it, dispatched on the inferred kind **and the `machine` representation tag** BEFORE this generic wall, the sealed fx-edge precedent)** — the annotation
    never rides onto a dimensional kind and is never silently stripped (strip explicitly via
    `meas.value` if the scalar is what you mean). `D ×/÷ bare num` is untouched (sealed).
  - **The time edges (the A10 bridge, both directions) — keyed on the `machine` representation TAG, never the bare kind:** A10 makes `period` the *same* `vec(T)` tagged `calendar` (DST-aware — **no fixed second count**), so only a **`machine`-tagged `duration`** enters `×`/`÷` as the
    exact `{s:1}` leg — `meas[u] ÷ duration → meas[u·s⁻¹]` (distance ÷ time = speed) and
    `meas[u·s⁻¹] × duration → meas[u]` (speed × time = distance), factors exact (ns→s rational). A **`calendar`-tagged `period`** in `meas` `×`/`÷` = **`[ErrDim]`** + quick-fix (materialize the exact machine `duration` explicitly — A10's calendar arithmetic at a named instant) ; the bridge's net-`{s:+1}` result is likewise the **machine** `duration`. **Time components canonicalize to `s`** — `h`/`min` are catalogue symbols with exact factors (`h = 3600 s`, `min = 60 s`), so every time power normalizes to `s` before netting: `meas[km·h⁻¹] × duration → meas[km]` and `meas[km] ÷ meas[km·h⁻¹] → duration` compose correctly (the net-pure-time test reads the **canonicalized family-power map** — every symbol reduced to its family's canonical unit, so a same-family ratio like `km·m⁻¹` collapses to dimensionless and only a net `{s:+1}` survives, never a stranded `h`/`min` or `km·m⁻¹`). **The canonicalization folds are VALUE-exact**: each symbol's exact pinned rational multiplies the value deterministically at composition — the same fold `toUnit` uses — so `meas[km] ÷ meas[km·h⁻¹] → duration` carries the ×3600 exactly before the ns quantize (byte-exact, golden §7).
    Conversely, **an op whose RESULT map nets to pure time `{s:+1}` returns `duration` itself**
    — `meas[m] ÷ meas[m·s⁻¹] → duration` (the ETA case; the `f64` value quantizes to `duration`'s int64-ns backing by the A11 half-even rounding, out-of-range → `na` + diagnostic per A10) — the op *is* the bridge (the fx
    precedent of annotation edges producing another kind); a net pure-time power ≠ +1 (`s²`,
    `s⁻¹` alone) = `[ErrDim]`. So a standalone time measure is **algebraically unreachable**,
    not just constructor-forbidden — the second-home wall is closed at every entrance.
  - `⊔` (branch join) of **different** tags widens to the bare top per-axis (annotation dropped
    — the flat-axis behavior of the `fx` pair joining to bare `ratio`); `±`/compare still gate,
    so the join is never a safety valve. **One carve-out: a join that would widen away an affine
    POINT bit** (`meas[°C·point] ⊔ num`, `tempC ⊔ tempF`) **= `[ErrDim]`-class at the join** (the
    `[ErrRepr]`-join precedent for representation tags, lang §3.2.2 — never a silent
    scale-ambiguous bare number; quick-fix `valueIn` in the point branch); deltas and linear
    units keep the silent per-axis widening.
  - `sqrt/pow` halve/scale the exponent map (mirrors the dimensional rule) — **the scaled map must stay integer-exponent**: a result with a fractional power (`sqrt(meas[°C³])` → °C^3/2) = `[ErrDim]` (the §2 tag grammar has no fractional exponents; quick-fix: exit via `meas.value`/`valueIn` first). **`pow` obeys the SAME operand discipline as `×/÷`** (`pow(x, n)` is an iterated product, never a bypass): an affine POINT operand = `[ErrDim]` exactly like `tempC(20) × tempC(20)` (the §4 point dispatch — only deltas and the offset-0 canonical K enter: `pow(tempCDelta(3), 2) → meas[°C²]` fine, `pow(tempK(300), 2) → meas[K²]` K-linear); transcendentals
    require the fully bare (empty-unit-map) form — `log(meas[m])` = **error** (a `math.*` [Sub]-carve-out: the transcendental gate does NOT admit a tagged `meas[u]` by subsumption; you must `meas.value`/fully-cancel first), `log(meas[m] ÷ meas[m])` fine.
  - **`[CallPoly]` pass-through** — `meas[u] ≤ num ≤ quantity` (the subsumption to bare `num` is **≤lossy — a WARN + `meas.value` quick-fix, never the `fx→ratio` silent ≤safe coercion**, so a bare-`num` site never strips the unit silently; an affine **point** is EXCLUDED from the tier — a bare-`num` site is scale-ambiguous for it, exactly the point-strip rationale, so `meas[°C·point] ≤ num` = `[ErrDim]`, quick-fix `valueIn` — an exclusion on the annotation-DROP edge only: the α-gate admission below runs on the DIMENSION axis (`num ≤ quantity`) per-axis, the A9 `price[B,Q]` pattern, so points stay admissible in synthesis), so the `α ≤ quantity` gate
    admits it **in synthesis mode, where the tag is PRESERVED on `ρ(α)`** (no coercion), and **kind-preserving families carry the annotation through** (`ρ(α)` instantiated
    at `meas[u]`) — the exact behavior settled for the sibling `metric[id]` (compute §10 Q7): **pinned-output families (`roc`/`returns` → `osc`) do not
    carry the tag** (their return kind is not `α`); `zscore` likewise drops it, but via **full-cancellation → `ratio`** (`(x−sma)/stdev`, compute §10 Q7 — not a pinned output), and — **this plan's own §4 rule, not Q7's** — **difference families (`change` → `δ(α)`, master §3.2.9 E `ρ=δ`) map the affine bit point→delta** (§4 — a correctness feature, not a loss).
- **Finance wall:** the dimensional kinds (`price/level/volume/pv/…`) never carry `meas[u]` —
  on `±` the sealed dims-≠ rule already errors, and on `×`/`÷` the **explicit mixed-product
  edge above** closes what the group law would otherwise admit. `money[Q]` is A9's business,
  duration values are A10's, angles are `@deg|@rad` — no second home anywhere, each wall now an
  enumerated edge rather than a slogan.

## 3. Conversion — explicit, exact, pinned

- **`toUnit(x: meas[u], target) -> meas[u']`** — the only conversion verb; compile-checked
  same-family (per symbol), factor = product of **exact pinned rationals**, result
  representation follows the operand (`f64` default; `decimal` operands convert exactly or
  demand an explicit re-quantize, A11 discipline). Cross-family `toUnit` = `[ErrArg]`; no
  implicit conversion anywhere.
- **Ergonomics = the IDE quick-fix, not implicit coercion** (the USDT-peg precedent,
  `DESIGN-flux-asset-dynamic.md §3`): `meas[m] + meas[ft]` errors with a one-click quick-fix
  inserting the explicit `toUnit(_, m)` — automatic-feeling authoring, explicit code, no silent
  precision surprise. (Why not uom-style canonical normalization at construction: canonical-K storage surfaces representation noise on the **odd-factor (`5/9`) scales** — e.g. `77 °F`
  normalized through K and re-formatted to °C yields `25.000000000000057` — at odds with the
  exactness culture of A11; see §8.)
- **Exit boundary (to bare numbers, one verb per axis):** `meas.value(x: meas[u]) -> num` — the
  explicit strip, faithful to the tag's unit (no hidden normalization); the one-call exit
  **`meas.valueIn(x, target)`** — **one primitive verb**: on linear units and deltas its semantics coincide with `meas.value(toUnit(x, target))` (the ≜ law an implementation may exploit — not a prelude-`def` status, the verb is primitive on every branch); on an affine **point** it is the **named-scale exit itself** (`target` names the scale in the call, so the ambiguity the point-strip `[ErrArg]` exists to block is absent by construction — a desugar through `meas.value` would be circular, `toUnit` being point-preserving and `meas.value` staying `[ErrArg]` on ANY point)
  — the API shape forces naming the unit at the exit (strip-without-convert is the historic bug
  class). Representation then composes on the A11 axis: `toDecimal(meas.valueIn(x, mL), 0)`
  yields an exact integer `decimal(0)` (i128-backed by default; declare the destination
  `long ≡ decimal(18,0)` where the i64 backing is wanted — A11's precision form). `point|delta`
  note: `meas.value` on an affine **point** demands the target scale via `valueIn` (a bare
  point-strip would be scale-ambiguous — `[ErrArg]` with the quick-fix); deltas and linear units
  strip directly.
- **Catalogue v1 (closed, additive later):** SI base + prefixes (length m, mass g, data B with
  binary/decimal prefixes; area/volume arise from the algebra — m², m³ — plus the derived-unit
  symbols `L` = 1/1000 m³ with SI prefixes mL/cL/dL, and `ha` = 10⁴ m²; speeds/rates derived —
  time symbols `s`/`min`/`h` as rate components only, §2), imperial pack (in/ft/yd/mi, oz/lb,
  °F), screen px (family of its own, factor-free), temperature (§4). **Left to Q1 by-consumer**
  (deliberately): `gal` (the US/UK ambiguity — 3.785411784 L vs 4.54609 L — is a real footgun;
  if admitted, as two explicit symbols `gal(US)`/`gal(UK)`, never a bare `gal`), cups/tsp,
  acres, knots, calories. Symbol catalogue is **pinned + versioned**; a new symbol/version = a
  build-hash change, never drift.
- **Construction:** `unit.m(5)`, `unit.km(1.2)`, … (prelude `def`s over one host table); codecs
  may declare a unit on a decoded field (schema-directed, like kinds). **The `input` meta-head
  `unit:`** — `input(…, unit:"km")` — is **declared here as its own additive step** (the
  `currency:` precedent, asset-dynamic §2, followed in full): (i) the closed meta-head allowlist
  `{title, group, tooltip, inline, currency}` **gains `unit`** (semantic head, frozen `metaArg`
  grammar reused, 0 grammar); (ii) the `[Input]` typing rule maps the input's value kind to
  **`meas[u]`** for the named symbol; (iii) the symbol string is **compile-checked against the
  catalogue** (unknown symbol = `[ErrInput]`, the `quotesFor` membership-check mirror; any declared unit whose **canonicalized family-power map nets to pure time** (a bare `s`/`min`/`h`, or a composite like `km·km⁻¹·s` that reduces to `{s:+1}`) is rejected here too — rate-components-only, so `input(…, unit:"s")` or such a codec unit = `[ErrInput]`, never a standalone time `meas`, closing the wall at the construction entrances by the SAME predicate as the algebra; **the declared map is then canonicalized by the SAME collision rule as the algebra, §2** — same-family mixed symbols unify at decode with the exact value-fold (`unit:"km·m"` → `meas[m²]`, ×1000 on the decoded value), and a declared map that nets DIMENSIONLESS (`unit:"km·m⁻¹"`) = `[ErrInput]` (a dimensionless input is `ratio`/`osc` business — a stranded scaled-dimensionless `meas` must not exist at ANY entrance, matching full-cancellation → `ratio`)); (iv) **the affine bit at the entrances** — a bare affine-family symbol (`unit:"°C"`, a codec-declared `"°C"` field) constructs a **point** (a reading on the scale — the weather-feed case, §7 golden); the suffixed form **`"°C·delta"`** declares a **delta** (the explicit **`"°C·point"`** is legal-redundant ≡ bare `"°C"`); a `·point`/`·delta` token on a non-affine symbol or inside a composite bracket = `[ErrInput]` (composites are bitless, §4). **No
  literal suffixes in v1** (`5km` = possible later additive lexer token, the `1.50d` DEC
  precedent — not now, 0 grammar today). When admitted (§8 Q4; the **reserved (unratified) tokens `PX`/`RATE`, lang §4.1.5 open-question U3**), the **`PX` suffix desugars to THIS axis** — `5px ≜ unit.px(5) : meas[px]` — **superseding** the reserved `num@px` landing, so the pixel scalar keeps **one home** (this governed amendment owns the pixel measure), never a second. **`RATE` cannot land on this axis**: the token is a bare per-time scalar (`RATE=NUMBER "/" ("s"|"min")`, lang §4.1.1) whose only faithful `meas` image is a pure-time map (`{s:−1}`) — exactly what the wall above rejects at every entrance — so it stays at the master's reserved `num·T⁻¹` landing (U3, unratified), neither owned nor duplicated here (still one home: a *dimensioned* rate is written with its numerator family, `meas[m·s⁻¹]`).

## 4. Affine scales — the `point|delta` bit (temperature done right)

**The problem (why a factor is not enough):** °F = °C·9/5 + 32 is *affine*. A temperature
**point** converts with the offset (10 °C = 50 °F); a temperature **difference** converts with
the slope alone (Δ10 °C = Δ18 °F); and a **bare sum of points is scale-dependent** (20 °C + 30 °C
would be 154 °F under °F-addition but 122 °F under °C-addition — hence not a value but a type
error). The machinery reuses the sealed edges — `[Add]` for point±delta, `[Affine]` for
λ-combinations — **with the `[Affine]` escape hardened**: the sealed rule yields Σλ=1 → point,
Σλ=0 → delta, and *otherwise* `quantity`+WARN (a lossy but admissible kind); for the enumerated
affine families that "otherwise" has **no scale-independent reading at all**, so it hardens from
a warning into **`[ErrDim]`** — a deliberately stricter, separately enumerated edge, not a claim
that the language already errors here. The Σλ=1 case stays fully legal: **`(a + b) / 2`
(midpoint) and any affine combination `0.3·a + 0.7·b` of temperature points type as a point**
and convert correctly.

- **The v1 affine family is temperature `{K, °C, °F}`** — its offsets are *definitional*
  constants: K `(1, 0)` (canonical); °C `(1, 273.15 = 5463/20)`; °F `(5/9, 45967/180)` — all
  exact rationals. *(Gauge-vs-absolute pressure is **not** admitted as an affine family in v1:
  its offset is atmospheric pressure — a convention/local reference, not a definitional
  constant — see §8 Q7.)*
- The tag of an affine-family measure carries **`point` or `delta`**: `meas[°C·point]` /
  `meas[°C·delta]`. Constructors are dual: `unit.tempC(20)` → point, `unit.tempCDelta(5)` →
  delta. For **linear families the bit is degenerate** (point ≡ delta) and invisible.
- **Arithmetic — sealed edges + one hardening:** `point − point → delta` and
  `point ± delta → point` and `delta ± delta → delta` (the `[Add]` pt/vec edges, applied to the
  bit) · **λ-combinations of points: Σλ=1 → point** (midpoint/lerp legal, conversion-correct) ·
  **Σλ=0 → delta** (the sealed `[Affine]` Σλ=0 leg — a zero-sum anomaly `a − (b+c)/2` is a scale-independent delta) · **any OTHER weighting (Σλ∉{0,1}), the bare `point + point` included, → `[ErrDim]`** (the hardened
  `[Affine]` escape) · `× / ÷` on affine **points** → error (only deltas, or the offset-0
  canonical K, participate in products — the ideal-gas-law rule) — **this point dispatch PRE-EMPTS the §2 dimensionless-co-operand rule** (dispatched on the inferred kind before the generics, the fx/duration precedent): `unit.tempK(300) × 2` is never a silent point ride-through but the K carve-out, landing 600 as **`meas[K·delta]`** via the re-entry rule below (re-point explicitly if the doubled absolute temperature is meant — numerically free), and `tempC(20) × 2` = `[ErrDim]` (quick-fix `valueIn`); a `delta` converts by its scale's **slope alone** (no offset) and composes like a linear unit, so a °C/°F **delta** DOES form composites — `meas[°C·delta] ÷ duration` → a cooling rate **`meas[°C·s⁻¹]`** (the canonical bracket form: inside a composite the affine symbol is **scale-only, bitless** — never a `·delta` token in the map), and `variance` of a °C series → the δ² map `meas[°C²]` — each converting by `slope`ⁿ. **Composite-exit re-entry rule (the bit at the way OUT):** an op whose result nets to a **standalone first-power affine symbol** re-enters the bit-mandatory world as **`delta`** — the only structurally sound reading (a composite remembers no bit, and no POINT ever survives entry: the K carve-out admits the offset-0 linear measure, not a point bit) : `sqrt(meas[°C²]) → meas[°C·delta]` (map by the §2 exponent-halving, **bit by this rule** — for `stdev` the per-entry δ-pin `stdev → δ(α)` of compute §3.5 states the same result ; the sqrt identity constrains only exponents, never the bit). **K** (offset 0) re-enters as `delta` too ; re-pointing is **numerically free and explicit** — `unit.tempK(meas.valueIn(x, K))`, the ideal-gas exit (one explicit call, never a silent point). **Affine points never enter products AS points** — the admitted affine operands are `delta`s and the offset-0 canonical K, whose standalone results re-enter as `delta` (above); this precedence holds at the time edges too — a point ÷ `duration` is refused as a point BEFORE the machine-`duration` carve-out (which admits only `delta`/K numerators), never a silently bit-dropped rate — so every affine-symbol composite is **delta-derived (or K-linear) → a LINEAR measure** (no offset, no point bit; `toUnit` applies `slope`ⁿ, the delta rule per exponent). A **point** tag therefore only ever appears standalone — `toUnit`'s offset chain never sees a composite.
- **Through the kernel families (the reducer route — no bypass):** the bit routes by each
  family's **sealed signature**, so most of the discipline is automatic: **difference & linear-spread families** (`change` → `δ(α)`, `stdev` → `δ(α)`)
  yield **delta** on the SAME unit map (unit-correct); **`variance` → `δ(α)²`** (the SQUARED map `meas[u²]`; `stdev` recovers the **map** `meas[u]` by the §2 exponent-halving ; its **delta bit** is the per-entry **δ-pin** `stdev → δ(α)`, compute §3.5 — never derived from the sqrt identity, which constrains only exponents) and **`covar` → `δ(α)·δ(β)`** (the cross-product `meas[u₁·u₂]` — `meas[u²]` only when both operands share the unit), both per the compute §3.5 pins; their **EW siblings `ewmVar`/`ewmStd`/`ewmCov`** (the RiskMetrics family, lang §4.6.3) take the **same δ-pins BY THIS PLAN** — an extension consistent with compute §3.5, which pins the WINDOWED family (`stdev`/`variance`/`covar`) but never the EW names; **pinned-output families** (`roc`/`returns` → `osc` — the α-gate ADMITS the tagged input on **linear units and deltas**, but an affine **POINT is EXCLUDED = `[ErrDim]`**: `roc`/`returns` divide by the level (`(x−x_lag)/x_lag`), reading the scale's arbitrary zero exactly like `abs`/`sign` below, so the dimensionless `osc` would be silently **scale-dependent** — °C and °F disagree — quick-fix: take the `change`/delta first, or `valueIn`; the return kind is not `α`) do NOT carry the tag out (the pinned-output caveat, like `metric[id]`) ; **price/OHLC-pinned families** (`momentum`/`dpo` → `level` « price−price », `atr` — sealed catalogue signatures, **not α-typed at all**) never see a `meas[u]` input (inadmissible, quick-fix → their α-typed siblings `change`/`stdev`); **order/selection families**
  (`highest/lowest/min/max/first/last/valuewhen`) preserve **point** (invariant under the
  increasing affine map); **the dimension-preserving `math.*` punctuals split by what they read** (lang §4.6.3 pins them dimension-preserving; the bit refines): **`abs`/`sign` on an affine POINT = `[ErrDim]`** (they read the scale's arbitrary zero — `sign` flips between °C and °F on (−17.8 °C, 0 °C); quick-fix: take the delta first, or `valueIn`), while on **deltas they are legal** (a positive slope commutes with both); **`floor`/`ceil`/`round` are legal on points and deltas alike** — an explicit in-scale quantization faithful to the tag's named unit (quantize-then-convert ≠ convert-then-quantize, the A11 explicit-requantize culture — the same status they have on linear units); **`clamp` rides the `[CmpOrd]` gate** (bounds must carry the identical tag — then order-invariant, legal on points like `min`/`max`); **Σλ=1 families** (`sma`/`ema`/`wma`/`mean`) preserve **point** (a
  mean of temperatures is legitimate and converts correctly). The **one hardening**:
  **free-weight sums (the `sum`/`cum`-class — `sum`, `cum`, `cumSince`) on affine POINTS = `[ErrDim]`** (quick-fix: sum the
  deltas, or take the mean) — otherwise the reducer would reconstruct the very Σλ=n sum the
  syntactic rule outlaws. This per-family classification is **finite (the catalogue) and
  enumerated** (§7), with goldens.
- **`toUnit` is dual by the bit:** on a **point** it applies the affine map (`x·slope + offset`
  chain through canonical); on a **delta** the slope alone. So: `toUnit(tempC(10), F) = 50 °F`
  and `toUnit(tempCDelta(10), F) = 18 °F` — both correct, both explicit, the bug *untypable*.
  **°C, °F and K are all first-class; none is removed** — the bit is what makes supporting all
  three *sound*.

## 5. Nonlinear scales — functions, not conversions

dB/dBm (with the 10·log power vs 20·log amplitude split), pH, apparent magnitude: no factor or
affine map relates them to their linear counterpart. They are **excluded from `toUnit` by
construction** and provided as explicit pure `def`s over det-math:
`db.fromPowerRatio(r)` / `db.toPowerRatio(x)` / `db.fromAmpRatio` / `db.toAmpRatio` ·
`chem.pH(h)` / `chem.hFromPH(p)`. Their operands/results are bare `num`/`ratio` — the author
names the transform, the type system never pretends a log scale is a unit.

## 6. Display & formatting

`fmt.meas(x, locale?)` — introduced **by this plan** — renders value + pinned unit symbol (SI
spacing rules); its locale variants ride the CLDR machinery of `DESIGN-flux-i18n.md` (which is
the *locale home*, not the source of this routine). Axis/legend labeling reads the tag (the
display §6.5 instrument-identity precedent, extended to `meas[u]`); mixed-tag aggregation on one axis
surfaces a "mixed units" warning — the **axis-level** analogue of `money[⊤quote]`, not a single-value type state (a tag-widening `⊔` drops to bare `num`/`[ErrDim]` per §2, so there is no `⊤meas` value to detect; the warning lives at the pane, not in the type).

## 7. Constraints & additivity (the governed-amendment ledger)

- **0 generator** — the dimensional group is untouched; **0 sort** — an annotation axis on `num`
  (flat, top = bare `num`), finite by family; **0 grammar** (constructors + the declared
  meta-head allowlist extension, §3); **0 arrow**.
- **The COMPLETE enumerated-edge list** (each entering the §4.6.4 verification layer like the fx
  edges did): the `±` identity gate · the **`[CmpOrd]`/`[CmpEq]` identity gates** · `×/÷`
  exponent composition + the **cross-symbol family-collision unification** (different symbols of one family unify to the family canonical, exact factors value-folded — cancellation total) + **full-cancellation → `ratio`** · the **mixed dimensional product wall** (symmetric — `D ×/÷ meas[u]` AND `meas[u] ×/÷ D`, `D` non-`duration` → `[ErrDim]`) · the **time edges** (`×/÷` **machine**-tagged `duration` only — `calendar` `period` → `[ErrDim]` ; net-pure-time → **machine** `duration`
  / `[ErrDim]`) · `⊔` per-axis widening (join ; the affine-POINT carve-out — a bit-dropping join = `[ErrDim]`-class) · the **dual `⊓` meet** (axis-⊥, L1-excluded) · the **dimensionless-co-operand rule** (`meas[u] ×/÷ ratio/osc/num/lit → meas[u]` ; pre-empted by the §4 point dispatch on an affine point) · the **`lit` tag-adoption** on `±`/compare (the PINNED lit-bit table — delta-default, `lit − point` exception, both operand orders) · the **`h`/`min` → `s` time-canonicalization** · `sqrt/pow` map scaling (integer-exponent result demanded — fractional → `[ErrDim]` ; `pow` under the SAME point-operand dispatch as `×/÷`) · the **transcendental bare-form [Sub]-carve-out** (`log(meas[u≠∅])` → error) · `[CallPoly]` pass-through (**≤lossy `meas[u] ≤ num`**, affine points EXCLUDED → `[ErrDim]`; tag preserved in synthesis)
  (with the pinned-output and `δ(α)` caveats) · the **hardened `[Affine]` escape** · the **`[Add]` point|delta bit edges** (`point−point→delta`, `point±delta→point`, `delta±delta→delta`) · the **`×/÷`-on-affine-points refusal** (only `delta`s/offset-0 K participate — the resulting composite is delta-derived/K-linear, converting by `slope`ⁿ) · the **composite-exit re-entry rule** (a standalone first-power affine symbol out of a composite = **`delta`** ; K re-points explicitly) · the
  **per-family affine routing** incl. the `sum`-on-points hardening, the `abs`/`sign`-on-points `[ErrDim]` (deltas legal), the `roc`/`returns`-on-points `[ErrDim]` (they divide by the level — the same arbitrary-zero rationale; linear/delta legal → `osc`) + `floor`/`ceil`/`round` in-scale quantization + `clamp` on the `[CmpOrd]` gate, and the **EW δ-pins** (`ewmVar → δ(α)²` · `ewmStd → δ(α)` · `ewmCov → δ(α)·δ(β)` — this plan's own extension, §4) · **`toUnit`** same-family
  gate / cross-family `[ErrArg]` · **`meas.value`/`meas.valueIn`** (the latter = the named-scale exit, **primitive on affine points**, §3) + the affine point-strip
  `[ErrArg]` · the **construction-entrance checks** (catalogue membership `[ErrInput]` + the pure-time AND dimensionless-net rejections + the decode-time collision canonicalization at `unit:`/codec — the same predicates/folds as the algebra ; bare affine symbol = **point**, `"·delta"` declares delta, `"·point"` legal-redundant, misplaced bit tokens `[ErrInput]`, §3) · the **`metric[id]` coexistence rules** (per-axis gating/widening, ceiling ≤ 3
  tags on `num`).
- **Goldens:** conversion exactness (rationals) · point/delta conversion duality ·
  midpoint-Σλ=1 legality · Σλ=0→delta legality · `±`-gate rejection (`meas[m] + meas[ft]`) · full-cancellation→`ratio` · cross-symbol collision (`meas[km] ÷ meas[m] → ratio`, value ×1000 exact) · dimensionless-co-operand preservation (`meas[m] × ratio → meas[m]`) · `lit` tag-adoption (the pinned table, both orders — `lit − point` → delta ; `lit − delta` → delta, `50 − tempCDelta(10)`) · `h`/`min`→`s` canonicalization · symmetric mixed-wall rejection (both orders) · `×/÷`-on-affine-points rejection · transcendental rejection (`log(meas[m])`) · affine point-strip `[ErrArg]` · variance→`δ(α)²` · covar→`δ(α)·δ(β)` (cross-unit `meas[m·kg]`) · slopeⁿ composite conversion (`toUnit` on `meas[°C²]` = ×(9/5)² = 81/25) · composite-exit re-entry (`sqrt(meas[°C²]) → meas[°C·delta]`) · sqrt fractional-power rejection (`sqrt(meas[°C³])`) · pow-on-point rejection (`pow(tempC(20), 2)` — vs `pow(tempCDelta(3), 2) → meas[°C²]`, legal) · the K-point dispatch (`unit.tempK(300) × 2 → meas[K·delta]`) · point-at-bare-`num` rejection (the ≤lossy point exclusion) · point-bit join rejection (`meas[°C·point] ⊔ num` → `[ErrDim]`-class) · sign-on-point rejection (`sign(meas[°C·point])` — vs `abs` on a delta, legal) · the EW pin (`ewmStd → δ(α)`) · the affine entrance bit (`unit:"°C"` → point ; `unit:"°C·delta"` → delta ; `unit:"m·delta"` → `[ErrInput]`) · entrance collision canonicalization (`unit:"km·m"` → `meas[m²]` ×1000 ; `unit:"km·m⁻¹"` → `[ErrInput]`) · K re-point exit (`unit.tempK(meas.valueIn(x, K))`) · calendar-`period`-in-product rejection · input/codec pure-time COMPOSITE rejection (`unit:"km·km⁻¹·s"` → `[ErrInput]`) · `valueIn` point exit (`meas.valueIn(tempC(10), F) = 50`) · momentum/atr inadmissibility (vs `change` delta-carry) · bare-sum rejection · `sum`-on-points rejection vs `sma`-on-points
  acceptance · `change`/`stdev` point→delta · cross-family `toUnit` rejection · comparison-gate
  rejection (`meas[m] < meas[ft]`) · the ETA bridge
  (`meas[m] ÷ meas[m·s⁻¹] → duration`, byte-exact) · the factor≠1 bridge (`meas[km] ÷ meas[km·h⁻¹] → duration`, ×3600 exact) · the net-pure-time algebra rejection (`meas[m] ÷ meas[m·s⁻²]` nets `{s:2}` → `[ErrDim]`) · `[CallPoly]` tag carry (`ema`) and
  non-carry (`roc`) · roc/returns-on-point rejection (`roc(meas[°C·point])` → `[ErrDim]`, vs `roc` on a linear/delta series → `osc`) · the weather-feed coexistence (`metric[id]` + `meas[°C·point]`) ·
  `⊔`-widening.
- Conversion tables + symbol catalogue = **pinned + versioned**, joining lang §8.1①.
- This is **one of the two governed kind amendments of the generalist program** — the other
  being `metric[id]` (compute §10 Q7) — both landing in `DESIGN-flux-lang.md §3.2.8` as A-rules
  at integration time (the `Universe`/C31 sign-off class), each under its own owner sign-off.

## 8. Open questions

1. Exact v1 symbol catalogue cut — **settled (U-D1.e, 2026-07-25): the proposed cut IS the cut;
   nothing is added.** The shipped catalogue is exactly what §3 proposed — length
   (`mm/cm/dm/m/km` + `in`(code `inch`)`/ft/yd/mi`), area `ha`, volume `L/dL/cL/mL`, mass
   (`mg/g/kg` + `oz/lb`), data (`B` with **both** decimal `KB…TB` and binary `KiB…TiB`
   prefixes), screen `px`, time rate-components `s/min/h` (no standalone constructor, §2),
   temperature `K/°C/°F` with their point+delta constructors. **Every deferred candidate was
   re-checked against the "earns its place by a named consumer" rule and NONE has one**: a
   repo-wide search for `gal`/`cup`/`tsp`/`acre`/`knot`/`calorie` returns no consumer in `src/`
   or `docs/` (only CSS class-name false positives). The platform roadmap — trading, then an
   office suite, a drawing editor, a 3D editor (`CLAUDE.md`) — needs `px`, length and area,
   all already shipped. `gal` in particular stays OUT on its own merits: the US/UK ambiguity
   (3.785411784 L vs 4.54609 L) is the footgun §3 names, and admitting it speculatively would
   ship exactly the silent-precision surprise this plan exists to prevent. Re-opening is
   **additive and cheap** (a pinned symbol + its exact rational, `units.ts` being the SSOT) and
   is gated on one thing: a named consumer.
2. `delta`-only symbols (e.g. `ppm`) — **settled (owner ruling 2026-07-25): they stay on
   `ratio`/`osc`; no dimensionless symbol ever joins the catalogue.** This is not a preference
   but a STRUCTURAL consequence: §2 makes full-cancellation → `ratio` and rejects a
   dimensionless-net declared map at **every** construction entrance (`[ErrInput]`) precisely so
   that "a stranded scaled-dimensionless `meas` must not exist at ANY entrance". `meas[ppm]` IS
   that object — admitting it would punch a hole in a rule that is currently TOTAL, enumerated
   in §7 and mutation-pinned. The SOTA agrees: the **BIPM** states ppm/ppb/% are *not units*
   (and flags the 10⁹/10¹² "billion" ambiguity); UCUM and mp-units treat them as dimensionless
   with a factor. **The legitimate need is PRESENTATION, and it is served there**: if a named
   consumer appears, add a pinned `fmt.ppm` to the closed fmt catalogue (the U-D1.d machinery —
   value × 10⁶ + the symbol), never a unit symbol. 0 sort, 0 grammar, and structurally incapable
   of stranding a dimensionless measure.
3. Time symbols — **settled** (§2/§3): rate-components only, no standalone constructor, and the
   pure-time bridge makes a stranded time measure algebraically unreachable (durations = A10).
4. Literal suffixes (`5km`) — **CLOSED (owner ruling 2026-07-25), re-openable only on a
   falsifiable trigger.** The SOTA runs AGAINST the intuition here: **mp-units RETREATED** from
   literal suffixes — its `5_q_km` UDLs are deprecated in favour of unit *expressions*, because
   UDLs multiply the API surface by the number of units, interact badly with generic code, and
   buy no better diagnostics; `uom` (Rust) never had them. F# gets away with `5.0<km>` only
   because it owns a DEDICATED syntax slot — which we do not. Cost side: a lexer token is the
   most expensive change in this program (it spends A14's headline **0-grammar** property, and
   drags the formatter, semantic tokens, completions and the closed-pack lint surface with it).
   Benefit side: `unit.km(1.2)` exists, is IDE-completable, and the "IDE ergonomics evidence"
   this question was gated on **has never materialised**. A further smell: the token family is
   already asymmetric (`PX` would land here, `RATE` cannot — §3). **Re-open only if BOTH hold:**
   (i) an authoring corpus shows the `unit.*(…)` ceremony to be a *measured* friction, and
   (ii) the token is proven to add 0 new lexical ambiguity against the DEC (`1.50d`) precedent.
   `PX`/`RATE` keep their reserved-but-unratified status meanwhile.
5. Opt-in **auto-normalizing construction** (uom-style family-canonical storage) — **REJECTED,
   permanently (owner ruling 2026-07-25).** Not deferred: refused. The SOTA split has a precise
   cause — `uom`/Boost.Units normalize because they target f64 physics where 1e-15 is
   irrelevant; **mp-units refuses because it targets exactness**. This codebase is the mp-units
   case without ambiguity (determinism firewall, byte-reproducible goldens, BigInt-exact
   rationals and a FUSED fold adopted precisely so I7 byte-identity is free). The datum already
   on record decides it: `77 °F` through canonical K back to °C = `25.000000000000057` — under a
   byte-identity regime that is not cosmetic noise, **it changes golden bytes**. And "opt-in" is
   the trap, not the mitigation: two storage representations for ONE kind fork every golden,
   every probe, and the interp ≡ wasm byte-identity claim — a firewall hazard, not an ergonomics
   knob. The ergonomics it aimed at are already served by the `toUnit` quick-fix (the USDT-peg
   precedent, §3). *(Correcting this question's own last line: the §2 algebra does not block it —
   the **firewall** does.)*
6. Design A (physical dimension **generators** joining `{P,V,T,I,rad}`) — **deferred on a NAMED
   PRODUCT trigger (owner ruling 2026-07-25); the only question left open in §8.** It stays a
   possible later governed extension whose only unique deliverable is named physical composite
   leaves in the spine (force/energy as first-class plottable kinds). **A14 is its PREREQUISITE,
   not its competitor** — generators alone cannot distinguish m from ft, so Design A reuses this
   plan verbatim as its scale layer; shipping A14 first has therefore *lowered* Design A's cost,
   a non-obvious asset worth keeping on the record. Against that: adding a generator to the
   dimensional keystone is the most invasive change available (lattice, dim table, `dimLabel`,
   the §3.2.6 presentation table, the A9 tag interaction, and every enumerated edge of §7) —
   A14 was built "**0 generator**" precisely to avoid it. **Trigger (product, not technical):**
   a SHIPPED app whose primary series are physical composites (force / energy / power) that must
   share an axis and be dimension-checked. The roadmap through the 3D editor (trading → office
   suite → drawing → 3D) wants lengths and angles — already delivered. Not before.
   **The bar is now HIGHER, deliberately (2026-07-25).** The demand behind Design A is usually
   "let physics read well", and that is served *without* touching the keystone: composite
   physics already types and converts exactly, and a **display-only SI derived-name table**
   (`MEAS_COMPOSITE_NAMES`, units.ts) renders `N`/`J`/`W`/`Pa` on the axis, the a11y descriptor
   and `fmt.meas` — 0 symbol, 0 sort, 0 algebra (as-built:
   [`HANDOFF-flux-units-asbuilt.md`](HANDOFF-flux-units-asbuilt.md) §5). What Design A still
   uniquely offers is narrow: dimensional inference over *untagged* numbers, and dim-lattice
   participation for physical kinds. Weigh the trigger against **that** remainder, not against
   legibility — which is already paid for.
7. **Gauge-vs-absolute pressure** — **settled (owner ruling 2026-07-25): the §5 route (plain
   `def`s). It is NOT an affine family, in v1 or later.** The decisive distinction, now drawn to
   its conclusion: 273.15 is **definitional**; 101325 Pa is a **convention**; site pressure is a
   **runtime datum**. A tag axis can carry a definitional constant safely; it cannot carry a
   runtime datum without smuggling DATA into a TYPE. mp-units models exactly this and confirms
   the shape: absolute-vs-gauge is not a unit but a `quantity_point` with an explicitly **named
   origin**. A14's affine bit is `point|delta` — family-pinned and finite, with **no
   origin-identity component** — so gauge pressure needs a strictly LARGER mechanism than this
   plan has. Option 1 (pinned conventional offset) is refused outright: it lies silently
   whenever the site is not at standard atmosphere, the exact "no silent precision surprise"
   violation this plan exists to prevent. **So: pressure conversions live in explicit `def`s
   over det-math (§5, the dB/pH treatment — "the author names the transform").** The ONLY
   admissible future upgrade is option 2 — an explicit reference-pressure parameter — and it
   would be a governed amendment introducing named origins, never a symbol added to the
   catalogue. Consumer test (the Q1 rule): no pressure consumer exists in the repo.

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
