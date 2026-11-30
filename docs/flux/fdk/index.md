# The FDK — the Flux Development Kit

The **FDK** is everything you program against: the standard prelude, the pinned routines, the
pillar APIs, and the capability catalogue. It is the difference between "a language" and "a
platform you can build a product on".

Two properties run through all of it, and they are the reason the FDK looks the way it does:

- **Complete but bounded, not Turing-general.** There is no `filter` that shrinks a list, no
  regular-expression engine, no unbounded queue, no ambient I/O. Every one of those was left out
  because it would break totality, determinism, or the sandbox — and for every one of them there
  is a bounded replacement that does the real work a program needs.
- **Everything is pinned.** Where an implementation could differ between two engines — a
  transcendental, a decimal division, a Unicode case fold, a calendar addition, a random draw, a
  sort with absent values — the FDK carries **one routine**, shared by the interpreter, the
  compiled module and the server. Not "the same algorithm". The same code.

## The prelude

In v1 the prelude is **flat** — every function is in scope, and the method-style chain does the
rest:

```flux
plot close.roc(10).ema(9)      // ≡ plot ema(roc(close, 10), 9)
```

After you type `close.`, the editor offers **only the functions whose first parameter accepts a
`price`**. The type system is the discovery mechanism, which is what makes a flat namespace of a
few hundred functions navigable rather than overwhelming.

Modules and qualified names (`mod.f`) exist, and they extend to **packages** — see
[packages](../internals/packages.md).

## The namespaces

| Namespace | What it covers |
|---|---|
| **`math.*`** | Dimensional arithmetic: `abs sign min max clamp floor ceil round` preserve the dimension; `sqrt` halves the exponents; `pow(x, n:lit)` scales them; `log exp sin cos tan atan atan2` **demand dimensionless input**. Every transcendental routes through the pinned library — never the platform's. |
| **`stat.*`** | `mean stdev variance skew kurtosis median percentile rank correl covar zscore linreg` + the exponentially-weighted family. Bounded window reducers; order statistics through the pinned `na`-ordering. |
| **`vec.*`** | `map fold scan zip sum avg product min max reverse take drop window` · `fill` · `range` · `setAt` · `where` / `mask` (length-preserving) · `sortBy` / `topK` · `count any all`. **No `filter`, no `flatMap`** — a data-dependent length would break totality. |
| **`decimal.*`** | Exact fixed-point: `div round` (division names its target scale, half-even; `round` quantizes to a scale), with bare `toDecimal` / `toFloat` as the f64 bridge. `long ≡ decimal(18,0)`, `long128 ≡ decimal(38,0)`. |
| **`time.*`** | The calendar: `years months weeks days` (the only producers of a `period`), the accessors, epoch conversions, `in_session`, `barsPerYear`. `now()` is a **presentation** symbol — reading it from analysis is `[ErrFirewall]`. |
| **`str.*` / `fmt.*`** | Bounded text: `len slice startsWith endsWith contains indexOf split trim pad rep upper lower`; string interpolation; `fmt.num/price/pct/time` through **one canonical formatter**. **No regular expressions** — see [text](text.md) for what replaces them. |
| **`ta.*`** | The indicator catalogue — over eighty kernels, each with a kind signature. |
| **`anim.* / sig.*`** | The CANVAS signal generators and combinators (`tween`, `spring`, `wave`, `noise`, `stagger`, `hold`…). Presentation-only, by the firewall. |
| **`enc.* / crypto.*`** | `base64 base32 hex` codecs; pinned hashes (`sha256`, `blake3`, …), a keyed MAC, and signature **verification** — a sandbox verifies, it never signs. |
| **`id.*`** | Deterministic identifiers: `uuidV4(seed)`, `uuidV7(t, seed)`, `nanoid`, `slug`. Seeded, never ambient entropy. |
| **`bits.*`** | Bitwise work as **named functions** (`band bor bxor bnot shl shr sar` · `popcount clz ctz rotl rotr`) on the machine word, plus a bounded byte buffer — the substrate for binary codecs. Named, never infix: `and`/`or`/`not` stay the sealed `signal` logic, and no new token enters the grammar. |
| **`geom.*`** | 2-D geometry for drawing tools and custom layout — screen-space by design. |
| **`coll.*`** | Ordering and collation combinators; see [collections](collections.md) and [i18n](i18n.md). |
| **`viz.*`** | Data → marks: scales, axes, legends, facets, statistical transforms. See [display](display.md). |

## The pillars

Each pillar is a full API with its own page:

| Pillar | One line |
|---|---|
| [compute](compute.md) | The columnar dataframe algebra, the numeric layer, and the domain libraries. |
| [collections](collections.md) | `Vec` / `Deque` / `Map` / `Set` / `Tree` — bounded, ordered, value-semantic. |
| [color](color.md) | The `color` kind, its constructors, perceptual interpolation, and the output channels. |
| [text](text.md) | Structured text, the editing protocol, segmentation, diff, search, validators. |
| [i18n](i18n.md) | Locales as values, message catalogues, plural and gender selection, collation, RTL. |
| [units](units.md) | `meas[u]` — general quantities, affine scales, exact conversions. |
| [net](net.md) | The network as a stream: five verbs, typed payloads, declared backpressure. |
| [display](display.md) | Scenes as values — a chart, a dashboard, a data-visualisation, a 3-D scene, a game — host-painted (scene graphics and text on WebGPU in 2-D and 3-D — text as SDF glyphs — Canvas2D for deterministic capture), styled by typed **style props**, never a CSS string; `viz.*`. |
| [host services](host-services.md) | Files, clipboard, notifications, auth, payments, media, print, fonts, embedding. |
| [server](server.md) | Headless applications, shared storage with tiered access, prerender. |
| [asset & currency](asset-currency.md) | **The flagship's domain layer, riding on top:** the instrument tag `(B, Q [, @v])`, `fx`, `money`, venues. |

Every entry above is general-purpose but the last. **Asset & currency** is the **flagship's
domain layer** — the market-specific identity (instrument tags, `fx`, `money`, venue and source
model) that rides on top of the language, named plainly as the flagship's fingerprint rather
than presented as a pillar co-equal with the others.

## The capability model

Nothing in the FDK reaches the outside world on its own. An effect is **inert data** the script
emits; the host — the only holder of the resource — executes it, and only if the capability was
**declared in the manifest and granted by the user**.

```flux
app reader {
  capabilities: [ net:fetch, storage:own, notify:send ]

  init(p)        = { unread: 0 }
  update(m, msg) = match msg {
                     Got(item) -> { model: m with { unread: m.unread + 1 },
                                    cmds:  [ Persist("inbox", item), Notify("new-item", item, Open) ] }
                     Open(hit) -> { model: m with { unread: 0 }, cmds: [] }
                   }
  view(m)        = col { text("unread: {m.unread}") }
  subs(m)        = [ OnFeed(Got) ]
}
```

Every effect in that body is a **request**, and each one is answerable to a line of the manifest:
`OnFeed` to `net:fetch`, `Persist` to `storage:own`, `Notify` to `notify:send`. Delete a line from
`capabilities:` and the corresponding `cmds` entry stops compiling.

Three properties make this more than a permission list:

- **A request for an ungranted capability is a compile error** (`[ErrCapDenied]`), not a runtime
  exception to be caught and retried.
- **A capability is never a value.** The script cannot hold one, store one, pass one, or
  re-delegate one. It holds a *request*.
- **A manifest aggregates transitively, with zero escalation.** If a package you depend on wants
  the network, that surfaces in **your** manifest, visible to whoever installs your app, before
  they install it — and it is still capped by what the user granted.

See [App plane](../reference/app-plane.md) for the catalogue and the trust tiers.

## Doc-as-data

Every function, kind, keyword and operator carries a **structured documentation record** — its
signature, its kinds, its parameters, its summary, its examples. One source, many renderings:

- the editor's hover card and its completion list,
- these pages,
- the error messages,
- the snippets.

They cannot drift apart, because they are the same data. And a completeness lint enforces the
rule that makes it stick: **every construct in the language has a documentation record and at
least one runnable example — and every example is a golden**. A documented function whose example
stops working turns a test red.

## Implementation status

The language core and its analysis-plane surface are implemented; the pillars are sealed designs
being built in a frozen order, collections first. Individual pages carry **Post-v1.** where a
feature's rollout follows v1, **Reserved.** where a seam is deliberately held open and inert, and
**Open decision.** where the design itself leaves a choice open. The overview table is in the
[README](../README.md#implementation-status).

## See also

- [Getting started](../book/03-getting-started.md) — the FDK as you first meet it.
- [Kinds](../reference/kinds.md) — the type system every namespace is built on.
- [App plane](../reference/app-plane.md) — capabilities, commands, subscriptions.
- [Cookbook](../guides/cookbook.md) — the FDK in working recipes.
- [Packages](../internals/packages.md) — modules, imports, and third-party libraries.
- [The editor](../guides/editor.md) — where doc-as-data is actually experienced.
