# HANDOFF — Flux CORE-docs individual 2-CLEAN validation (~14 pre-existing core docs)

> **Worktree** `<worktree>/m0trading-core-validation`, **branch** `core-plan-validation`,
> **base** `origin/wyckoff-game-draft` @ `875d0e7cd` (SNAPSHOT). Individual (ONE-AT-A-TIME) 2-CLEAN
> re-validation of the core/foundational flux docs that api-ventilation sealed only in BATCH/waves.
> Follows the completed 5-plan campaign (units/text/i18n/host-services/server — individually sealed +
> merged into game-draft `875d0e7cd`). **Design-only; no code.** NEVER edit game-draft or other
> worktrees directly. **No merge/push/deploy without EXPLICIT owner GO. Never `npm run deploy`.**

## Concurrency (checked)
The concurrent **"retrofits vague-2"** session commits to game-draft but — per the last 43 commits —
touches **NONE** of these `DESIGN-flux-*.md` docs; they're stable (last real edits = api-ventilation
r1–r18 + the recent lang A14 / i18n §8c fixes). Validate from the `875d0e7cd` snapshot; reconcile at
merge (5-plan model). **If retrofits starts editing one of these, its seal goes stale → re-baseline.**

## Scope + scoreboard (14 docs, all fresh 0/2) — proposed order cheap→expensive
| # | Doc | L | Streak | Note |
|--:|---|--:|---|---|
| 1 | **screener** | 49 | **2/2 ✅** | r1+r2 CLEAN, byte-identical. 2 NITs dropped: (a) `screen:read` not cross-listed in lang §8.6 item-5 namespace → FLAG for lang (item 14); (b) tie-break wording (AssetKey-bytes vs vec.topK slot-index) reconcilable. |
| 2 | **execution-intent** | 62 | **2/2 ✅** | r1+r2 CLEAN, byte-identical. Only nit-level citation-precision (§0/§8.5a/AC§ sigils; AP§2-vs-§1 shape-locus) — dropped. |
| 3 | **asset-dynamic** | 70 | 0/2 | |
| 4 | **color** | 158 | 0/2 | |
| 5 | **collections** | 195 | 0/2 | |
| 6 | **orderflow** | 265 | 0/2 | |
| 7 | **asset-currency** | 357 | 0/2 | tag-algebra (units/metric precedent) |
| 8 | **app-plane** | 472 | 0/2 | TEA/journal/capabilities/sequencer |
| 9 | **compute** | 505 | 0/2 | §10 Q7 metric[id], §3.5 pins |
| 10 | **wasm-runtime** | 530 | 0/2 | licensed-server §2.7 |
| 11 | **optimizer** | 568 | 0/2 | |
| 12 | **net** | 596 | 0/2 | transport/auth tiers/offline |
| 13 | **display** | 758 | 0/2 | ui/sanitizer/membrane |
| 14 | **lang** | 1244 | 0/2 | THE master (§3.2 kinds keystone, A1–A15, inference); carries the A14 K-fix — individual re-validation confirms A14 in full context. CHECK: cross-list `screen:read` in §8.6 item-5 namespace (flagged by screener r1). |

**Seal rule: 2 consecutive CLEAN on byte-identical text = SEALED; any edit resets to 0.**

## Method (proven 5-plan model)
One doc at a time, deep multi-lens (N scales with size: tiny 1–2 lenses; big pillars 3–6), **opus**
(fable usage-capped → not re-probed), waves ≤3, PROSE reports (`VERDICT: CLEAN | DIRTY (n≥MINOR)`).
Extract per-agent reports from `journal.jsonl`. **Verify EACH finding in-source before fixing;
re-check each fix is sound; drop manufactured nits (justify); fix-now the real ones; commit per doc**
(`fix(flux-<doc>): validation r<N> — …`). Bilingual EN/FR is house-style — do NOT flag.

## Rules / cadence
- Apply-then-report per doc (owner may say "continue autonomous to X"). MAJ scoreboard + memory per doc.
- Never re-litigate settled design unless the fix is defective. Out-of-scope edits (companion docs)
  need owner GO (the A14 precedent).
- On completion (or milestone), merge → game-draft on GO via fetch-check-merge-push from an isolated
  worktree (reconcile — game-draft moves). Never `npm run deploy`.
