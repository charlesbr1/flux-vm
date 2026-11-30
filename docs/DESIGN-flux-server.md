# DESIGN — Flux : SERVER PLANE (shared state, server execution, webhooks, jobs, prerender) — ADDITIVE

> **Status: DESIGN/PLAN (mandate).** One server design with many named consumers. **Zero language
> change**: this plane is infrastructure *enabled by* the foundations — I7 (interpreter ≡ WASM ≡
> server, `DESIGN-flux-lang.md §7.2/§7.4`) is precisely what makes "the same code, server-side"
> sound, and `licensed-server` (`DESIGN-flux-wasm-runtime.md §2.7`) already names the execution
> mechanism. Additions are capability rows + host-plane services at the same "modest but real"
> status as `net:rtc`/the collab sequencer. Trust, RLS and the two-tier model carry over verbatim.
> Companion docs: app-plane §2/§3/§8d (journal, capabilities, sequencer), net §6.3/§7/§8/§11,
> wasm-runtime §2, lang §7.4 (rebuild gate).

## 1. Thesis — one plane, the consumers it unifies

Everything today executes client-side; the server only compiles/publishes (`flux_app`), persists
first-party data (Supabase RLS) and is *promised* for anti-cheat replay. Every server-shaped need
in the corpus is an instance of one missing design:

| Consumer | Named at |
|---|---|
| Grader / anti-cheat re-execution | app-plane §9 open-Q #8 (the "3rd vector") |
| Always-on collab sequencer | app-plane §8d (deferred part) |
| Governance server mirror (audit) | net §11 Q1 |
| SFU (1-to-N video) | net §7.4 |
| Inbound webhooks | net §6.3 (relay-deferred) |
| Metered-feed billing / receipts | net §11 Q2 |
| Remote alert / push delivery | lang — cadre Produit, « Frontière v1 » classe (a) |
| Licensed server-side execution | wasm-runtime §2.7 |
| SEO prerender | this plan §6 |
| Shared durable state for tier-B apps | this plan §4 (the structural gap) |

## 2. Substrate — Supabase, no second vendor

- **Postgres + RLS** (the existing two-tier ownership discipline), **Edge Functions** (Deno —
  runs WASM natively) as the execution host, **buckets** (the `flux-source`/`flux-wasm`
  precedent), **Realtime** for change feeds.
- The deployment unit is the **pinned build closure** (build-hash = source · lockfile [= the transitive `wasm_hash` closure] ·
  `compiler_version` · pinned routines §8.1① · canonical memory plan A13, lang §7.4): the `rebuild` gate becomes the **deploy
  gate** — a server never runs bytes that differ from what the client verified.

## 3. Authoring model — the headless TEA app

A server worker **is an `app{}` without `view`**: `init/update/subs`, server capability set,
journal **server-held**. No new authoring model, no free server code:
- **Same WASM artifact class**, instantiated by the Edge runtime; `update` total/deterministic ⇒
  horizontal scaling and crash-recovery are re-folds of an **authoritatively-ordered** journal — the shared-storage substrate (Supabase/Postgres) is the single append-ordering authority: `rev` is assigned by the backend, never elected by an Edge instance, so concurrent `Sub` deliveries serialize through it (app-plane §8d: election is never 'trivial because pure') — checkpoint + journal, the client machinery
  verbatim).
- **Server `Sub` catalogue:** `OnWebhook(path, C)` (inbound HTTP → decoded at the boundary
  against the declared schema — the `OnFeed` discipline for ingress), `OnSharedChange(scope, C)`
  (§4), `OnJob(spec, C)` (cron-class scheduled wake — the server twin of `schedule:wake`),
  `OnQueue(name, C)` (work items).
- **Server `Cmd` rows:** `mail:send` (templated transactional email), `push:send` (Web-Push
  fan-out to registered devices — the delivery half of host-services §3), `storage:shared` (§4),
  `net:fetch` under the same grant model (server egress budgets), plus `pay:*` receipt validation (host-services §6 delivers the client-side `Pay(sku, qty, C)` → `msg` verdict `variant{ Paid(receiptRef) | Declined | Cancelled | Pending }`; the server validates/records the `receiptRef`, §10).
- **Declared, not deployed ad hoc:** a server app ships through the same publication pipeline
  (source → server compile → manifest sealed → provenance row) — the audit-at-publication story
  is unchanged.

## 4. `storage:shared` — hosted collections with tiered ACLs (the tier-B answer)

Where does a forum live? Today: `storage:own` is per-user, `levels:write` is first-party-only
(anti-pollution — kept), `leaderboard:write` is a special case. The missing capability:

- **Collections + declarative ACL tiers, compiled to RLS** — never a rules *language* (the
  Firebase-security-rules lesson: free rules are a footgun), never free SQL. An app declares
  collections with one of the closed tiers:
  `Own` (per-user, the `storage:own` semantics) · `Room(roomKey)` (members of a session/board —
  the collab-session scope) · `PublicRead` (world-readable, owner-writable) ·
  `PublicAppend` (world-appendable under quota + moderation hooks — the forum shape).
- **Closed verb set:** `SharedGet(key, C)` / `SharedPut(key, value, C)` / `SharedDel(key, C)` — the **writes** (`SharedPut`/`SharedDel`) carry a **completion ctor** (`C` → journalized `msg` verdict `variant{ Ok(rev) | QuotaExceeded | Denied | Conflict(rev) }`; contended writes resolve by the OCC `version` discipline of `levels`, so a durable write is never fire-and-forget), the **reads** (`SharedGet`/`SharedQuery`) delivering their value/rows (or `NotFound`) via `C` — /
  `SharedQuery(index, range, limit: lit, C)` (bounded, over **indexes declared at publication**)
  / `Sub OnSharedChange(scope, C)` (Realtime-backed, delivered as journalized `msg`s).
- **Values are typed at the boundary** (schema-directed decode, tolerant reader,
  `SchemaMismatch`, `migrate` — the persistence machinery of app-plane §2 verbatim); quotas
  per app + per user; `decimal` amounts welcome (A11).
- **Moderation & abuse:** `PublicAppend` collections carry host-side rate limits + report hooks +
  owner/admin delete — platform chrome, not script surface.

## 5. First consumer — the grader (closes open-Q #8)

The leaderboard grader is the smallest end-to-end proof: re-fold `(init, [msg])` server-side with
the **server-derived seed + host-authoritative elapsed** (app-plane §3 anti-cheat, verbatim),
emit the verdict, attach the receipt to the score row. It exercises §2 (pinned closure), §3
(headless app), and none of §4 — hence first. The **outcome-fed games** (the open "3rd vector")
become verifiable by re-running the host kernel server-side — the same Edge runtime hosts the
kernel WASM. Second consumer: `storage:shared` behind the first community feature; the
**sequencer** (app-plane §8d) and **governance mirror** (hash-chained append-only audit, net §11
Q1) ride the same runtime; **SFU** remains last (media infra, deferred).

## 6. SEO prerender — the pure-`view` projector

Flux panes render via WASM ⇒ nothing crawlable — untenable for public course/forum pages. The
zero-language-change seam: `view(fold(init, prerenderMsgs?))` is **pure and inside the I7
oracle**, so the server can execute the same WASM at **publication time** and project the
`UiTree` to **sanitized semantic HTML**:

- **Projector = the sanitizer's server twin:** containers → semantic tags, text → text nodes,
  `image(assetRef)` → resolved `<img>`, `richText` AST → semantic prose, `chartView` → static
  poster (v1), links → real anchors (crawlable).
- **Per-route fixtures:** an app may declare `prerenderMsgs` per route (`OnRoute` payloads) —
  each public route yields a static page; gated content renders its **teaser** (the
  course-access model).
- **Dynamic shared content (the forum case):** a pure fold cannot read `storage:shared`, so the
  projector run may **embed a host-fetched `SharedQuery` snapshot in the route's fixture msgs**,
  and re-prerender of the affected route is **triggered by the collection's write hooks**
  (`OnSharedChange` server-side — incremental re-render at write time, batched/debounced;
  still **never per-request**). Crawlability of shared content is therefore eventual
  (write-triggered), not live — the honest residual is named in §10.
- **Hydration = boot:** the emitted page carries the standard app boot; the app repaints from
  scratch (no DOM-state reconciliation — deterministic repaint makes React-class hydration
  machinery unnecessary).
- **Static output** ships to the CDN/host like any published asset; re-prerender happens on
  republication (full), **and incrementally on shared-content writes** (the write-triggered ISR below — batched/debounced re-render of the affected route, §10 Q6) — **never per-request** (no server compute per hit).

## 7. Trust, tiers, quotas

- Server apps = **tier-A / vendor-verified only** at first (UGC server code deferred — the same
  gate as `net:source`); manifest inspectable; capabilities server-scoped rows (§3) under the
  same default-deny + `(⋃ emitCap) ⊓ grant` aggregation.
- **Quotas + metering** per app (CPU-time, rows, egress) — the `SetMeter` accounting hooks
  (net §8.4) gain their billing consumer here (receipts, net §11 Q2).
- **Audit:** the immutable host audit log gains its **hash-chained server mirror** (net §11 Q1)
  — governance across a fleet reads one journal discipline.

## 8. Determinism & the third leg

Server execution runs the **pinned closure** (same WASM, same pinned routines, same memory plan)
⇒ the I7 oracle's third leg (client-only in v1, honestly noted in lang §7.4) becomes real:
interpreter ≡ WASM ≡ **server** on the fold/`view` domain. The FP caveat ("same-runtime or
tolerance") dissolves for everything that matters here because WASM floating-point is
**strictly specified cross-machine** (the very property lang §7.2 chose WASM for) and both sides
run the **same pinned closure** — the guarantee is byte-determinism of the artifact, never
sameness of the surrounding JS engine. `f64` series keep their existing same-runtime clause for the engine-core paths.

## 9. Sequencing

Design now (this mandate → full spec with schema/verbs/quotas finalized); implementation is
**gated on the first consumer**: grader (§5) → `storage:shared` → sequencer + governance mirror
→ push/mail fan-out → prerender projector (can land independently, it has no §4 dependency) →
SFU last. Nothing upstream (chart roadmap, Flux P1) depends on this plane.

## 10. Open questions

1. Edge Functions cold-start vs always-on sequencer latency — sequencer may need the Realtime
   channel or a small always-on relay (the app-plane §8d "part différée" — decide at its
   consumer).
2. `PublicAppend` moderation surface (report/delete hooks) — platform chrome scope.
3. Receipt/entitlement schema for `pay:*` validation (with host-services §6).
4. Prerender for locale variants (× `DESIGN-flux-i18n.md` catalogues) — one page per locale or
   `hreflang` set.
5. Multi-region determinism ops (same closure everywhere ⇒ safe; deployment discipline to write).
6. Prerender freshness of dynamic shared content (§6): write-triggered re-render is *eventual* —
   the acceptable-lag/batching policy per collection (and whether high-churn collections opt out
   of prerender entirely) remains to decide.

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
