# HANDOFF — Flux plan-by-plan 2-CLEAN validation (the 5 RECENTLY-ADDED FLUX API plans, INDIVIDUAL)

> **READ FIRST.** Worktree **`<worktree>/m0trading-flux-validation`**, branch
> **`flux-plan-validation`** (base = `wyckoff-game-draft` `f36c0ff39` — the tip right after the
> api-ventilation seal-merge + FDK cosmetics). Work HERE with absolute paths / `git -C`.
> **NEVER edit `wyckoff-game-draft` directly** (it is SHARED and moves frequently under concurrent
> sessions — kernels / wasm-opt / order-flow work). Design-only: **no merge, no deploy, no push
> without explicit owner GO.** Commits granular (one logical step, stage named files only);
> clean-spec (no dates/audit ids in spec bodies — traceability lives HERE + in the memory file).
> **✅ STATUS: ALL 5 SEALED — `units` · `text` · `i18n` · `host-services` · `server`, each individually 2-CLEAN on byte-identical text. Campaign COMPLETE. ⏸ AWAITING EXPLICIT owner GO to merge `flux-plan-validation` → `wyckoff-game-draft` (fetch-check-merge-push from an isolated worktree; reconcile if game-draft moved; NEVER `npm run deploy`). Two in-scope fixes made this campaign: lang A14 K-point `f95a2c91b`, i18n §8c/§8d `f89b0bdb3`.** Prior context: the 13 api-ventilation
> plans were 2-CLEAN sealed on `flux-api-ventilation` (r1–r18) and merged into game-draft
> (`d404ffb10` + cosmetics `f36c0ff39`); see `docs/HANDOFF-flux-api-ventilation.md` for that trail.
> **THIS campaign is different** (see §1).

## 1. What this campaign is
A **per-plan (INDIVIDUAL, one-at-a-time) 2-CLEAN validation** of the **5 recently-added flux API/FDK
plans** — the author-facing API design plans CREATED in the last week (present in game-draft now,
absent ~2026-07-05 `bd0f9f683`): **units · text · i18n · host-services · server**. Distinct from the
api-ventilation campaign:
- **Plan by plan, not waves.** Focus FULLY on ONE plan, run deep multi-lens rounds until it reaches
  **2 consecutive CLEAN**, THEN move to the next plan. Depth-first, per plan.
- **Flux API plans only.** These 5 were sealed once during api-ventilation; here they get a fresh,
  INDIVIDUAL, deeper re-validation in the INTEGRATED game-draft context (likely quick — byte-identical).
  **OUT of scope:** everything that existed a week ago (lang, net, display, compute, app-plane,
  collections, color, asset-currency, asset-dynamic, execution-intent, optimizer, orderflow, screener,
  wasm-runtime), AND the recently-added ENGINE/COMPILER docs that are NOT the API surface —
  `kernels-neuf` (indicator-kernel impl), `wasm-opt-catalog`/`-general` (wasm compiler optimizer),
  `final-bench` (benchmark plan).

Goal: the 5 individually 2-CLEAN in the integrated context, then merge back on owner GO.

## 2. The 5 flux API plans in scope + scoreboard (ALL fresh 0/2)
The flux API/FDK plans CREATED in the last week (git snapshot-diff vs game-draft@~2026-07-05
`bd0f9f683`), each sealed once during api-ventilation, re-validated here individually + deeper:

| Plan | L | Streak | Note |
|---|--:|---|---|
| **units** | 265 | **2/2 ✅ SEALED** | r1 (6-lens opus) 6/6 CLEAN + r2 (3-lens opus) 3/3 CLEAN, byte-identical. Real finding: lang A14 mis-stated offset-0 K as "bit-dégénéré" → fixed in **lang** `f95a2c91b` (units untouched). A14 meas[u] → lang §3.2.8 landing re-verified consistent post-fix. |
| **text** | 170 | **2/2 ✅ SEALED** | r1 (3-lens opus) 3/3 CLEAN + r2 (2-lens opus) 2/2 CLEAN, byte-identical. 3 cosmetic NITs dropped (graphemeAt/slice naming · text.apply `doc` shorthand · Replace≡∘-order) — no edit; candidates for a later cosmetic pass. |
| **i18n** | 122 | **2/2 ✅ SEALED** | r1 found 1 MINOR (app-plane §8c→§8c/§8d cross-ref for OnLocale's A0-opening precedent) → fixed IN i18n `f89b0bdb3` (in-scope) → r1b (2-lens) 2/2 CLEAN + r2 (2-lens) 2/2 CLEAN on corrected text. |
| **host-services** | 186 | **2/2 ✅ SEALED** | r1 (3-lens opus) 3/3 CLEAN + r2 (2-lens opus) 2/2 CLEAN, byte-identical. 3 relaxations (share `text?` · asset:font vs display §10.2 · prompted clip-read) confirmed bounded/sanctioned; launch-msg clause confirmed NOT a 3rd Model-producer exception; 1 cosmetic NIT (completion-witness `C` notation) dropped, no edit. |
| **server** | 153 | **2/2 ✅ SEALED** | r1 (3-lens opus) 3/3 CLEAN + r2 (2-lens opus) 2/2 CLEAN, byte-identical. 0-language-change + storage:shared ACL/verb closure + deploy-gate=rebuild-gate + I7 third-leg + Pay-verdict byte-match all confirmed; 1 sub-MINOR dual-framing observation (pre-existing corpus framing, not a defect this plan introduces) not flagged. |

**OUT of scope:** (a) everything that existed a week ago (lang, net, display, compute, app-plane,
collections, color, asset-currency, asset-dynamic, execution-intent, optimizer, orderflow, screener,
wasm-runtime), even where amended; (b) the recently-added ENGINE/COMPILER docs — `kernels-neuf`
(indicator-kernel impl), `wasm-opt-catalog`/`-general` (wasm compiler optimizer), `final-bench`
(benchmark) — NOT the flux API surface.

**Seal rule (unchanged): a plan is SEALED at 2 consecutive CLEAN rounds on the byte-identical text;
any edit resets that plan to 0.**

## 3. Per-plan review protocol
- **One plan at a time.** For the current plan, launch a **Workflow** with **N deep lenses on THAT
  plan** (N scales with size/complexity):
  - **units** (265L) — the proven deep panel: `general` (full 4-lens) + `U1` algebra/[CallPoly] · `U2`
    affine+recomputed rationals · `U3` §7 ledger+goldens · `U4` walls (max-adversarial) · `U5`
    conformity (6 lenses). It carries the sealed **A14 meas[u]** landing in lang §3.2.8 — re-verify that
    cross-ref is intact in the integrated context (but lang itself is OUT of scope — only check units'
    end of the reference).
  - **host-services** (186L) / **text** (170L) / **server** (153L) — 2–3 lenses: cross-refs · invariant
    conformity+freeze · soundness.
  - **i18n** (122L) — 1–2 lenses (full 4-lens folded into one deep pass acceptable at this size).
- Base 4 lenses everywhere: **cross-refs / invariant conformity / consistency+house-style /
  soundness**. All 5 were sealed on api-ventilation, so each round may be **diff-scoped vs its sealed
  api-ventilation version + a fresh full-soundness pass in the integrated game-draft context** (catch
  anything a concurrent game-draft move broke around it).
- **Model = fable default (opus fallback — fable was usage-capped during api-ventilation; RE-PROBE
  fable first each fresh plan, fall back to opus on the 0-token death).** Waves **≤7 fable / ≤3 opus**.
  PROSE reports (no schema). `effort:high` on the hardest lenses (units panel, lang, soundness).
- After the round: extract per-agent reports from `<transcriptDir>/journal.jsonl` via **python3**
  (labels may not survive — each report names its plan; verdict line `VERDICT: DIRTY (n ≥MINOR) | CLEAN`).
- **Triage discipline (verbatim from api-ventilation, it paid off — the review loop kept catching
  defects in the campaign's OWN fixes):** verify EVERY finding IN SOURCE yourself before fixing;
  DROP manufactured nits with justification; **fix-now** everything real; **re-check each fix is
  itself sound** (r8/r9/r13/r14 all caught defective fixes). Commit per plan
  (`fix(flux-<plan>): validation r<N> — …`).
- **2 consecutive CLEAN on the byte-identical plan ⇒ SEALED.** A CLEAN advances 0/2→1/2 (or 1/2→seal);
  a ≥MINOR finding keeps it low; NIT-only = CLEAN (drop the nits). Then move to the next plan.

## 4. Order
**units FIRST** (owner directive), then **text → i18n → host-services → server** (owner re-prioritises
freely). Each is a fresh, individual, in-context re-validation of a just-sealed api-vent API plan —
likely quick since byte-identical, but held to a genuine 2-CLEAN. Rule: *one plan validated to 2/2
before its successor is declared done*, and **units leads**.

## 5. Rules (carried from api-ventilation)
- **Reviews PAUSED until owner GO.** Default cadence = **apply-then-WAIT owner GO after each plan**;
  if the owner says "continue"/"don't stop until X sealed", run autonomously to that stop condition.
- **Never re-litigate a settled design** unless the fix itself is defective. The api-ventilation §4
  (settled kind decisions) and §5.5 (drawing-tools) stay closed; the concurrent plans' own settled
  decisions likewise.
- **No merge / deploy / push without owner GO.** On completion (or a milestone), merge
  `flux-plan-validation` → `wyckoff-game-draft` on GO (game-draft MOVES — use fetch-check-merge-push
  from an isolated worktree, exactly as the api-ventilation merge did; **never** `npm run deploy`).
- **MAJ scoreboard HERE + the memory file after each plan.** Memory:
  `<local agent archive>` (index `MEMORY.md`).

## 6. Quick-resume recipe (fresh session)
1. Read this handoff IN FULL. `git -C <worktree>/m0trading-flux-validation log --oneline | head`
   + `status` — expect a clean tree on `flux-plan-validation` off game-draft.
2. Position: fresh — all 5 at 0/2. Order per §4, **units first**.
3. On owner **GO**: launch the current plan's lens Workflow (§3), triage from `journal.jsonl`,
   verify-in-source + fix-now + commit per plan, update the §2 scoreboard + memory, then STOP for
   the next GO (or continue if the owner un-paused).
4. If game-draft has advanced far by merge time, re-base/re-merge onto its current tip (the plans
   may have newer concurrent versions — reconcile at merge, api-ventilation model).

**Ready-to-paste owner prompt is in the assistant's message that delivered this handoff.**
