# HANDOFF — Flux S1 : ✅ SCELLÉ 2-CLEAN (record)

**S1 (câblage browser du multi-worker Flux) est SCELLÉ** — cycle 2-CLEAN terminé (7 passes
adversariales, HEAD `e1252dbe`). Ce doc reste le record de la campagne. Worktree `flux-lang`
(`<worktree>/m0trading-fluxlang`), branche `flux-lang`. JAMAIS éditer game-draft,
jamais `git stash`. Chat FR, code/commentaires FR, docs EN.

## Résultat de la campagne (passes 1-7)
- **Passes 1-2** : HIGH no-op flotte NEUTRALISÉ (→ S4 MANDATORY) + 3 LOW fuites post-dispose (browser+node).
- **Passe-3** (`43a39b34`) : LOW — whenIdle couvre la compile différée du set (symétrie register).
- **Passe-4** (`18be9784`) : LOW — acquireSet TOTAL sur `inputs` non-itérable (try/catch → handle no-op).
- **Passe-5** CLEAN + durcissement (`e1252dbe`) : retries non-fini borné (Number.isFinite, 2 flottes) contre
  un HANG ; commentaire runTask précisé ; OOM N-énorme accepté (service clampe min(8)).
- **Passes 6 + 7 = 2 CLEAN indépendantes CONSÉCUTIVES** sur `e1252dbe` ⇒ **SCELLÉ**. Angles re-prouvés :
  1≡N byte-identité, divergence partition↔mono, concurrence SAB, totalité/hang, neutralisation prod AIRTIGHT.
- **Gate final** : test:flux **518/0** · tsc 0 · tsc:worker 0 · layers 430 · build 0 · Playwright flux **3/3**.
- **Reste** : S4 ACTIVATION FLOTTE (push+repaint, MANDATORY — la flotte est capacité MORTE jusque-là) ;
  3 nits by-design NOMMÉS non-défauts (fleetPending champ redondant · xmit COEP re-check deploy-time · flotte
  node sans timeout, test-only). Suite du sprint : sync ⇄ game-draft → S2b (arc #14b) → S2c (bench).

---

## (Archive) Point de reprise pendant la revue — conservé pour trace

## État figé
- **S1a-f COMPLET + vérifié** (câblage browser du multi-worker Flux — cœur mw-core, entrée+flotte
  browser, build, service, headers+CI). Détail : `docs/HANDOFF-flux-sprint-s1.md` + les 3 handoffs
  Fable (`HANDOFF-flux-s1bc/e/f-fable.md`).
- **HEAD flux-lang** = `caf7bb57` (dernier : fix passe-2). **game-draft** = `2c52d514`.
  ⚠ **flux-lang est EN AVANCE** sur game-draft du fix passe-2 (`caf7bb57`) → **un sync final
  flux-lang→game-draft est dû** une fois la revue close (bidirectionnel : game-draft peut avoir
  avancé de relocations F3 `src/` — un autre agent les fait, flux est settled, syncs propres).
- **Gates canoniques VERTS** : `npm run test:flux` **516/0** exit 0 · `npm run typecheck` 0 ·
  `npm run typecheck:worker` 0 · `npm run lint:layers` 430 · `npm run build` 0 (7 checks) ·
  Playwright flux `tests/chart/flux-coi.spec.mjs`+`flux-coi-fleet.spec.mjs` **3/3** chromium.
  ⚠ TOUJOURS capturer l'exit RÉEL (jamais `node --test | grep` nu). Scratchpad HORS repo.

## LA REVUE 2-CLEAN — où on en est
Cérémonial : relecteurs adversariaux INDÉPENDANTS opus (Agent, model:'opus'), READ-ONLY, verdict
CLEAN ou N-findings ; je vérifie leurs claims (ils se trompent parfois), fix-now les VRAIS findings,
gate+commit, puis passe suivante. **2-CLEAN = 2 passes CLEAN CONSÉCUTIVES.**

- **Passe-1 = 3 findings** (commits `f73fc6ea` LOW + `c15ff734` HIGH) :
  - **HIGH — flotte NO-OP en prod** : le runner de service (`runnerFor`) est SYNCHRONE, ne peut pas
    consommer le résultat de flotte ASYNC — le `runCache` de `runFor` cache le mono du 1er pull et
    masque le memo pour la même clé `(cols,rev,cfg)` ⇒ `fleetServes=0`, mono + un lot GASPILLÉ.
    Dormant (acquireSet sans appelant prod). **Décision owner = B (NEUTRALISER)** : `flux-service.ts`
    capOf sonde réelle `enabled:false` (branche flotte dormante) ; **activation gravée MANDATORY en
    S4** (task #8, `SPRINT-flux-completion.md §S4` + commentaires « jusqu'à S4 »). Le mécanisme du fix
    S4 = au lot flotte résolu : invalider le runCache pour `(cols,rev)` + repaint hôte → re-pull → le
    memo sert ; puis ré-activer capOf + brancher acquireSet. Gate S4 = `fleetServes>0` via compute→runFor.
  - **2 LOW** : fuites post-dispose BROWSER — `mw-fleet-browser.ts` killWorker garde `disposed` ;
    `flux-service.ts` dispose pose `fleetDisposed` court-circuitant ensureFleet.
- **Passe-2 = 1 finding** (commit `caf7bb57`) : le fleet NODE (`workers.ts`) ne miroitait pas la garde
  → killWorker + respawnDeadLocked gardent désormais `disposed` (+ test 2c). Passe-2 a VÉRIFIÉ les
  résolutions passe-1 correctes+complètes ; reste propre.
- **Passe-3 = EN COURS** (agent id `a915b6640398008db` — sa complétion FIRE une task-notification avec
  son verdict). Elle vérifie passe-1+2 et chasse du neuf (interaction M2b-2×S1e, cost/scheduler,
  cohérence stats, cycle de vie/fuites, totalité).

## QUOI FAIRE au retour de la passe-3 (et des suivantes)
1. **Lire le verdict** (dans la task-notification). **VÉRIFIER chaque finding** moi-même (lire le
   code cité) — ne pas fix un faux finding, ne pas manquer un vrai.
2. **Si findings** : fix-now les VRAIS (mutations dans flux-lang, pas game-draft), gate canonique
   (exit réel), commit granulaire FR `fix(flux): revue S1 passe-N …`. Le streak CLEAN RESET → il faut
   2 passes CLEAN consécutives APRÈS le dernier fix.
3. **Si CLEAN** : c'est +1 au streak. Lancer la **passe suivante** (relecteur frais, même prompt-style
   que passe-3, en listant les résolutions déjà actées à NE PAS re-litiger). **2 CLEAN d'affilée ⇒
   2-CLEAN ATTEINT.**
4. **À la clôture 2-CLEAN** : (a) MàJ mémoire (`project_flux_optimizer_priority`/`project_flux_lang_impl`)
   — S1 fait + 2-CLEAN + la tâche S4 activation-flotte mandatory ; (b) **sync bidirectionnel
   flux-lang ⇄ game-draft** (publier la revue) ; (c) rapport final. **MERGE game-draft = GO owner ;
   JAMAIS de deploy.**

## Le reste (hors revue)
- **Task #8 — S4 ACTIVATION FLOTTE (push+repaint) MANDATORY** : sans ça la flotte de S1 est capacité
  MORTE (neutralisée). À faire au câblage chart S4. Détail : `SPRINT-flux-completion.md §S4`.
- **Deferred nommés (audit déjà fait)** : mw-worker.ts hors tsc (accepté, wrapper trivial) ·
  InstancePool/IDB-partitionné/single-set-flotte (follow-ups perf) · format xmit.json (vérifié via
  recherche web, re-check deploy-time) · `/chart` entier sous COEP (vérif deploy-time). Rien de
  traitable-maintenant qui traîne.
- **Suite du SPRINT** (post-revue, `SPRINT-flux-completion.md`) : S2 petites (G color §15, revue
  arc+Paren `f67e4621`, bench oisiveté) → S3 P&F (worktree dédié chart) → S4 (window-aware + ACTIVATION
  FLOTTE) → S5 builtins.

## Sync : état des worktrees
Un AUTRE agent fait les relocations F3 (`X/ → src/X/`) dans game-draft. Flux est déjà settled (dans
`src/flux/`), donc les syncs sont propres (changements non-chevauchants ; conflits build.mjs résolus
en combinant). Sens sûr pendant qu'un agent tourne dans un worktree : merger seulement DANS l'autre
(lecture du tip, pas du working tree). Ne PAS merger dans game-draft s'il est sale (WIP d'un autre
agent) — git refuse, ne pas forcer.
