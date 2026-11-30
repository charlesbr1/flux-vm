# HANDOFF — flux-docs review campaign: recovery & continuation

## ✅ CAMPAIGN COMPLETE (2026-07-17 05:35) — nothing to recover

Every task closed; this file is kept as the campaign ledger. Final state: 19 granular commits on
`flux-docs` (tooling `b62ed7f3e` → figures `32002ccab`), merged into `wyckoff-game-draft`.
Validators at close: corpus CLEAN · site samples 0 ✗ (non-LINK) · check-flux-site 37/37 CLEAN ·
check-flux-svg **67** CLEAN (55 polished + 12 created, 2 repaired) · build + check-flux-links
CLEAN. Owner decisions honored: **no deploy** (flux.xmit.dev still serves the pre-campaign
Launch #6 build), 4h pause 01:15→05:17, Fable at resume. The sections below are history.

**Original purpose.** The 2026-07-17 review campaign runs ~15 parallel Fable agents from one
orchestrating session. If that session dies (budget/rate limits) mid-flight, THIS file lets a
fresh session recover everything already done and continue with **Opus agents**. The campaign
SSOT (architecture, guardrails, build/gate commands) stays `docs/HANDOFF-flux-docs-site.md` —
read it first; this file only adds the live-state + recovery layer.

## Loader prompt (paste into a fresh Claude Code session)

> Reprise d'urgence du chantier flux-docs (review du site de documentation Flux). Lis
> `<worktree>/flux-docs/docs/HANDOFF-flux-docs-recovery.md` puis
> `docs/HANDOFF-flux-docs-site.md` (branche `flux-docs` ; si le worktree n'existe plus :
> `git -C <worktree>/m0trading worktree add <worktree>/flux-docs flux-docs`).
> Suis la procédure de recovery : inventorie le travail déjà dans l'arbre (`git status`/`diff` —
> les agents ne committent jamais), lis les rapports d'agents dans les `journal.jsonl` listés,
> mesure l'écart avec les 4 validateurs, committe granulairement ce qui est bon, puis termine les
> chantiers restants avec des agents **Opus** (`model: 'opus'`), en réduisant le parallélisme si
> les rate-limits menacent. Contraintes : travailler UNIQUEMENT dans ce worktree, jamais dans
> `<worktree>/m0trading` ; chat en français, docs en anglais ; commits granulaires ; **PAS de
> déploiement** (abandonné par le owner le 2026-07-17). Objectif final : les validateurs tous
> verts (§Validators), préservation 37/37, garde-fous d'honnêteté partout.

## ⏸ PAUSE (2026-07-17 01:30, state as committed) — resume scheduled 05:17

Owner paused the campaign for 4h. A **session-only** cron (`477e3102`, fires 05:17 then
auto-deletes) carries the resume; if the orchestrating session died in between, execute this
section manually in a fresh session.

- **Done + committed up to `143141354`** (16 granular commits): waves 1 (drift + editorial +
  corpus + guide + SVG polish) fully landed; **10 of the 12 requested missing figures created,
  inserted once each with captions, committed**, plus the arrow-five-readings repair. All gates
  green at the pause commit: corpus validator CLEAN · site samples 0 ✗ (non-LINK) ·
  check-flux-site 37/37 CLEAN · check-flux-svg **65** CLEAN · build + check-flux-links CLEAN.
- The figure workflow run `wf_43c78015-274` is **DEAD** (do NOT resumeFromRunId; its journal is
  unreliable). Its full per-figure prompts remain readable in the persisted script
  (`…/workflows/scripts/flux-figures-create-wf_43c78015-274.js`, REQUESTS + createTask).
- **Remaining work — owner decision: FABLE agents at resume:**
  1. **2 missing figures** (their agents died before writing; nothing dangles):
     `settle-vs-trajectory.svg` → `reference/spec/transitions.md` §"The settle is in the
     oracle; the trajectory is not", and `units-time-bridge.svg` → `reference/fdk/units.md`
     §"The algebra". Dispatch as standalone Fable agents with the script's prompts.
  2. **Integrate the capability-request-flow.svg redesign** (standalone Opus agent, in flight at
     pause time; the working tree holds its uncommitted edit): verify it shows the
     request→manifest→execute/[ErrCapDenied] flow (no pillars platter, no 'docs fig 10' label),
     gate it, commit it.
  3. Full §Validators battery (svg expects **67** once the 2 figures land), single-insertion
     check on the 2 new figures, granular commits, update this file + the campaign memory,
     final report in French. **Still no deploy.**

## Mission (the 4 tasks — detail in HANDOFF-flux-docs-site.md §What remains)

1. **Spec/code drift** reconciled (docs/flux + docs/site vs `src/flux/lang` reality).
2. **One-voice editorial pass** on the 5 lookup sections (Concepts/Spec/FVM/FDK/Support; Guide done).
3. **Figures**: per-page relevance, missing figures, house-style polish (reduced-motion, arrow colors).
4. **Validations**: all gates green, links+anchors resolve, preservation 37/37, honesty guardrails.
   ~~5. Deploy~~ — **DROPPED by owner (2026-07-17): no deploy, no xmit.** Finish gates + local
   `_site/` build + granular commits on `flux-docs` only.

## State when this file was written (2026-07-17, wave 1 in flight)

- Committed on `flux-docs`: `b62ed7f3e` — check-flux-docs.mjs accepts `FLUX_DOCS_ROOT`, skips
  VOICE.md. This is what makes site samples machine-checkable.
- **Baselines measured pre-edit** (the gap left to close):
  - Site samples (`FLUX_DOCS_ROOT=docs/site`): **22 KIND + 3 PARSE + 8 'simply' BANs** (§Defect
    baselines below).
  - Old corpus: **16 KIND** (§Defect baselines).
  - `check-flux-site.mjs` CLEAN (55 pages, 37/37) · `check-flux-svg.mjs` 55 CLEAN ·
    `check-flux-links.mjs` on pre-edit `_site` CLEAN. These must STILL be clean at the end.
- **Two Workflow runs were launched** (15 Fable agents, all editing this worktree directly; agents
  NEVER commit — every result lives in the working tree):

| Run | What | Script (self-documenting: full per-agent contracts inside) |
|---|---|---|
| `wf_38bf0754-0e5` | 7 editorial section owners: `language` · `spec-syntax` (grammar, lexical-structure, operators, canvas) · `spec-semantics` (kinds, inference, time-and-state, transitions, app-plane) · `fvm` (8 pages) · `fdk-platform` (overview, display, compute, net, host-services, server) · `fdk-data` (text, units, i18n, color, collections, asset-currency) · `support` (3 pages) | `<local agent archive>` |
| `wf_b545229d-2c4` | Phase Corpus: 5 fixers — `book` (docs/flux/book/01–04) · `guides` (cookbook + internals/host-integration) · `ref` (canvas, grammar, lexical-structure) · `display` (fdk/display.md 208/240 hybrid + corpus sweep) · `guide-drift` (docs/site/guide samples + 'simply' bans). Phase Figures: 3 SVG polishers (cluster i = sorted `docs/flux/assets/*.svg` where index % 3 == i) | `<local agent archive>` |

- Agent reports (JSON: `pages_touched`, `drift_fixes`, **`figure_requests`** — wave 2 needs these!,
  `guardrail_flags`, `gate_status`) land in
  `<local agent archive>>/journal.jsonl`
  (one line per completed `agent()` call; per-agent transcripts `agent-*.jsonl` sit next to it).

## Recovery procedure

1. **Nothing is lost by a dead orchestrator.** Agents edit files directly and never commit: the
   worktree IS the work. `git -C <worktree>/flux-docs status --short` + `diff --stat`
   shows exactly what wave 1 accomplished. (If the orchestrating session died, its workflows died
   with it — there is nothing to stop; the worktree + journals are the survivors.)
2. **Read the journals** (paths above) for completed agents' reports — especially the editorial
   `figure_requests` arrays, which drive wave 2 (missing-figure creation).
3. **Measure the remaining gap** with the validators below. A file still listed = its agent died
   mid-task or never ran; finish it per the contract in the script file (the per-agent prompts
   embed the full task, ownership list and legality facts — reuse them verbatim as Opus prompts).
4. **Continue with Opus**: same-session survivors can edit the script (add `model: 'opus'` to the
   `agent()` opts) and relaunch `Workflow({scriptPath, resumeFromRunId})` — completed agents return
   cached, dead ones re-run on Opus. A **fresh session cannot resume by runId** (same-session
   only): do NOT relaunch the scripts blindly (full re-run would redo finished sections); instead
   gap-analyse (§3) and dispatch Opus agents only for what's missing — sequential or ≤4 parallel
   if rate-limits were the killer.
5. **Commit granularly as soon as a piece verifies green** (per theme: corpus fixes / guide drift /
   per-section editorial / svg polish / new figures), message style `fix|content|polish(flux-…): …`.
6. **Wave 2 (after wave 1 lands):** aggregate `figure_requests` → create the missing SVGs
   (docs/flux/STYLE.md §7 house style; 960-wide, palette-only, `<title>`+`<desc>`,
   `prefers-reduced-motion` freeze, arrowheads colored to their line) + insert the references +
   captions; then a site-wide honesty sweep (guardrails in HANDOFF-flux-docs-site.md §Honesty and
   VOICE.md — grep near-native / 60 FPS / same pixels / "not shipped" / general-purpose /
   all-DOM-SVG / all-WebGPU claims); then §Validators end-to-end.

## Validators (all must be green at the end; run from the worktree root)

```sh
node scripts/check-flux-docs.mjs                                   # old corpus — expect 0 ✗
FLUX_DOCS_ROOT=docs/site node scripts/check-flux-docs.mjs 2>&1 \
  | grep '✗' | grep -v LINK                                        # site samples/bans — expect no output
                                                                   #   (the LINK leg is corpus-relative → noise on site runs)
node scripts/check-flux-site.mjs                                   # structure/preservation 37/37/figures/nav — CLEAN
node scripts/check-flux-svg.mjs                                    # 55 figures · CLEAN
node scripts/build-flux-site.mjs && node scripts/check-flux-links.mjs _site   # built HTML links+anchors — CLEAN
```

## Defect baselines (pre-edit; anything still here is unfinished work)

Site (`docs/site/…`): guide/01:124 ring·at ; guide/02:144 rand·firewall ; guide/07:37 `cross`
unbound ; guide/08:59 ring ; guide/09:99 rand, :115 ring ; guide/11:26 rand ; guide/13:149
sparkline, :230 ring, :399 lo..hi-in-at ; guide/14:53+:90 PARSE (→ `<!-- flux:fragment -->`),
:119 `x` unbound ; guide/15:13 PARSE (capstone must become a genuinely valid program — never a
fragment) ; reference/fvm/host-integration:206 lo..hi ; reference/language/four-planes-firewall:59
ring ; reference/language/seven-design-pillars:90 rand ; reference/spec/canvas:83 rand, :96 ring ;
reference/spec/grammar:36 `vel`, :250 ring, :272 text·at, :319 column·at, :594 `span` ;
reference/spec/lexical-structure:453 `x1` ; BAN 'simply' in guide 02, 03, 04, 05, 07, 08, 11, 15.

Old corpus (`docs/flux/…`): book/01:124 ring ; book/02:145 rand ; book/03:176 ring ; book/04:54
ring ; guides/cookbook:102 sparkline, :168 ring, :313 lo..hi ; internals/host-integration:198
lo..hi ; reference/canvas:77 rand, :87 ring ; reference/grammar:31 `vel`, :245 ring, :267 text,
:314 column, :589 `span` ; reference/lexical-structure:444 `x1`. Plus the stale pre-hybrid
rendering model at fdk/display.md:208/240 (2-D = DOM/SVG → hybrid: graphics WebGPU, text DOM/SVG).

Lang drift to reconcile where docs state the old world (verify in `src/flux/lang` first):
(a) `9e4b36f42` v1-plan gen args are SCALAR (wave/pick/spring/hold; tween ease re-encoded);
(b) `8dc221d80` FMT args scalar-context, STR-root exemption; (c) P3-T6 static sanitizer — closed
allowlists, declarative budgets, strings closed-neutral (`planStrViolation`).

## End state to declare victory

All §Validators green · preservation 37/37 · honesty guardrails upheld on every page · figures
pertinent + polished (+ requested missing ones created) · granular commits on `flux-docs` ·
`_site/` rebuilt locally. **No deploy.** Then update THIS file's status line or delete it, and
report to the owner in French.
