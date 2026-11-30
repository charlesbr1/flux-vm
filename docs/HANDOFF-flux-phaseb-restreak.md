# HANDOFF — Flux phase-b : grand re-3-streak (validation finale), reprise

> **Statut au handoff** : worktree `m0trading-fluxphaseb`, branche `flux-phaseb`, HEAD `fc3c78de`. **DESIGN-ONLY** (jamais push/deploy/upload sans ordre user). Toute la **fondation Flux est intégrée** ; il reste **UNE tâche** : terminer le **grand re-3-streak** (validation finale, en cours, mi-LANG). Pause forcée par une **limite de session** (subagents bloqués jusqu'à **7:50am Europe/Paris**).

---

## 0. MANDAT (règles dures — relire AVANT d'agir)

- **Worktree ISOLÉ obligatoire** : travailler DANS `<worktree>/m0trading-fluxphaseb` (chemins absolus + `git -C`). **JAMAIS** toucher `m0trading-game-draft` (partagé, 5+ agents concurrents). **JAMAIS** `git stash`/checkout/-b/switch/reset dans le dir partagé.
- **DESIGN-ONLY** : on n'édite que les `docs/DESIGN-flux-*.md`. **Jamais** push/deploy/upload sans ordre explicite.
- **Commit par étape logique** : 1 commit / passe ; stage UNIQUEMENT tes fichiers (`git commit -o <file>`, **jamais `-A`**). Messages finissant par `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.
- **Workflows = sortie PROSE** (pas de schéma StructuredOutput — il a calé 2× ; prose = robuste). Agents `model: 'opus'`. **Prompts en ANGLAIS sans apostrophe ni backtick** dans les strings `.mjs` single-quote (sinon parse error). Les agents lisent les docs FR + rapportent.
- **SÉRIEL** : un seul Workflow à la fois (rate-limit). **Jamais éditer un doc pendant qu'un workflow le LIT** (état incohérent pour les relecteurs).
- **`python3`** pour extraire la synthèse d'un workflow (`/private/tmp/claude-501/…/tasks/<id>.output`, champ JSON `result.synth`).
- **Vérifier en source soi-même** chaque finding d'un agent avant de l'accepter (les greps des agents sont parfois périmés ; j'ai attrapé ≥2 faux/sur-claims ainsi).

## 1. CE QUI EST FAIT (ne pas refaire)

- **Inventaire des 13 trous : CLOS** (G1→G13 tous intégrés, sessions antérieures + celle-ci).
- **3 gaps post-inventaire trouvés + intégrés cette session** : **G14** capture lambda/closure (lang §3.2.3 : second-class + capture lexicale pure ; `3b4e9309`), **G15** patron de test d'app (app-plane §2 + lang §16/§4.6.4 ; `267422ff`), **G16** surface de confiance runtime (app-plane §3 révocation+audit + net §2.2 ; `e5687fec`).
- **Note toolchain = TypeScript** (lang §7.2 ; `1c44b24d`) + **doctrine de conception multi-axes & SOTA** (lang §0(6) + écho app-plane §1 ; `c66c18bf`).
- **4 passes profondes** (warm-up avant streak) → 11 défauts fixés (5 commits).
- **Tout est dans le tracker** `/.scratch_review/REVIEW-flux-gaps-sota.md` (sections A→F : A scope, B inventaire, C méthode, D statut/13 gaps, **E état du re-3-streak**, **F les 3 gaps post-inventaire**). C'est la SOURCE DE VÉRITÉ de l'avancement, robuste à la compaction.

## 2. CE QUI RESTE : LE GRAND RE-3-STREAK (tâche #8)

**Mandat user** : « 3 streak at the end » + « strict rigor all the way ». **Ordre de dépendance** : **LANG → APP-PLANE → NET → COMPUTE → DISPLAY**. **Par plan** : 3 rounds CLEAN **consécutifs** de thrusts DISTINCTS — **T1** grammaire/conformité/cross-ref · **T2** soundness/additivité/I7/pare-feu/totalité · **T3** complétude/cross-doc/clean-spec/dead-orphan. **Un round DIRTY (même 1 MINOR réel) reset le streak du plan à 0** → fixer en source + commit + **re-run depuis T1** (cycle complet, pas seulement le thrust fautif).

**Discipline du round** (round-runner `_wf_restreak.mjs`, 5 lentilles Opus + synthèse, prose) : DROP les nits manufacturés ; un SEUL vrai défaut = DIRTY ; la synthèse peut OVERRIDE une lentille DIRTY qui re-litige une ancre vérifiée. **Vérifier chaque finding en source soi-même.**

### Position EXACTE de reprise (LANG, mi-streak)

| Round | Thrust | Verdict | Note |
|---|---|---|---|
| R3 | T1 | CLEAN | streak 1/3 |
| R4 | T2 | DIRTY→fix | `[DiffAbsolute]` display §6.3→§7.4 (`e520f2dd`) ; reset |
| R5 | T1 | DIRTY→fix | WalletEvent dangling + C28 roster (`f0788790`) ; reset |
| R6 | T1 | DIRTY→fix | C28-contradiction (**ma régression du fix R5**) + bare §6 + changelog (`7b9e1d37`) ; reset |
| R7 | T1 | DIRTY→fix | charges ctor bare-lowercase TxLifecycle/InviteLifecycle non-conformes C30/C31 (`ab3b49b3`) ; reset |
| R8 | T1 | **CLEAN** | backlog vidé ; synthèse re-vérifie tout en source ; streak **1/3** |
| R9 | T2 | DIRTY→fix | `couche de commandes app` §8.6→§8 (`2e6453f4`) — **R8-T1 l'avait MANQUÉ** ⇒ la variance T1 rate des cross-ref ; reset 0/3 |
| — | — | — | **⛔ ESCALADE : audit cross-ref EXHAUSTIF** `_wf_lang_xref_audit.mjs` lancé → **2/5 plages CLEAN** (L1-300, L700-900) + **3/5 FAILED** (limite de session) ; spot-checks manuels des zones non-auditées (§8.6/§4.6.5/§4.1.5) = clean ⇒ **backlog cross-ref LANG vraisemblablement VIDÉ** |

**État : LANG = 0/3** (R9-T2 fixé, reset). Le round-runner CONFIG est resté à `ROUND='RS-LANG-R9'`/`THRUST='T2'` — **à remettre à un T1 frais avant relance**.

## 3. RECETTE DE REPRISE (après reset session 7:50am) — pas-à-pas

1. **Confirmer le backlog cross-ref vidé** : reprendre l'audit exhaustif —
   `Workflow({scriptPath: '<worktree>/m0trading-fluxphaseb/.scratch_review/_wf_lang_xref_audit.mjs', resumeFromRunId: 'wf_a7d44bf7-fa0'})`
   (cache les 2 plages CLEAN, re-run les 3 FAILED [L300-520 §3.2.9-§4.1 · L520-700 §4.1.5-§4.6 · L900-end §8.6-§17] + synthèse). Extraire `result.synth`, **vérifier chaque défaut en source**, fixer (commit par groupe). *(Mes spot-checks manuels de §8.6/§4.6.5/§4.1.5 = clean, donc peu de résidu attendu.)*
2. **Re-run le streak depuis T1** : éditer `_wf_restreak.mjs` CONFIG → `ROUND='RS-LANG-R10'`, `THRUST='T1'`, `DOC_LABEL='LANG'`, `DOC_PATH=…lang.md`. Commit le CONFIG+tracker. `Workflow({scriptPath:'…/_wf_restreak.mjs'})`. Lire `result.synth`.
   - **CLEAN** → streak +1 ; avancer le thrust (`THRUST` T1→T2→T3, `ROUND` ++). **3 CLEAN consécutifs = LANG validé**.
   - **DIRTY** → fixer en source (commit) + re-run **T1** (reset).
3. **Plan suivant** : passer à **APP-PLANE** (`DOC_LABEL='APP-PLANE'`, `DOC_PATH=…app-plane.md`, `ROUND='RS-APP-R1'`, `THRUST='T1'`). Le round-runner a un map `CAMPAIGN[DOC_LABEL]` couvrant les 5 plans (déjà écrit). Puis **NET → COMPUTE → DISPLAY**.
4. **À chaque round** : mettre à jour le tracker §E (round/verdict/fix-hash) + commit (durable, robuste compaction).

## 4. GOTCHAS DURABLES (le streak les a tous rencontrés)

- **La variance fresh-eyes T1 rate des cross-ref** : R8-T1 CLEAN mais R9-T2 a trouvé un cross-ref que T1 avait raté ⇒ l'**audit exhaustif** (énumère CHAQUE réf, pas d'échantillonnage) est le bon outil pour vider le backlog d'un coup. Sinon le streak dribble 1-2 défauts/round.
- **Classe de défaut #1 = cross-ref right-doc/wrong-number** : une réf `§N`/`item N` qui résout à une section EXISTANTE mais SANS le contenu cité (la maison définitionnelle est ailleurs). Ex. fixés : `[DiffAbsolute]` (§6.3 l'utilise, défini §7.4) ; `net:fetch §6`→`item 6` ; `chain:read net §6.4`→§6.2/§6.3 ; `net §11`→§6.3 ; `§2c/§2d`→`cadre Produit (2)(c)/(d)` ; `couche de commandes app §8.6`→§8 ; bare `§4`→`app-plane §4`.
- **Classe #2 = type dangling** : un `msg(TypeName)` jamais déclaré. Ex. `WalletEvent` (fixé : déclaré inline comme son jumeau `TxLifecycle`).
- **Classe #3 = conformité de charge ctor** : sous C30 (`field = [IDENT ":"] kindExpr`) une charge bare-lowercase (`Submitted(hash)`) parse comme un TYPE qui dangle ; il faut `hash: string`. Fixé sur TxLifecycle/InviteLifecycle (les contrats host-poussés normatifs). Le §8 `Msg { Tick(dt) }` pré-campagne = shorthand illustratif **hors-remit**, laissé.
- **Classe #4 = clean-spec changelog** : `(corrigées : OLD→NEW)` = voix this-session (dé-changelogé l.29). À DISTINGUER de l'idiome settled `« était illégal → devient légal »` (narration d'additivité, NE PAS toucher).
- **Classe #5 = sweep non-balayé** : un roster/énumération qu'un amendement a étendu sans balayer (ex. C28 roster omettait les têtes de module C32 ; fixé).
- **⚠️ Vérifier toute AJOUTE contre le contrat existant** : mon fix R5 (C28) a AJOUTÉ « hors des cinq slots de liaison » qui CONTREDISAIT §4.1.1/C32/§4.6.5 (« IDENT libre dans les cinq slots ») → régression attrapée par R6. Leçon : un ajout clarifiant doit être cohérent avec les sites existants.
- **DROP** : nits manufacturés, re-litigations d'ancres vérifiées (ex. `app:launch`-vs-Tier-0 = pré-existant non-touché par la campagne ; `2024-25` = fait de sécurité réel, pas un date-stamp ; le `(corrigées:)` avait été DROP en R2 puis re-accepté en R6 avec un argument affiné — distinguer changelog vs additivité-narration).

## 5. OUTILS (tous dans `/.scratch_review/`)

- **`_wf_restreak.mjs`** — round-runner paramétré (éditer `ROUND`/`THRUST`/`DOC_LABEL`/`DOC_PATH` + `CAMPAIGN[DOC_LABEL]` map déjà écrit pour les 5 plans). Prose, 5 lentilles + synthèse.
- **`_wf_lang_xref_audit.mjs`** — audit cross-ref/dangling/clean-spec EXHAUSTIF (5 agents par plage de lignes). Run partiel `wf_a7d44bf7-fa0` (reprendre via `resumeFromRunId`).
- **`REVIEW-flux-gaps-sota.md`** — tracker (SOURCE DE VÉRITÉ de l'avancement, §E re-streak + §F les 3 gaps).
- Scripts de revue par-gap (`_wf_sota_lambda.mjs`, `_wf_sota_apptrust.mjs`, etc.) — déjà consommés, archive.

## 6. FICHIERS DESIGN (les 6)

`docs/DESIGN-flux-lang.md` (master v1, ~1180 l.) · `DESIGN-flux-app-plane.md` (4ᵉ plan TEA) · `DESIGN-flux-net.md` · `DESIGN-flux-compute.md` · `DESIGN-flux-display.md` · `DESIGN-flux-asset-currency.md`.

---
**Reprise en une ligne** : remettre `_wf_restreak.mjs` à `ROUND='RS-LANG-R10'/THRUST='T1'`, reprendre l'audit (`resumeFromRunId: 'wf_a7d44bf7-fa0'`) pour confirmer, puis dérouler le 3-streak LANG→APP-PLANE→NET→COMPUTE→DISPLAY, en mettant à jour le tracker §E à chaque round. DESIGN-ONLY, commit par étape, vérifier en source.
