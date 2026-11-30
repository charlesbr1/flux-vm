# HANDOFF — Flux generalist-API ventilation : reviews → 2-CLEAN seal → §3.2.8 amendments → merge

> **▶ NAMING — read `docs/DESIGN-flux-api-naming.md` before naming a capability, a command or a
> vocabulary.** Ten rules, each with the measurement that produced it. This plan's own `SetChart`
> was renamed to `Chart` by rule 1 (an envelope verb that was wrong for 22 of 45 members).


> **READ FIRST.** Worktree **`<worktree>/m0trading-flux-apis`**, branch
> **`flux-api-ventilation`** (base = wyckoff-game-draft `7bb8c931b`). Work HERE with absolute
> paths / `git -C` — **NEVER edit or commit in `~/Documents/m0trading-game-draft`** (shared,
> concurrent agents). Design-only: **no merge, no deploy, no push without explicit owner GO.**
> **The branch is now PUSHED to `origin` (`origin/flux-api-ventilation`, owner GO 2026-07-12) —
> durable backup + resumable from a fresh clone; still NOT merged into game-draft (§5.3 gate
> stands). Further pushes still need a GO.**
> Commits granular (one logical step, stage named files only). Clean-spec (no dates/audit ids in
> spec bodies; traceability lives in this handoff + the memory file).
> **✅ STATUS: ALL 13 PLANS SEALED (2/2 each) — autonomous SEAL-ALL drive COMPLETE (2026-07-12).** lang
> sealed at **r17+r18** (2 consecutive CLEAN on the byte-identical doc; r18 = 3/3 lenses CLEAN, zero
> findings). The §4.6.3-integration series (bits.* domain/kind, A14 governance, A15 §4.6.4, §10.5 lint) is
> all fixed and CONFIRMED closed by the r17/r18 registry-completeness audits (§8.1①/§7.2 are generic-by-design
> so nothing escapes the I7 gate). **A14 `meas[u]` + A15 `metric[id]` are in lang §3.2.8** (`85a5a8d84`,
> drafted faithfully from the sealed units / compute §10 Q7 / asset-currency §4.4, each fidelity-validated
> CLEAN multiple rounds). **NOTHING pushed/merged** — origin still `67166715b`; all work is LOCAL on
> `flux-api-ventilation` (~108 commits ahead of base `7bb8c931b`). **OWNER-GATED next steps:** (1) review
> A14/A15 (revertible); (2) §5.3 merge into game-draft on your GO; (3) integration-time cosmetics — the FDK
> retrofit (§1) + the §11 page-map outline (add `enc/crypto/id/bits`). Reviews are PAUSED — the 2-CLEAN goal is MET.
> r8 (owner-reprioritised:
> units FIRST + full U1–U5 panel, then collections seal-confirm + net, then display/app-plane R7
> re-reviews + server/text/i18n full; 13 OPUS agents, 5 waves ≤3 — fable hit its usage-credit limit
> mid-round, owner switched to opus at the opus-era ≤3-wave cap §3). **server CLEAN → 1/2** (first
> clean; 2 NITs dropped as inherited settled decisions). **collections CLEAN → seal HELD** (1
> non-breaking NIT; the app-plane §5b `Map(id,Handle,N)` inbound ref re-confirmed against
> `Map(K,V,N)`/`range`). **Six DIRTY → all fixed, each stays 0/2**: units — the 4-lens CONVERGENT
> hole (U1/U2/U4/U5, U2 rated CRITICAL): `roc`/`returns` ADMITTED an affine POINT → silent
> scale-dependent `osc` (they divide by the level `(x−x_lag)/x_lag`, reading the arbitrary zero
> exactly like `abs`/`sign`); now `[ErrDim]` symmetric + point/time-edge precedence + 2 goldens −1 dup
> → `f9f9e5d3e` · app-plane — **the r7 load re-base was ITSELF defective**: `max(id)+1` over LIVING
> items regresses the persisted counter and re-mints a deleted id = ABA; now a monotone clamp-up
> `max(nextId persisté, max(id)+1)`; + §5b selection-vs-drag over-generalisation → `2852b0206` ·
> net — `OnTransfer` reqKey undefined for a GET download; RFC 6570 L1 host-position gap;
> offline-queue overflow; +2 NIT → `4cd2785f4` · text — `valid.form` `record{field→Rule}` arrow +
> record/Map; diff/spans grapheme unit; `text.apply` at-cap; +2 NIT → `91cbe3b1d` · i18n — CLDR
> "embedded like IANA tz" vs lazy-non-en; `textDir` dir-kind reuse + ledger; `OnLocale` A0-opening
> mis-attribution; +2 NIT → `30bf7baa1` · display — `asset:font` fallback unscoped vs the oracle
> (token-vs-pinned metrics diverge two honest clients); + magnet forging NIT; **r7 anchor-cap /
> §14-split re-validated SOUND** → `9356463d1`. All verified-in-source, zero manufactured. Branch
> fixes are LOCAL (origin still `67166715b` — needs owner GO to push; §5.3 gate stands).
> Previous round — r7 = units + display + app-plane re-reviews (8 fable, waves 7+1): ALL THREE
> DIRTY → fixed (`a89cdadc3`/`58ae845af`/`64f770632`), each stayed 0/2 — 2 of the units findings were
> defects in the r6 fixes (the lit "unique-bit" premise, the "pins only variance/covar" clause).
> Before that, r6 was owner-EXPANDED
> (units full + U1–U5 panel · collections seal-confirmation · display + app-plane first review of
> the drawing-tools layer · compute seal candidate · parity P1–P19 — 11 fable agents, 2 waves ≤7):
> **compute CLEAN → SEALED 2/2** (r4+r6, untouched since its r3 fixes — 3rd seal) ·
> **collections seal-confirmation CLEAN** (byte-unchanged since r2, seal stands) ·
> **parity P1–P19 all HOLD** · units DIRTY (~16 deduped, 6 IMPORTANT: RATE-suffix wall breach
> seen by 3 agents independently, cross-symbol same-family cancellation unpinned, K-point
> dispatch collision, entrance point|delta bit missing, sqrt fractional powers, ≤lossy point
> side-door) → fixed `9a09b29b4`, stays 0/2 · display DIRTY (5: ellipse/polyline out-of-set,
> multi-pose/cancel/capture gaps, magnet under-pinning) → fixed `fa7a1ba90`, stays 0/2 ·
> app-plane DIRTY (9: §3 chart:read row desync, pixel-query spec holes, anti-triche pixel
> vector unnamed, §1 OnHover mousemove residual, handle→domain-id residuals, shared-id
> collision story) → fixed `73c457817`, stays 0/2. All findings verified-in-source, zero
> manufactured. ⚠ Owner-flag: the RATE half of the r3 suffix-supersession was CORRECTED as a
> defective fix — PX still supersedes `num@px`; RATE is un-desugarable on this axis (its only
> `meas` image is pure-time, walled) and stays at the master's reserved `num·T⁻¹` landing (U3).
> A-RULE SEQUENCING SETTLED (owner): units seals FIRST → draft the two §3.2.8 A-rules + FDK
> retrofit → owner sign-off each → lang's 2-CLEAN then covers bullets+A-rules in one streak
> (lang seals last; see §5 step 2). The wider round (remaining unsealed docs +
> consumer-completeness lens) resumes on owner GO.
> 3 docs SEALED (color, collections, compute); 4 at 1/2 (host-services, asset-currency, lang, server).
> **NEXT on GO — r9 (owner re-prioritises each round). Default priority: units FIRST again (still
> 0/2, seal-critical — the r8 `roc`/`returns` fix + U1–U5 panel need their NEXT clean to move toward
> the §5.2 A-rule ladder), then the freshly-r8-fixed 0/2 docs for their next clean (net, app-plane,
> display, text, i18n), server (1/2 — ONE more clean SEALS it), and a collections seal-confirm.
> host-services/asset-currency/lang (1/2) can re-review for a 2nd clean if the owner widens scope.**
> A CLEAN moves 0/2→1/2; a 2nd consecutive CLEAN seals; a DIRTY on a 1/2-or-SEALED doc RESETS it.
> Model = **opus, waves ≤3** (fable usage-credit limit hit mid-r8; ≤3 = the opus-era owner directive
> §3) — or fable/≤7 if credits refill. PROSE reports, verify-in-source EACH finding, apply-then-wait.
> Re-reviews judge whether the r8 fixes are SOUND; never re-flag what they resolved.**
> Memory trail: `<local agent archive>`.

## 1. What this campaign is

The generalist re-scope of Flux ("evolved-webapp language, not just a trading DSL") was decided
item-by-item with the owner (16 decisions, all fixed), then **ventilated into the plans**.

**Naming (owner decision 2026-07-09): the Flux developer-facing API surface is the FDK**
(*Flux Development Kit*) — the umbrella term for everything an author programs against:
the stdlib prelude + pinned routines (lang §4.6.3), the pillar APIs (net/compute/display/
app-plane/collections/color/text/i18n/units/host-services/server) and the capability
catalogue. Use "FDK" in new prose and hand-offs; retrofitting the term into the sealed plan
headers/prose is an **integration-time cosmetic pass** (batch it with the lang §3.2.8
amendments — it is NOT review-blocking and must not reset streaks on its own). Natural landing
spots at integration: lang §4.6.3 (currently titled "stdlib / SDK"), the doc-as-data pages,
and the fluxpack manifest docs.

- **5 NEW plans**: `DESIGN-flux-text.md` (Md codec, editing protocol, highlighting, diff, UAX,
  search stack, validators) · `DESIGN-flux-i18n.md` (host message-catalogue seam opened, MF2,
  pinned CLDR, `coll.sort` collation combinator, RTL) · `DESIGN-flux-units.md` (**v2** — the
  governed kind amendment `meas[u]`, see §4) · `DESIGN-flux-host-services.md` (resource-handle
  doctrine + 14 capability families) · `DESIGN-flux-server.md` (Supabase substrate, headless-TEA
  server apps, `storage:shared` tiered ACLs→RLS, grader = first consumer, ISR prerender).
- **8 AMENDED sealed plans**: app-plane (16 capability rows, launch-msg delivery clause,
  DOCUMENT/FEED patterns §5c) · net (Multipart, `params` RFC 6570 L1, `range`/`OnTransfer`,
  Csv/Url/Md codecs, per-grant cache + offline queue + `OnConnectivity`, BYO auth) · display
  (edge doctrine + `OnVisible`, `virtualList`/`tableView`, keybindings, font-assets, a11y depth,
  pinned media set) · compute (`geom.*` §6b; Q1/Q4/Q7 closed — Q7 = `metric[id]`) · collections
  (§12 order frozen: first package after lang; `Map.range`) · color (step H-a/H-b) ·
  asset-currency (`Metric(id)` **reserved-inert v1**) · lang §4.6.3 (`enc.*`/`crypto.*`, `id.*`,
  `bits.*`, det-math completion lot).
- The temp doc `flux-api-tocomplete.md` (game-draft root) was **deleted** — everything lives in
  the plans above. Do not look for it.

## 2. Review state — the 2-CLEAN scoreboard

Four completed adversarial rounds (all findings verified-in-source, all fixed, commits in log):
r1 = 13/13 DIRTY (~27) ; r2 = 5 CLEAN + 8 DIRTY + units-deep + parity 12/13 (~30) ;
**r3** = 2 CLEAN (color→SEAL) + 11 DIRTY + units-deep v2 + parity 16/16 (~55, fable finders,
0 manufactured, `39db258b3`→`8e4e37cfe`; reset net/lang/host-services from 1/2) ;
**r4** = opus, color EXCLUDED (sealed) ⇒ 12 unsealed + units-deep + parity **P1-P17 (P14 broken→now
fixed)** + **consumer-completeness lens = CLEAN** (drawing-tools-as-plugins expressible; 5 backlog
items surfaced, §7). 4 CLEAN (collections→SEAL; host-services/compute/asset-currency→1/2) + 8 DIRTY
(~20 findings, several correcting r3 fixes: the affine-composite ban was WRONG, covar=δ(α)·δ(β),
zscore-in-units missed, app-plane LoadChunk phantom survived r3) — all fixed `a1bbc2a0a`→`524b4d680` ;
**r5** = owner-SCOPED to lang+units only (7 opus agents: lang diff + units full + U1-U5 panel).
**lang = CLEAN** (r3/r4 fixes all validated sound — hmac split, NaN bit-cast, per-target parses) →
1/2 (expendable: the §3.2.8 A-rules will reset it, §5.2). **units = DIRTY** (~7 deduped findings —
valueIn desugar circular on points, composite-exit re-entry bit unstated, period/duration keying
hole (A10 calendar tag), mom/atr mechanism imprecise, U3/U4 mis-anchor ×4, goldens gaps) — all
fixed `3fa82c4e3` → units stays 0/2, needs r6+r7 CLEAN to seal.
**r6** = owner-EXPANDED (11 fable agents, waves ≤7): units general + U1–U5 panel (r5-note) ·
collections seal-confirmation · display + app-plane (drawing-tools layer, FIRST review) ·
compute · parity P1–P19. **compute CLEAN → SEALED** (r4+r6) · **collections CLEAN** (seal
confirmed, byte-unchanged since r2) · **parity 19/19 HOLD** · units DIRTY (~16 deduped: the
RATE-suffix breach ×3 agents, cross-symbol cancellation unpinned, K-point dispatch collision,
entrance bit, sqrt fractional, ≤lossy point exclusion, lit−point order, valueIn label, ewm
sourcing overreach, momentum/cum kernel names, ledger/golden gaps, bridge value-fold) → fixed
`9a09b29b4` · display DIRTY (5) → fixed `fa7a1ba90` · app-plane DIRTY (9+NIT) → fixed
`73c457817`. All verified-in-source; zero manufactured.
**r7** = units + display + app-plane re-reviews (8 fable agents, waves 7+1; R6_NOTE + r6-fix
notes + bilateral-seam recheck). ALL THREE DIRTY → fixed (`a89cdadc3` units ~11 — incl. 2
defective r6 fixes (lit rule, pins clause) + pow-on-point, ⊔ point carve-out, punctuals
abs/sign, entrance canonicalization, EW ledger · `58ae845af` display 2 · `64f770632` app-plane
6 — id fields, §8b example sync, undo hedge, counter re-base, host-supplied author component,
PixelAngle na) — each stays 0/2.
**r8** = owner-reprioritised, units-first (13 OPUS agents, 5 waves ≤3 — fable hit its usage-credit
limit mid-round, switched to opus at the opus-era ≤3-wave cap §3). **server CLEAN → 1/2** (2 NITs
dropped as inherited settled decisions) · **collections seal-confirm CLEAN → seal HELD** (1
non-breaking NIT; the app-plane §5b `Map(id,Handle,N)` inbound ref re-confirmed against `Map(K,V,N)`/`range`)
· **six DIRTY → all fixed, each stays 0/2**: units (`f9f9e5d3e` — the 4-lens CONVERGENT hole,
U2 rated CRITICAL: `roc`/`returns` admitted an affine POINT → silent scale-dependent `osc` (they
divide by the level like `abs`/`sign`) → now `[ErrDim]` symmetric; + point/time-edge precedence,
+2 goldens −1 dup) · app-plane (`2852b0206` — **the r7 load re-base was ITSELF defective**: `max(id)+1`
over LIVING items re-mints a deleted persisted id = ABA → now a monotone clamp-up; + §5b
selection-vs-drag over-generalisation) · net (`4cd2785f4` — `OnTransfer` reqKey for a GET download,
RFC 6570 L1 host-position gap, offline-queue overflow; +2 NIT) · text (`91cbe3b1d` — `valid.form`
arrow/record-Map, diff/spans grapheme unit, `text.apply` at-cap; +2 NIT) · i18n (`30bf7baa1` — CLDR
embedded-vs-lazy, `textDir` dir-kind reuse+ledger, `OnLocale` A0-opening; +2 NIT) · display
(`9356463d1` — `asset:font` fallback oracle-scoping, magnet forging caveat; **r7 anchor-cap/§14-split
re-validated SOUND**). All verified-in-source, zero manufactured. Branch fixes LOCAL (origin still
`67166715b` — needs owner GO to push, §5.3).
**Seal rule: a doc is sealed at 2 consecutive CLEAN rounds; any edit resets it to 0.**

| Doc | Streak | Doc | Streak |
|---|---|---|---|
| **color** | **2/2 SEALED ✅** | **display** | **2/2 SEALED ✅** |
| **collections** | **2/2 SEALED ✅** | **i18n** | **2/2 SEALED ✅** |
| **compute** | **2/2 SEALED ✅** | **net** | **2/2 SEALED ✅** (r14) |
| **units (v2)** | **2/2 SEALED ✅** | **app-plane** | **2/2 SEALED ✅** (r15) |
| **host-services** | **2/2 SEALED ✅** | **text** | **2/2 SEALED ✅** (r16) |
| **server** | **2/2 SEALED ✅** | **lang** | **2/2 SEALED ✅** (r17+r18) |
| **asset-currency** | **2/2 SEALED ✅** | | |

*(**ALL 13 SEALED ✅** — color, collections, compute, units, host-services, server, asset-currency, display, i18n, net, app-plane, text, lang. The campaign 2-CLEAN goal is COMPLETE; lang sealed last (§5.2) carrying A14/A15. Owner-gated: A14/A15 review → §5.3 merge on GO.)*

*(**POST-SEAL AMENDMENT — owner-ratified 2026-07-20 at the DP-5 closure**: the FLUX-CHART
BINDING draft (execution spec = `HANDOFF-dp5-catalog.md` §0 ⑦ on dp5-catalog/wyckoff-game-draft)
landed in **display §6.2 (write-side paragraph) + §14 (ledger clause)** and the **app-plane §3
`chart:ctl` row** — the `Chart` vocabulary (renamed from `SetChart` — amendment 2026-07-26, see DESIGN-flux-display §6.2) = the chart engine's sealed door registry, derived
mechanically from ONE source, the `{ok}`/refusal contract crossing verbatim; 0 new Cmd / ui
constructor / grammar. Per the seal rule this NEW NORMATIVE TEXT is not covered by the r≤18
seals: **display + app-plane = sealed body + amendment PENDING REVIEW** — cover the amendment
in a scoped mini-round or fold it into the owner-gated A14/A15 round before relying on their
seals. The sealed bodies are untouched apart from these additions.)*

## 3. The review protocol (proven over r1/r2 — reuse as-is)

- **One Workflow per round** (`Workflow` tool, script inline). Reference scripts (readable, reuse
  the prompt text verbatim): r1/r2 under the session dir of 2026-07-08
  (`…/d9ab88c5-…/workflows/scripts/flux-ventilation-review-r{1,2}-….js`); **r3/r4/r5 under
  `<local agent archive>`**
  (`…-r3-wf_4626b762-4e7.js`, `…-r4-wf_94a78608-b29.js`, `…-r5-lang-units-wf_aeb068cb-f4b.js`);
  **r6 under `…/-Users-skirb-Documents-m0trading-game-draft/ccb8a4ca-6b59-43bd-9aa0-7f17871280c3/workflows/scripts/flux-ventilation-review-r6-wf_b50b2640-6f1.js`**
  — and **r7 in the same dir (`flux-ventilation-review-r7-wf_4deae29e-8be.js`) — the template for
  the next rounds** (≤7-wave structure, R6_NOTE + per-doc r6-fix notes, bilateral-seam recheck,
  the owner-settled drawing-tools DESIGN_SETTLED block; the r6 one additionally has the
  seal-confirmation prompt shape and P1–P19).
- **Waves of ≤ 3 agents** (owner directive — replaces the previous waves of 5), `model:'opus'`
  on every `agent()`, PROSE reports (no schema — the house lesson).
- Per-doc prompts: NEW docs = full review (4 lenses: cross-refs / invariant conformity /
  consistency+house-style / soundness); AMENDED docs = diff-scoped
  (`git -C <wt> diff 7bb8c931b..HEAD -- docs/<file>` + full-file context; 4 lenses:
  integration / cross-refs / freeze / soundness). Round-N note: "round-1/2 findings were fixed;
  judge the CURRENT text fresh; do not re-litigate resolved designs unless the fix itself is
  defective."
- **Units keeps its dedicated deep panel** (owner priority): the 5 lenses U1 algebra+[CallPoly]
  · U2 affine+recomputed rationals · U3 amendment ledger · U4 walls (maximally adversarial) ·
  U5 conformity — **re-run them on v2** at the next round (v2 changed the algebra
  substantially; the lenses have not yet seen the v2 text).
- **Parity agent last** — P1..P13 list is in the r2 script; keep extending it when fixes create
  new cross-doc contracts. Round-3 extended it to **P16** (P14 = app-plane §5c CHUNKS ↔
  host-services/text/collections/display; P15 = en-base i18n ↔ text; P16 = compute §6b
  `layout.*` ↔ display containers); round-4 to **P17** (keybinding two-sided); round-6 to
  **P19** (P18 = the drawing-tools bilateral seam, display §4.7 ↔ app-plane §1/§4/§8b +
  display §14 recap; P19 = units-r5 ↔ compute §3.5 δ-pins + §10 Q7 — same mechanism, same
  vocabulary). The r6 list is in the r6 script (path above).
- **Consumer-completeness lens (owner-added — run from round-4 on)** — a standalone cross-cutting
  agent (roster peer of parity; may share the final wave with it). Named consumer = *rewrite the
  existing drawing tools (trendlines, rects, fibs, position tool, stats tools) as Flux plugins*;
  targets display + compute + app-plane §5 (state). **Verdict semantics differ**: only **WALLS**
  (a plan boundary/doctrine that makes a seam inexpressible) count toward DIRTY at IMPORTANT+;
  **CATALOGUE-À-TIRER** (a primitive merely absent, nothing forbids it — "earns its place by a
  named consumer") is listed SEPARATELY as backlog and does NOT count. On its findings: verify-
  in-source like any other; a verified WALL is fix-now (plan needs a clause, or the boundary
  moves — owner-gated if it is a design change); surface the CATALOGUE-À-TIRER list to the owner
  (never silently drop). Verbatim prompt body (wrap with COMMON; keep `model:'opus'` — fable was
  the round-3-only exception):
  ```
  CONSUMER-COMPLETENESS LENS — consommateur nommé : « ré-écrire les drawing tools
  existants (trendlines, rects, fibs, position tool, outils stats) comme plugins Flux ».
  Cibles : DESIGN-flux-display.md + DESIGN-flux-compute.md (+ app-plane §5 pour l'état).
  Ne demande PAS l'implémentation. Pour chaque seam : le plan SPÉCIFIE-t-il ce qu'il faut,
  ou une frontière/doctrine du plan REND-ELLE le seam inexprimable (= mur) ? Distingue
  explicitement MUR (frontière bloquante → finding) de CATALOGUE-À-TIRER (primitive absente
  mais rien ne l'empêche, "earns its place by a named consumer" → note backlog, PAS DIRTY).

  SEAM 1 — POINTEUR/INTERACTION (display) :
   (a) pointer down/move/up livrés au script comme msg TEA avec position scène — clause ?
   (b) preview live du tracé pendant le drag SANS msg/frame (doctrine des bords) MAIS avec
       suivi visuel : un binding présentation-pure + commit=msg (précédent EditOp app-plane)
       est-il spécifié ? — LE SEAM LE PLUS SUBTIL ; s'il n'existe aucun mécanisme, le drag
       est soit laggy soit inexprimable = MUR.
   (c) hit-test d'un tracé/handle : display le fournit, OU geom.* offre distance point↔segment
       + point-in-rect ? (probablement CATALOGUE-À-TIRER, pas mur — sauf si geom.* est fermé).
   (d) tap-vs-drag/slop, pointer-capture pendant drag, curseur de hover : possédés par qui ?

  SEAM 2 — PROJECTION DATA↔ÉCRAN (frontière display/compute) — LE PLUS À RISQUE :
   le diff compute pose « coordonnées données = affaire du chart ; geom.* = écran seulement ».
   (a) project(dataPt)→scenePt ET unproject(scenePt)→dataPt exposés au script ? unproject est
       CRITIQUE (convertir un clic pixel en (time,price) pour ancrer un point) — s'il n'est pas
       exposé, l'ancrage data-space est un MUR.
   (b) tracés ancrés en données re-projetés automatiquement au pan/zoom/autoscale-Y sans
       re-émission du script — le modèle de rendu le garantit-il ? cite.
   (c) snap/magnet à l'OHLC de la bougie sous le curseur : le script peut-il lire la série
       (bar index → o/h/l/c) ? cite.

  SEAM 3 — ÉTAT/PERSISTANCE (app-plane/host-services) — attendu déjà couvert :
   Model = collection bornée de tracés + sous-record d'édition (collections vec/Tree) ;
   persistance storage:own/shared + codec compact. Confirme ou signale le trou.

  Findings au format maison [SEVERITY] file §sec — claim — EVIDENCE: quote.
  VERDICT: DIRTY (n MURS à IMPORTANT+) | CLEAN. Les CATALOGUE-À-TIRER se listent à part
  comme backlog, ne comptent PAS dans le verdict.
  ```
- Report format (enforced in prompts): `[SEVERITY] file §sec — claim — EVIDENCE: quote`,
  ladder CRITICAL/IMPORTANT/MINOR/NIT, end line `VERDICT: DIRTY (n ≥MINOR) | CLEAN`.
- **After completion**: extract per-agent reports from
  `<transcriptDir>/journal.jsonl` via python3 (labels may not survive — each report names its
  doc; write one file per report in the scratchpad, print the VERDICT lines). Do NOT read the
  raw `tasks/*.output` (truncated/huge).
- **Triage discipline**: verify EVERY finding in source yourself before fixing (agents buffer;
  two r1 agent claims were scope artifacts); DROP manufactured nits with justification;
  fix-now everything real; commit per doc with a `fix(flux-…): r<N> findings — …` message.
- **Editing gotchas**: python3 replace with `count==1` asserts (or grep the exact line first) —
  exact strings include LINE WRAPS; the Edit tool needs the file Read first in-session; beware
  files being long-line French prose.
- Workflow gotchas: no `Date.now()`/`Math.random()` in scripts; commit BEFORE launching;
  `resumeFromRunId` is same-session-only.

## 4. Design state you must NOT re-litigate (settled with the owner)

**FDK** = the name of the whole author-facing API surface (see §1). Units (`meas[u]`, v2): rename from `qty` (collision with sealed `qty ≡ volume[B]`) ·
`[CmpOrd]`/`[CmpEq]` gate on tag identity · explicit mixed wall `D ×/÷ meas[u] → [ErrDim]` ·
time = rate-components only + **the pure-time bridge** (net `{s:+1}` result → `duration`; the
ETA case) · full cancellation → `ratio` · **affine routing through the sealed family
signatures** (δ/spread → delta; order/Σλ=1 → point; free-weight `sum` on points → `[ErrDim]`) ·
gauge-pressure demoted to Q7 · `metric[id]` coexistence per-axis, ≤3 tags on `num` ·
`unit:` meta-head declared (allowlist + [Input] + membership check) · L/ha derived symbols ·
ergonomics = IDE quick-fix (never implicit coercion; uom normalization = opt-in Q5;
Design A generators = later extension Q6). Elsewhere: Metric = **reserved-inert v1**
(pinVenue precedent) · server prerender = publication-time + **write-triggered ISR** for shared
content (never per-request) · transfer progress = `Sub OnTransfer(reqKey, C)` (Recv stays 7
arms) · collation = `coll.sort`/`coll.topK` pinned combinator (string stays out of [CmpOrd]) ·
md-v1 includes GFM tables · media set pins DASH · det-math lot = P1 full-set export (atan2 is
FROZEN, not new) + genuinely new routines (cbrt/erf/…) · **i18n: `en` = sole base locale
(embedded fallback terminal); every other locale — fr included — is a uniform lazy bundle,
no platform privilege** (owner decision).

## 5. Pipeline after the seal (in order, each on owner GO)

1. **Rounds → 2-CLEAN on all 13 docs** (resume with round-3 when the owner un-pauses).
2. **Draft the two lang §3.2.8 A-rules** (NOT in this branch yet, deliberately): `meas[u]`
   (from DESIGN-flux-units v2) and `metric[id]` (from compute §10 Q7 + asset-currency §4.4) —
   A9-caliber amendment texts, each requiring its own owner sign-off; then their own review.
   **Sequencing (owner-settled): seal UNITS FIRST (r5/r6, lang's streak is expendable until
   then); the moment units seals, draft both A-rule texts (+ batch the FDK cosmetic retrofit,
   §1) → owner sign-off each → THEN lang runs its 2 CLEAN rounds covering the current §4.6.3
   bullets + the §3.2.8 A-rules in ONE streak → lang seals once, last.** (Avoids seal-then-break:
   any edit resets a seal, so sealing lang before the A-rules would waste ~2 rounds.)
3. **Merge `flux-api-ventilation` into game-draft** — owner GO only; no deploy (worktree rule:
   never `npm run deploy`; game-draft merges are owner-gated).
4. Downstream (separate mandates, do not start unprompted): server-plane design → first
   consumer = grader; det-math completion lot implementation; collections lot 1 (first package
   after lang per the frozen §12 order).
5. **Drawing-tools FDK additions — 5 SETTLED designs, now DRAFTED into the plans**
   (`a1fc27161` display + `4e203cb41` app-plane). Named consumer = drawing tools as Flux
   plugins. Landing adjustment vs the original note: everything fit in **display + app-plane
   only** (both already 0/2 ⇒ **zero streak damage**; compute NOT edited, keeps 1/2 — the B2
   pixel queries ride the existing `chart:read` grant in app-plane §1, `geom.*` untouched; B4
   is the concretization of the already-sealed `[HoverEdge]` voie (i), no new ctor). The new
   text is round-5 review scope. Each landed the SOTA×Flux recommended option:
   - **B1 cursor** — a declarative host-allowlisted `cursor:` **enum** prop on draw-list
     elements + a **mode-default**; host-applied on hover, 0 msg (strate-b, the `style`/`fit`
     precedent). Lands: display §4.4.
   - **B2 pixel-space** — **NO** script `project`. A host-side **`magnet:` binding** (snaps the
     delivered `(bar,price)` within an R-px radius, correct on lin/log axes) + bounded
     `chart:read` pixel queries `pixelDistance`/`pixelAngle`. Firewall stays: script data-space
     only. Lands: display + compute (`chart:read`).
   - **B3 drag-preview** — a declarative **`drawPreview:` binding**: a shape template
     (line/rect/ellipse/polyline/path) from (anchors, live-pointer), host-rendered
     presentation-pure via `overlay?`, one `Commit(anchors,pointer)` at pointer-up; generalizes
     `viz.brush`; **pointer-source-agnostic** (enables B4). `DragTo`-burst kept for freehand.
     Lands: display + app-plane §8b.
   - **B4 hover** — hover **consumed host-side** (preview via B3 + host crosshair + hover-styles
     B1); **plus** an opt-in **`OnHover(bar,price,C)` throttled at bar-boundary** (the
     `[HoverEdge]`/`OnVisible` edge precedent, never per-frame) for custom script readouts.
     Lands: display §9.
   - **SEAM3 identity** — **dual**: a stable **domain-id** (a `num` monotonic Model counter
     locally; `id.uuidV7`/app-namespaced for `storage:shared`) is the script-facing id in all
     msgs/undo/serialization; **slot/gen = an internal derived index** (`Map id→slot` rebuilt on
     load); §5b's slotmap stays the dense store (references collections' existing `Map`, no
     collections edit). Lands: app-plane §5b. Completes §5b's stated direction.
   - **Drafted 2026-07 on owner GO "draft"** — actual landings: display §4.7 (the three-binding
     bullet next to `viz.brush`) + §14 recap ledger line; app-plane §1 (`chart:read` pixel
     queries), §4 (`tools` contribution fields), §5b (dual-identity wiring replaces the
     deferral), §8b (hover un-deferred via `[HoverEdge]` voie (i)). Sealed docs untouched;
     compute/host-services/asset-currency keep 1/2.

## 6. Quick-resume recipe for a fresh session

1. Read this handoff IN FULL + the memory file (§0 pointer). Never re-litigate §4 / §5.5.
2. `git -C <worktree>/m0trading-flux-apis log --oneline | head -15` +
   `git -C … status` — expect a CLEAN tree, ~88 commits ahead of base `7bb8c931b`
   (r8 fixes: units `f9f9e5d3e`, app-plane `2852b0206`, net `4cd2785f4`, text `91cbe3b1d`,
   i18n `30bf7baa1`, display `9356463d1` + the r8 handoff commit; **origin still `67166715b` — r8 is LOCAL**).
   NB machine layout: this handoff's paths (`m0trading-flux-apis`, `m0trading-game-draft`) are the OTHER
   machine's; here the worktree is created from `origin/flux-api-ventilation` off `siteM0Trading` (cgit
   `<historic remote>`); `game-draft` = the `origin/wyckoff-game-draft` branch.
3. Position: r1–r10 done. SEALED = color, collections, compute. 1/2 = host-services,
   asset-currency, lang (expendable, §5.2), server (r8 CLEAN), **units (r10 CLEAN — mid seal-drive,
   needs r11 CLEAN to seal 2/2)**. 0/2 = net, app-plane, display, text, i18n (r8 DIRTY→fixed).
4. **NEXT (on explicit owner GO only): r9 — owner re-prioritises each round. Default = units FIRST
   again (still 0/2, seal-critical), then the r8-fixed 0/2 docs for their next clean (net, app-plane,
   display, text, i18n), server (1/2 — ONE more clean SEALS it), a collections seal-confirm;
   host-services/asset-currency/lang (1/2) if scope widens.** Author the review script FRESH from §3
   (the r7/r8 script templates live on the OTHER machine, not here — reconstruct from the §3 lenses +
   the R8-layer notes below). **Model = opus, waves ≤3** (fable hit its usage-credit limit mid-r8;
   ≤3 = the opus-era owner cap §3) — or fable/≤7 if credits refill. Structure it units-first (units
   alone in wave 1 if needed). Re-reviews judge whether the **r8 fixes** are SOUND; never re-flag
   what they resolved.
   - **collections** is SEALED — run the **seal-confirmation** prompt shape (the r6 one, §3):
     high bar, a DIRTY *breaks* the seal so findings must be REAL and verified; a CLEAN keeps it
     sealed. Inbound refs to re-confirm: app-plane §5b `Map(id, Handle, N)` (r7 typed it) still
     satisfiable with collections' existing `Map(K,V,N)`/`range`; no collections edit implied.
   - **net / server / text / i18n** are 0/2, untouched since r4 (`30c065d86` net, `693ace496`
     server, `e99005af2` text, `e9571d307` i18n) — full 4-lens reviews (NEW-doc lenses for
     text/i18n/server; AMENDED/diff-scoped for net). A CLEAN → 1/2; two consecutive → seal.
   - **R8-LAYER (the newest fixes — re-reviews judge THESE sound, never re-flag them):** units
     `roc`/`returns` EXCLUDE an affine POINT (`[ErrDim]`, scale-dependent `osc`, symmetric with
     `abs`/`sign`) + point/time-edge precedence + goldens; app-plane the load re-base is now a
     **monotone clamp-up** `max(nextId persisté, max(id)+1)` (no ABA re-mint) + §5b selection = ui-`Handle`
     vs drag = domain-id; net `OnTransfer` reqKey for a download + RFC 6570 L1 position + offline-queue
     overflow; text `valid.form` static-record + grapheme diff/spans + `text.apply` at-cap; i18n CLDR
     embedded-vs-lazy + `textDir` A6-`dir`-as-data + `OnLocale` A0-opening; display `asset:font`
     fallback oracle-scoped + magnet forging caveat. (Below: the R7 layer, still relevant history.)
   - **units** = full + U1–U5 panel; extend the note by the R7 layer:
   — units: the lit bit = a PINNED delta-default table (both orders; single `lit − point`
   exception where delta is ill-formed → point → delta) — a decree, not a uniqueness claim;
   `pow` under the SAME point-operand dispatch as `×/÷` (kills `pow(tempC,2)` and the
   sqrt∘pow laundering); the `⊔` affine-POINT carve-out (bit-dropping join = `[ErrDim]`-class,
   `[ErrRepr]`-join precedent); the `math.*` punctuals routed (`abs`/`sign` on points
   `[ErrDim]`, deltas legal; `floor`/`ceil`/`round` in-scale quantization everywhere; `clamp`
   on the `[CmpOrd]` gate); entrance maps canonicalized by the collision rule at decode
   (`unit:"km·m"` folds ×1000; dimensionless-net `unit:"km·m⁻¹"` = `[ErrInput]`;
   `"°C·point"` legal-redundant); the collision rule covers derived-unit symbols (composite
   canonical FORM); the [CallPoly] point exclusion scoped per-axis (α-gate intact); the pins
   clause corrected ("the WINDOWED family stdev/variance/covar, never the EW names"); the EW
   δ-pins ledgered + `ewmStd → δ(α)` golden.
   — display: reaching the anchor cap COMMITS the gesture (cap-1 = first pose commits); §14
   strata split per binding (cursor strate-b pure; drawPreview presentation-pure outside its
   single commit; magnet = a declared ENTRY policy, in the oracle via the msg).
   — app-plane: `Level`/`Pos` (+ the §8b example) carry `id: num`; §8b `init` gains the
   persisted `nextId` (load re-base max(id)+1); the §8b comment names TWO legal preview routes
   (raw ClickAt draft-in-Model vs the drawPreview binding); §2-undo re-fold reproduces id AND
   handle (bit-exact); the app-namespaced shared id needs a HOST-SUPPLIED author component
   (journalized msg, e.g. from `auth:session`); PixelAngle coincident points ⇒ `C(na)`
   (PixelDist ⇒ 0).
   Lenses judge whether the r7 fixes are sound; never re-flag what they resolved.
   Waves ≤7, fable, PROSE reports. If a doc comes back CLEAN it moves to 1/2 (r9 CLEAN seals).
5. After the round: extract per-agent reports from `<transcriptDir>/journal.jsonl` (python3)
   → verify EVERY finding in source → drop manufactured nits with justification → fix-now →
   commit per doc (`fix(flux-…): r<N> findings — …`) → update the scoreboard HERE + memory →
   report → **STOP and wait for the next owner GO** (apply-then-wait is standing policy).
6. The ladder after units seals: §5.2 (draft the two §3.2.8 A-rules + FDK retrofit, per-rule
   owner sign-off, then the lang rounds) → the wider round for the 9 remaining docs + the
   consumer-completeness lens (§3) → merge on owner GO (§5.3).

**Ready-to-paste owner prompt for a fresh session:**

```
Reprise campagne FDK (Flux API ventilation). Lis EN PREMIER
<worktree>/m0trading-flux-apis/docs/HANDOFF-flux-api-ventilation.md
(worktree flux-api-ventilation — travaille UNIQUEMENT là, jamais dans
m0trading-game-draft), puis vérifie git log/status du worktree et confirme-moi
l'état (scoreboard 2-CLEAN + derniers commits), sans rien lancer.

État attendu : r1–r7 faits+fixés ; branche PUSHÉE sur origin/flux-api-ventilation
(GO owner ; PAS mergée dans game-draft, §5.3) ; SCELLÉS color+collections+compute ;
1/2 = host-services/asset-currency/lang (lang sacrifiable, §5.2 du handoff) ;
units/display/app-plane 0/2 (fixes r7 a89cdadc3 / 58ae845af / 64f770632) ;
net/server/text/i18n 0/2 (intouchés depuis r4).

Règles : revues EN PAUSE tant que je ne dis pas GO ; vagues de ≤7 agents ;
model fable par défaut ; reports en PROSE ; verify-in-source de CHAQUE finding
avant fix ; fix-now ; commit par doc ; MAJ scoreboard handoff+mémoire après
chaque passe ; appliquer-puis-ATTENDRE-mon-GO à chaque passe ; ne re-litige
RIEN du §4 ni du §5.5 ; pas de merge, pas de deploy, pas de push sans mon GO.

Sur mon « GO r8 » : round-8, ORDRE DE PRIORITÉ = units D'ABORD, puis
collections + net, puis le reste (display, app-plane, server, text, i18n)
— recette §6.4 du handoff (cloner le script r7 ; units = full + panel U1–U5
avec la couche R7 ; collections = passe de CONFIRMATION de sceau, high bar ;
net/server/text/i18n = revues pleines 4-lentilles ; display/app-plane = re-revues
R7). Vagues ≤7. Si un doc 0/2 revient CLEAN → 1/2, deux CLEAN consécutifs →
sceau. Au sceau d'units → §5.2 : rédiger les 2 A-rules lang §3.2.8
(meas[u] + metric[id]) + retrofit FDK, chacune sous mon sign-off, PUIS les
rounds lang. Le round consumer-completeness reprendra sur mon GO explicite.
```
