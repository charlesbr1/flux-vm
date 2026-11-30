# DESIGN — Flux : I18N / L10N (locale-aware text, message catalogues, collation, RTL) — ADDITIVE

> **Status: DESIGN/PLAN.** Opens the i18n seam the app plane reserved and gives it depth:
> pinned CLDR tables, MessageFormat 2.0 catalogues, locale-aware formatting/collation, RTL.
> Strictly **additive**: 0 lattice sort, 0 grammar symbol, 0 arrow. Determinism by the house
> trick — **pinned + versioned tables** joining the I7 set (the tz-DB/Unicode precedent), locale
> always an **explicit value, never ambient**. Companion docs: `DESIGN-flux-lang.md` (A10/A12,
> `fmt.*` §4.6.3), `DESIGN-flux-app-plane.md` §4 (reserved message-catalogue seam),
> `DESIGN-flux-display.md` §10.7 (display i18n), `DESIGN-flux-text.md` (segmentation/tokenizer).

## 1. Model — locale is a value; tables are pinned

- **`locale`** is an opaque string key (`"fr"`, `"en-GB"`) delivered by the host as an **explicit
  input** (app-plane input / replay-pinned context entry) — never an ambient per-visitor default
  leaking into ANALYSE (the A10 zone precedent, verbatim).
- All locale-dependent behavior reads **pinned + versioned CLDR subsets** whose DELIVERY follows the base-vs-lazy split of §2 — the `en` subset **embedded in the runtime** (fallback terminal), every other locale's subset **lazy per declared locale** (versioned bundle asset; NOT fully embedded like the IANA tz DB of lang A10 — only `en` has that platform status): plural rules, number symbols, date/time patterns, list patterns, collation tailorings,
  RTL/script metadata. A table bump = a new pinned version (never silent drift under a frozen app).
- Locale **negotiation** (visitor preference → available locales) is host chrome; the app sees
  the resolved value. For anything replay-scored, the resolved locale is **frozen in the replay
  input set** (settles the i18n side of `DESIGN-flux-display.md §15 Q3`: the oracle freezes the locale; residual per-locale golden coverage tracked there).

## 2. The host message-catalogue seam (opened)

The v1 limit "app UI strings are hard-coded" is lifted by the reserved seam, now specified:

- **Catalogue** = a host-held table `(appId, locale) → { key → message }`, authored alongside the
  app, delivered through the **asset-bundle mechanism** (`DESIGN-flux-display.md §10.8`) — so
  catalogues version with the app, cache offline, and never enter the script as bytes.
- **Capability `i18n:catalogue`** — grants `t(key: string, args: record) -> string` (host-resolved,
  deterministic selection + formatting) and `Sub OnLocale(C)` (locale switch as a journalized msg;
  the app re-renders, nothing else changes).
- **Missing-key policy (total):** declared fallback chain (`fr-CA → fr → en` — `en` = the base-locale terminal), then the
  key itself rendered verbatim + diagnostic — never a throw, never an empty string.
- **Arg-mismatch policy (total):** a placeholder with no matching `args` field (or a wrong-kind value) renders as its literal placeholder token + diagnostic; extra `args` fields are ignored — never a throw. Where the catalogue is build-available (first-party), the placeholder set is compile-checked against each `t(key, args)` call site (the `quotesFor` membership-check discipline — an unknown placeholder = `[ErrInput]` at compile, first-party, as units §148); third-party lazy bundles fall back to this runtime rule.
- **`en` is the BASE locale** — embedded in the runtime as the fallback terminal (the only
  locale with platform status, and only because a fallback chain needs a terminal). **Every
  other locale is a uniform citizen** — `fr`, `es`, `it`, `de`, … are all delivered the same
  way (versioned bundle assets, lazy per declared locale), with no special-casing anywhere in
  the machinery. An app (first-party included) declares its locale list in the manifest
  (inspectable before install, like capabilities) — the first-party site happens to ship `fr`
  first because its audience is French, but through the exact same mechanism as any locale;
  the platform is built for many languages from day one.

## 3. MessageFormat 2.0 (the selection/formatting engine)

- Messages use **Unicode MessageFormat 2.0** (the MF1 successor): declarations, `.match`
  selectors (plural/ordinal/select — gender lives here), placeholders with formatting functions.
- **Plural/ordinal selection** reads the pinned CLDR plural rules for the message's locale —
  deterministic by table version.
- **Formatting functions delegate to the pinned `fmt.*` routines** (§4) — one formatting SSOT;
  MF2 never grows a second number/date formatter.
- The MF2 **parser is a fixed grammar** (A12-conform, like every codec) — pinned + versioned,
  parsed **host-side at catalogue load** (scripts never parse messages; they call `t(key, args)`).
  Malformed message = load-time diagnostic + key-verbatim fallback.

## 4. Locale-aware formatting (`fmt.*` gains an explicit locale)

Two groups. **Additive overloads** (the locale-invariant forms remain and stay the ANALYSE default):
- `fmt.num(x, locale)` / `fmt.pct(x, locale)` / `fmt.price(x, locale)` — CLDR number symbols
  (decimal/group separators, digit shaping), currency display via the pinned symbol table
  (display §10.7) composed with the quote tag (A9).
- `fmt.time(t, pattern, zone, locale)` — CLDR date/time patterns + month/day names.
**Net-new, locale-only surface introduced by this plan** (no locale-invariant form exists):
- `fmt.relTime(t, ref, locale)` ("il y a 3 h") and `fmt.duration(d, locale)` ("1 h 20 min") —
  the humanization pair, riding plural rules; window-bounded unit choice (sec→min→h→j→sem→mois→an).
- `fmt.list(v, listType, locale)` — CLDR list patterns (`listType` = and/or/unit) ("a, b et c").
- All are **pinned routines** (interpreter ≡ WASM ≡ server), one golden per routine × locale
  family; locale is a parameter, so two locales never race in one oracle run.

## 5. Collation (locale-aware ordering, determinism reconciled)

- **The frozen order machinery does NOT admit `string` keys** — `sortBy`'s `keyFn` must return a
  `[CmpOrd]`-ordered scalar and the master explicitly excludes `string` from ordering (lang
  §4.6.3 / §3.2.3 `string<string` EXCLU, A12). Collation therefore ships as its **own pinned
  combinator, not a `sortBy` key trick**: **`coll.sort(v, keyFn: κ -> string, locale)`** (and
  `coll.topK(v, k: lit, keyFn, locale)`) — the extracted `string` is **data**, the ORDER applied
  to it is the **pinned CLDR collation order for the explicit `locale`** (tailorings versioned
  per locale), with the same `na`-last + stable-by-index policy as `sortBy`/`topK`, the routine
  joining the I7 pinned set with its golden. General string ordering stays inexpressible —
  `<` on `string` and `sortBy(string-key)` remain errors; only the named, locale-explicit,
  pinned collation order exists, exactly as only the named tz tables exist for calendars.
- The A12 exclusion ("locale-dependent collation") is thereby handled on both of its grounds:
  the **determinism** half is dissolved by pinning (locale explicit, tables versioned), and the
  **totality** half already holds by A12 itself (a `string` is bounded ⇒ bounded input, bounded
  key, total order) — §8 Q3 only tunes the key-derivation cap policy, not what totality rests on. Case-insensitive matching for search rides the same tables
  (`coll.fold(s, locale)` — folding returns `string` data; equality via `[CmpEq]` is already
  admitted).

## 6. RTL & bidi

- `textDir(locale) -> dir` (+1 LTR / −1 RTL) — the existing A6 `dir` kind consumed as **DATA host-side** to drive mirrored layout (the LM flips rail/panel sides from tokens; apps read the value only for content decisions) — **NOT** an ANALYSE presentation of `dir` (whose sole chart channel stays marks/color-bars, master A6), so **0 new kind**.
- Text runs render with **UAX #9 bidi isolation** host-side — the UAX #9 table is **owned and
  pinned by THIS plan** (it joins the CLDR subset versioning of §1; version-locked alongside the
  UAX #29/#14 segmentation tables of `DESIGN-flux-text.md §6`, which remain segmentation-only);
  interpolated values are isolate-wrapped by default (no spillover from a user-supplied RTL
  string into surrounding chrome).
- `ui` containers gain a logical-direction contract (start/end instead of left/right) resolved
  by the host — no per-app mirroring code.

## 7. Constraints & additivity

- **0 sort / 0 grammar / 0 arrow**: `locale` is a `string` value; `t`/`coll.sort`/`coll.fold`/
  `fmt.*` are pinned host routines + prelude `def`s (`coll.sort`'s order is a **named pinned
  routine**, never a relaxation of `[CmpOrd]` — string ordering stays excluded, §5); `textDir` reuses the existing A6 `dir` kind (0 new sort, §6); `OnLocale` is an **additive opening of the closed (A0) `Sub` catalogue** — the same A0 extension `net:*`/`OnPeerMsg` take (app-plane §8c/§8d), NOT a use of the `Sub` ctor-reference carve-out (that carve-out is the separate 0-arrow event→`Msg` binding it uses for its `C` payload); `i18n:catalogue` is a capability row.
- **Every table pinned + versioned** (CLDR subset, MF2 grammar, bidi) — each joins the master's §8.1① with a
  golden; a version bump = new build hash, never drift under a frozen app (the append-only
  runtime-retention discipline applies).
- **Firewall unchanged**: locale-dependent output is presentation/APP; ANALYSE keeps the
  locale-invariant `fmt.*` defaults (a locale can only reach ANALYSE as an explicitly pinned
  replay input, per §1).
- **Sequencing**: §2 (catalogue seam) has no upstream PLAN dependency (the host owns message resolution) and opens first, unblocking marketplace apps — the resolution BEHAVIOUR itself (plural/ordinal selection §3, locale-aware `fmt.*` §4) rides the CLDR subset embedding behind that same grant (§5 collation likewise); humanization (`fmt.relTime`/`fmt.duration`/`fmt.list`,
  §4) is net-new surface introduced by this plan (no prior locale-invariant form exists).

## 8. Open questions

1. CLDR subset size vs bundle weight — **settled in shape** (§2): `en` base tables embedded,
   every other locale = a uniform versioned bundle asset (no privileged locale). Residual:
   the exact cut of which CLDR tables the embedded `en` base must carry vs what even `en`
   can lazy-load (collation root is the heavy candidate).
2. Catalogue authoring workflow (editor tooling, translation export format) — tooling, post-v1.
3. Collation key derivation cap for long strings (the bounded-input/bounded-key policy of §5).
4. Locale-aware `slug()` interaction (`DESIGN-flux-lang.md` ids): transliteration tables in or out.

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
