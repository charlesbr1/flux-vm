# DESIGN-p7-xwindow — P7 « FENÊTRES » : détachement multi-fenêtre (§13/§13bis)

S0 GELÉ 2026-07-22 (rulings propriétaire du même jour). La mother spec est
`DESIGN-liquid-layout-engine.md` §13 (détachement) + §13bis (modèle multi-contexte) +
§16.2 (aplatissement mobile) — CE document ne la re-paraphrase pas : il fixe le périmètre
v1, la découpe, les preuves et les contraintes héritées. En cas de doute, la mother spec
gagne ; toute divergence est un défaut de sceau.

## Rulings S0 (owner, 2026-07-22)

- **R1 — hub v1 = WORKSPACE-ONLY.** Le hub naît avec l'état workspace autoritaire (store +
  IDB + présence) seulement. La migration du FEED (`chart/live.ts` SharedWorker 5m + le
  retrait des deux ponts `window.*` — invariant fondation 5) est la tranche **S7** de P7,
  scellée séparément — jamais couplée au gros œuvre multi-contexte.
- **R2 — cache d'indicateurs : la part WORKER-SAFE dans P7** (tranche S7, la classe
  `timeAt` exclue nommément — le mur documenté `chart/indicator-engine.ts:17-24`) ; la
  résolution complète (« sérialiser le calendrier, pas la fonction ») reste un chantier
  nommé APRÈS P7, hors campagne.
- **R3 — détachement v1 : les DEUX déclencheurs.** Menu du pane (tranche S4, fiable
  partout) + drag au-delà du bord d'écran (tranche S6, avec Window Management API et son
  fallback re-dock). Aucun narrowing du §13.
- **R4 — découpe validée** (ci-dessous).

## Contraintes héritées (décisions DÉJÀ prises ailleurs — ne pas re-décider)

- **COI par-chemin DÉJÀ LIVRÉE** (S1f flux, `xmit.json`) : la page chart est
  cross-origin-isolated en prod ; le SCRIPT du hub portera son propre COEP+CORP comme les
  workers de la flotte (motif `xmit.json` existant, prouvé par
  `tests/chart/flux-coi-fleet.spec.mjs`). Le hub lui-même n'exige PAS la COI (aucun SAB au
  hub v1) → dev/e2e sur serve-sources (sans headers) fonctionnent tels quels.
- **Bootstrap satellite par URL+nonce** (`?role=satellite&ws=…&parent=…&handoff=<nonce>`) —
  l'identité dans l'URL, l'état récupéré du hub par nonce ; jamais `opener` (§13bis).
- **L'interaction ne traverse JAMAIS la frontière de fenêtre** : physique/peau (§5) et
  deltas par frame restent locaux ; seul le layout settlé (commit-at-release §12) atteint
  le hub. Invariant TESTÉ par tranche, pas prose.
- **Chaque fenêtre enfant monte SON pointer-adapter complet** — y compris le refus
  contextmenu ctrl-flavoré root-wide (leçon P6, mémoire
  `macos-ctrl-chord-native-contextmenu` : sans lui, le chord meurt sous le menu natif macOS
  et les teardowns e2e headed wedgent 300 s).
- **GPU par contexte** : données partagées (hub, CPU), rendu local — jamais de partage de
  textures cross-fenêtre. Un satellite est un client de rendu complet (contexte WebGPU
  propre).
- **Déterminisme** : le reducer (`layout-store`) est PUR et tourne bit-identique hub-side
  et client-side (la copie optimiste) — la fondation du rebase. Le fold §13bis-ready de
  P6-S1 est la référence ; aucune source d'entropie côté hub (le `rev` est le seul ordre).
- **SharedWorkerHub = SEUL backing v1** ; mode dégradé = Worker dédié par onglet + lock
  `wos-db-writer` (PAS de LeaderWorkerHub — démis en contingence, §13bis). Les baselines
  plateforme (MessagePort `close` Firefox/Safari, SharedWorker Android) se RE-VÉRIFIENT à
  l'implémentation, tranche S3.

## Découpe (R4) — chaque tranche : matrice node write-time + mutants + témoin + sceau 2-CLEAN

- **S1 — HUB-CORE PUR** — ✅ **SCELLÉE 2-CLEAN 2026-07-23** (bloc handoff « P7 S1 SEALED »,
  12 commits `8d6f0eba2` → `e2b1b912e`). Livré : `hub-protocol.ts` (7 messages, le commit
  diffusé = l'ack, l'état ne traverse que welcome, PORTE TOTALE de l'union fermée 29 kinds
  prototype-proof + refus tableaux-comme-Records) + `hub-core.ts` (reducer hébergé zéro
  fork, applied synchrone / persists pipelinés db-writer, filigrane durable, gate lint sur
  les kinds à payload verbatim, fail-stop→superseded, drain doux hub-side, compactions
  sérialisées à quiescence, stance éphémère durable-gelé, filet de survie du worker).
  Découpe réelle : le version-skew HUB (drain) a atterri ici ; le ring applied-not-durable
  et la re-soumission à régression sont S2 (client) — les filigranes émis par S1 en sont
  le socle. 9 passes (6 payantes), 17 mutants, 277 tests, full check 13 896/0.
- **S2 — CLIENT OPTIMISTE** — ✅ **SCELLÉE 2-CLEAN 2026-07-23** (bloc handoff « P7 S2
  SEALED », 17 commits `cd24dbecf` → `f80f6c8c9`). Livré : `hub-client.ts` (invariant
  unique, ack O(1) identité stable, fast-path whitelist de champs, ring 2-files, régression
  intégrale, offline-first, gate welcomed) + les TROIS portes client totales (commit
  isCommandShaped, welcome isLayoutStateShaped, durable borné) + la marche d'arbre UNIFIÉE
  budgétée (anti-DoS DAG, ferme un défaut latent de S1). 15 passes (13 payantes — 3 HIGH),
  24 mutants, 285 tests, full check 13 930/0. Conception d'origine ci-dessous, conforme au
  livré :
  · **Invariant unique** : `optimistic ≡ fold(canonical, pending en ordre seq)` ;
    canonical = welcome.state + fold du flux commit en ordre rev (bit-identique au hub).
  · **Ack O(1) identité stable** (associativité du reducer pur) : l'ack (= commit écho,
    FIFO ⇒ tête de file) déplace la frontière canonical/pending SANS recalcul ni
    changement d'identité d'état — zéro churn de rendu, la session solo ne recalcule
    jamais. seq ≠ tête ⇒ resync défensif.
  · **Fast-path de commutation** : commit étranger non-structurel à pane-set disjoint de
    TOUS les pendings → apply direct sur l'optimiste (O(1), zéro rebase — deux fenêtres
    draguant des floats différents) ; sinon rebase(canonical, pending) du layout-store
    (zéro fork) ; dropped → événement animate (la vue SETTLE, jamais de téléportation).
    Reject (FIFO tête aussi) : drop + rebase + animate.
  · **Ring pow2 2-segments** (0 alloc régime établi) : PENDING (non-acké, replayé) →
    ACKED(rev) (retenu, non replayé) → purgé à `durable{revD} ≥ rev`.
  · **Régression** (`welcome.rev < lastSeenRev`) : TOUT le ring → PENDING, re-soumis en
    ordre sous seqs frais ; reconnexion normale : seul PENDING se re-soumet. Convergence
    des doublons PAR CONSTRUCTION (ids mintés ⇒ dup structurel refusé puis droppé ;
    ops positionnelles idempotentes par valeur — la raison profonde du §12bis).
  · **Offline-first** : dispatch applique localement (refus local = retour direct sans
    submit) ; le ring EST la file, flush au connect — la connexion est une optimisation
    de durabilité, jamais une porte de l'interaction.
  · **Version-skew côté client** (le hub-side a atterri en S1) : welcome.buildSeq > mien
    ⇒ flag 'stale-build' (bannière — jamais de force-reload) ; superseded ⇒ événement
    needsReconnect (la mécanique de reconnexion = S3).
  · **Contrat de rendu** : onChange {state, structural, scopePaneIds|null, droppedCmds,
    animate} — fast-path ⇒ re-rendu local aux panes touchés.
  · **Preuves** : ÉNUMÉRATION EXHAUSTIVE des entrelacements (2 locaux × 2 étrangers, tous
    les ordres) → convergence byte-golden ; fast-path prouvé par compteur de rebase (0
    sur disjoints) ; ack identité (référence inchangée) ; doublons structurel/positionnel ;
    purge ≤ revD ; golden 2-runs ; mutants (commute retiré, purge > revD, ordre resubmit
    brouillé, ack-qui-rebase, ring-qui-replaie-ACKED).
  · Pré-lectures avant le 1er octet : rebase() exact (layout-store ~:597), BootedLayout
    (boot-layout.ts — la surface que S3 substituera).
- **S3 — CÂBLAGE RÉEL** : SharedWorker + ports + présence (MessagePort `close` +
  tombstones Web Locks `wos-win:<ctxId>`) + leader (préférence fenêtre visible via
  re-candidature `visibilitychange`, release au `freeze`, `steal:true` après k signaux
  manqués) + roster ; `chart-boot` devient CLIENT du hub. ★ **ANCRE DE TRANCHE : une
  fenêtre seule = BYTE-PARITY comportementale avec l'actuel** (le motif N=1 de P6-S3) —
  témoin + goldens avant tout octet N>1. Re-vérif baselines plateforme ICI.
  · **★ ANCRE ✅ LIVRÉE (2026-07-24) — LE GATE 3×2/2 VERT consécutifs** : (6a)
    hub-worker-entry (programme tsc worker, lib webworker ; geometry realm-purifié) ·
    (6b) rider `?hub=1` (URL SOURCE .ts type module — contrat serveur) · (6c)
    `tests/chart/hub-anchor-parity.spec.mjs` (golden boot au REPOS NOMMÉ seed-toolbar,
    script N=1 split/float/move, undo/redo pas à pas, durabilité §13bis à travers reload
    sondée sur l'ARTEFACT IDB en rev relatif) + **GATE D'HYDRATATION** payé par le gate
    (course seed-toolbar vs welcome : le modèle hub est livré HYDRATÉ — premier signal
    roster/stale-build/needs-reconnect, roster suit le welcome en FIFO, zéro timer).
    Leçons + commits détaillés au handoff. ★★★ **ANCRE SCELLÉE 2-CLEAN (2026-07-24)** —
    6 passes : p1 PAYANTE (superseded porte byBuildSeq → stale-terminal ; WirePort.close ;
    gate roster|stale-build ; URL versionnée ?b=) · p2 CLEAN · p3 PAYANTE (boucle FENCING →
    borne « le progrès = la frame welcome ») · p4 PAYANTE (crash-loop → crédit-close par
    époque welcomée) · p5 CLEAN (table d'états deux-compteurs) · p6 CLEAN (angles
    orthogonaux). La politique de reconnexion finale : stale=terminal ; needs-reconnect
    borné à 1 retry sans welcome ; close ré-arme sur crédit 1×/époque welcomée ; welcome
    remet tout. Rulings actés : terminaison du worker fencé → S3ter ; pend-sans-welcome →
    stance S7.
  · **Sous-tranche TRANSPORT — ✅ SCELLÉE 2-CLEAN 2026-07-23** : `hub-transport.ts`
    (WirePort seam normalisé ; `connectClient` ; `createHubServer` survivant la course de
    boot async par buffer pré-bind + flush FIFO, removal-=-drop ; `wrapBrowserPort`
    DOM-free) + 14 témoins sur de VRAIS MessageChannel node + api-check. 7 passes Opus
    (5 LOW payés — FIFO serveur direct, arêtes lifecycle, double-add discriminant,
    bind-attached boot-window, dispose-coupe-la-voie-d'envoi — puis 2 CLEAN consécutifs),
    11 mutants tués T1→T9+M18, équivalents documentés au handoff.
  · **Tranche S3bis ÉPOQUE DE LIGNE — ✅ SCELLÉE 2-CLEAN 2026-07-24** : riders sur 6 modules
    (MetaRecord/line() fencé strict-avant-service ; welcome.line ; bi-clé client sentinelle
    -1 ; noticeNewerBuild ; IDB v2 cède-au-neuf + close() ; boot-layout dégradé-lecteur) +
    batterie hub-epoch 12 témoins (THE HOLE : fourche qui dépasse lastSeen → régression).
    7 passes Opus (1 MED + 8 LOW payés, p6+p7 CLEAN), ~32 mutants tués.
  · **Sous-tranche LEADER — ✅ SCELLÉE 2-CLEAN 2026-07-24** : `hub-leader.ts` (latch Web
    Locks sur le seam présence, verbes candidate/recandidate/resign/reportMissed(accused?)/
    dispose, époque monotone anti-grant-fantôme, compte scopé à l'accusé — ruling p1) +
    15 témoins + pin. 4 passes Opus (p1 ruling + 1 LOW, p2 2 LOW adéquation, p3+p4 CLEAN),
    ~20 mutants tueurs + ~12 équivalents classés.
  · **Sous-tranche PRÉSENCE + ROSTER — ✅ SCELLÉE 2-CLEAN 2026-07-24** : `hub-presence.ts`
    (seam waitAcquire signal-first/abort/steal/lost + twin FIFO fidèle navigator.locks,
    hold steal-acquire, watch grant=mort cancel-safe) + riders protocole/core/client
    (funnel detach unique deux-filets, roster éphémère change-only welcome-first, portes
    jumelles symétriques cap 256, flip offline persistant). 9 passes Opus (7 payantes :
    1 MED portes-jumelles-ctxId + 12 LOW adéquation ; p8+p9 CLEAN), ~36 mutants tués,
    LOI D'ASSEMBLAGE hold-avant-hello épinglée. Design d'origine (historique) : filet (b) §13bis =
    tombstone `wos-win:<ctxId>` en patron nœud-éphémère — la fenêtre le TIENT à vie
    (waitAcquire bloquant), le hub pose un WAITER ABORTABLE (être accordé = la mort →
    release immédiat + detach ; cancel() si le close transport arrive avant — idempotence
    croisée, premier arrivé gagne). Extension additive du seam lock : `waitAcquire(name,
    {signal, steal}) → lease|null` (le try-acquire de db-writer ne suffit pas) ; twin
    mémoire à file FIFO de waiters + abort + steal. 2 riders protocole ADDITIFS :
    `presence` (client→hub, visible:boolean strict — publié dès le connect, jamais d'état
    « inconnu ») et `roster` (hub→client, array borné cap dur, ctxId isSafeId) — checklist
    des 7 pièges filaires AUX DEUX portes. Roster ÉPHÉMÈRE foldé dans le hub (jamais
    reducer/IDB — un mort ne persiste pas), rediffusé AU CHANGEMENT seul (attach/detach/
    flip visible), scratch-message réutilisé. Sémantique leader (ligne 504, pour la
    sous-tranche suivante) : « k signaux manqués » = travail leader non-acké COMPTÉ PAR
    L'APPELANT (zéro heartbeat normatif, zéro timer dans le mécanisme) →
    `reportMissed(accusedCtxId)` → steal:true ; le volé voit lease.lost → démission ;
    re-candidature visibilitychange = abort du request pendant + re-request ; freeze →
    release, resume → re-request. RULING sceau leader-p1 (2026-07-24) : le compte est
    SCOPÉ AU LEADER ACCUSÉ — k signaux doivent accabler UN règne ; les griefs bancarisés
    contre un règne mort n'accablent jamais son successeur frais (changement de clé ⇒ le
    compte repart à 1 ; sans clé = tallying grossier trans-règnes, documenté plus faible).
    L'assemblage passe le ctxId du leader régnant.
  **POINTS OUVERTS HÉRITÉS — TOUS RULÉS 2026-07-24 (designs figés + calendrier) :**
  · **ÉPOQUE DE LIGNE (hérité S2 p4/p7) → tranche S3bis, AVANT l'ancre.** Le trou : rev seul
    est aveugle quand la nouvelle ligne DÉPASSE lastSeen (respawn à 90, repousse à 105, client
    parti à 100 : pas de régression détectée, ses ACKED [91..100] perdus puis purgés). Design
    Raft-term minimal : `line` entier au meta du store durable, INCRÉMENTÉ À CHAQUE BOOT DU
    WRITER (un writer ne peut pas savoir ce qu'il a perdu — pas de détection), persisté dans
    la transaction de boot AVANT le premier welcome, sous le lock writer (jamais deux lignes
    concurrentes). Porté par le SEUL welcome (le port est ligne-stable — changer de ligne =
    mourir = close = reconnect). Client : `lastLine` ; régression ssi `line ≠ lastLine ||
    rev < lastSeen` → le chemin S2 scellé inchangé. STANCE ÉPHÉMÈRE : pas de bump (ne peut
    pas persister) et DÉJÀ SÛRE — durable gelé à bootRev ⇒ zéro purge ⇒ le ring retient tout.
    Avant l'ancre car c'est une FORME DE FIL (toutes les formes avant de figer l'assemblage).
  · **VERSION-SKEW, topologie (hérité S1) → rider core en S3bis, assemblage à l'ANCRE.** URL
    stable = impasse (le successeur ne peut pas naître sur l'URL du mourant tant qu'un vieux
    port vit). Design : URL de worker VERSIONNÉE (hash de contenu, patron build maison) — le
    neuf naît immédiatement, le chevauchement est sérialisé par `wos-db-writer` (le neuf boote
    en stance éphémère S1) ; + annonce `wos-bus:build {buildSeq}` au boot neuf, le VIEUX hub
    (worker, BroadcastChannel) écoute → soft-drain S1 existant (rider additif
    `noticeNewerBuild(buildSeq)`, même chemin interne que le hello-trigger, qui RESTE en
    ceinture-bretelles). Zéro polling.
  · **PROMOTION ÉPHÉMÈRE→DURABLE (hérité S1) → tranche S3ter, après l'ancre / avant S4.**
    Rien ne terminait la stance « transitoire ». Design : l'assemblage pose `waitAcquire
    ('wos-db-writer', {signal})` (le seam présence — zéro polling) ; à l'accord : IDB
    inchangé depuis notre boot ⇒ JOURNAL-FORWARD du tail appliqué retenu en mémoire (même
    ligne, appends idempotents, zéro dérangement) ; IDB avancé (vraie fourche) ⇒
    AUTO-SUPERSEDE → reconnexions → line++ (S3bis) → régression intégrale S2. Rider core :
    rétention du tail quand writer===null (borne `ephemeralTailCap` documentée, au-delà
    auto-supersede préventif) + verbe `promote(writer)`. Dépend de S3bis. Node-testable.
    **DESIGN FIN FIGÉ (2026-07-24, post-sceau d'ancre) :**
    (a) `db-writer.ts` — `adoptDbWriter({store, lease, expectLine, expectDurableRev})` →
    `{writer} | {forked: true}` : relecture du prédicat SOUS le lease déjà tenu (le lock est
    à nous — relecture ferme, les tx du mort sont abortées par la plateforme) ; inchangé ⇒
    writer MÊME LIGNE, PAS de bump (contrairement au boot aveugle S3bis : le promu SAIT ce
    qu'il n'a pas perdu — son tail mémoire est la continuité prouvée) ; fourche ⇒ release du
    lease DANS la fonction, `{forked}`.
    (b) riders `hub-core.ts` — tail éphémère `{cmd, rev}[]` poussé à chaque apply quand
    `writer===null` ; `ephemeralTailCap` (défaut 4096) : un submit qui DÉPASSERAIT est
    rejeté 'superseded' et déclenche l'auto-supersede préventif (le cap borne ce qu'on
    promet de re-journaliser) ; `promote(writer)` : adopte, re-journalise le tail via le
    persistPipelined EXISTANT (les clients ne voient que des frames 'durable' qui avancent —
    zéro welcome, zéro régression, même port, même ligne) puis tail=[] ; `noticeForked()` →
    drainForNewerBuild(0) (fail-stop : byBuildSeq=0 ne périme personne) ;
    `onSuperseded?: () => void` (HubCoreOptions) — tiré UNE fois dans supersede().
    (c) assemblage `hub-worker-main.ts` — si `ephemeral` : waiter `waitAcquire(
    WRITER_LOCK_NAME, {signal})` (annulé au dispose) ; au grant : adoptDbWriter(base
    exposée par bootHub : `ephemeralBase {line, durableRev}`) → promote OU noticeForked ;
    env gagne `terminate?: () => void` et `onSuperseded` du core appelle
    `server.dispose(); env.terminate?.()`.
    (d) **TERMINAISON (ruling sceau-ancre p3, adossé ici)** : fence, fourche et cap
    aboutissent tous à supersede → terminate → `self.close()` (worker-entry) — fermer les
    ports ne suffit PAS (la dédupe d'URL re-connecterait au realm zombie vivant) ; la mort
    du realm ferme les ports (net (a) plateforme), les fenêtres re-wire sur crédit-close,
    le respawn FRAIS retente l'IDB (openDbWriter → bump line++ → welcome → régression
    bi-clé → convergence KING). Les bornes fenêtre (deux compteurs scellés) restent la
    défense de dernier ressort si le respawn re-fence.
    Témoins : promotion-invisible (durable avance jusqu'au rev courant, meta.line
    INCHANGÉE, zéro événement client) ; fourche (écriture concurrente pendant la stance →
    superseded(0) + terminate + mini-KING de reprise) ; cap (4e dispatch sur cap 3 rejeté +
    drain préventif) ; fence→terminate ; waiter annulé au dispose ; promote post-dispose
    no-op ; adopt-échec-au-forward = fence existante (persist reject → supersede).
  · **normalizeRestoredSpatial (hérité S1) → TRANCHÉ, implémenté À L'ANCRE.** Une seule
    course, sur le chemin AUTORITAIRE : le fold de boot du hub (pipeline migrateFromLegacy),
    pure + idempotente, la compaction persiste la forme normalisée. Per-window INTERDIT
    (deux vérités ⇒ chaque rebase diverge). Condition de byte-parity vérifiée par les
    goldens de l'ancre elle-même.
  · **Provisioning `buildSeq`/`buildId` → l'ANCRE** (l'assemblage réel les fournit — hash de
    build maison).
  · **Mode dégradé sans SharedWorker (§13bis) → squelette feature-detect à l'ANCRE, complété
    S7.** Il TOMBE de la promotion S3ter : Worker dédié par onglet + lock contendu + même
    machinerie ; convergence inter-onglets par IDB + régression au handover (accepté spec).
  · **Clé d'accusation reportMissed (qui est leader ?) → S4, 1ʳᵉ sous-tranche.** Le leader
    S'ANNONCE : rider `{t:'leader-claim'}` client→hub à l'élection ; le roster gagne
    `leader?: ctxId` (rediffusion change-only existante) ; crash du leader ⇒ tombstone ⇒
    detach ⇒ champ effacé + rediffusion (le funnel existant). `navigator.locks.query()`
    REJETÉ (polling). D'ici S4, l'API sans-clé documentée suffit (aucun appelant).
  · **Cache indicateurs classe timeAt → HORS CAMPAGNE (R2 reconfirmé).** Graine pour le
    chantier nommé : sérialiser le CALENDRIER, pas la fonction.
  **CALENDRIER S3 CONSOLIDÉ : sceau leader → S3bis (époque + noticeNewerBuild, node, scellée)
  → ★ ANCRE headed (le gate) → S3ter (promotion, node, scellée) → S4.**
- **S4 — SATELLITES** : graphe ctx root/satellite, bootstrap URL+nonce, `serialize()` →
  `hydrate()`, placement `{window:ctxId}`, détachement par MENU, fermetures
  propre/sale/orpheline (promotion satellite→root, toast « espace continué ici » ;
  retour-au-stash opt-in par pane), re-dock explicite « → fenêtre principale », stash
  listant les poppés, dédup 3-voies (Basculer / Étendre ici / Vue indépendante).
  **S4-1 ✅ SCELLÉE 2-CLEAN (leader-claim/roster.leader — voir handoff).**
  **DESIGN FIN FIGÉ S4-2 — LE PLACEMENT FENÊTRE AU MODÈLE (la forme d'état, pur, node) :**
  (a) FORME : `WorkspaceState.satellites: Record<ctxId, SatelliteState>` (additif) où
  `SatelliteState = {splitTree, floats, spatial, focused}` — un satellite est une fenêtre
  COMPLÈTE (FSM 4 états local, docke/floate/spatialise) ; `panes{}`/`slots`/`stash`
  restent AU WORKSPACE (records partagés ; toolbars satellites = besoin futur, pas v1).
  INVARIANT D'UNICITÉ étendu : un paneId vit dans EXACTEMENT UN placement (root OU un
  satellite) — lintLayout valide les sous-arbres satellites avec les mêmes lois (≥1 cell
  par arbre NON-vide ; un satellite peut être floats-only : splitTree VIDE admis, forme
  `null` — contrairement à la root). Clé Record ctxId : Object.hasOwn PARTOUT (leçon
  P7-S1), isSafeId aux portes, ids mintés crypto.randomUUID (jamais de collision réservée).
  (b) COMMANDES (additives, AUTO-CONTENUES, inversibles TOTALES) :
  · `detach-pane {paneId, toWindow, rect, z, from}` — retire de SON placement actuel
    (cell ⇒ l'arbre se referme comme close-pane ; float/spatial ⇒ retiré) et FLOAT dans
    satellites[toWindow] (arrivée v1 = float ; le satellite re-docke localement ensuite) ;
    crée l'entrée satellite au premier arrivant ; `from` MATÉRIALISÉ au dispatch
    ({cell, cellId, index, wasActive} | {float, rect, z, pinned} | {spatial, placement})
    — l'inverse (redock à l'identique) est total, undo §13bis intact.
  · `redock-pane {paneId, to}` — retour root (« → fenêtre principale ») : `to` = float
    root (rect fourni) ou dock ciblé ; l'entrée satellite VIDE disparaît (jamais de
    fenêtre fantôme dans l'état).
  · `close-window {ctxId, panes: 'refloat'|'stash'}` — fermeture propre/orpheline : les
    panes du satellite reviennent root (refloat aux rects préservés, cascade si collision
    hors-viewport = souci de VUE pas d'état) ou vont au stash (opt-in) ; l'entrée disparaît.
  · Les commandes EXISTANTES ne gagnent AUCUN rider : le reducer route par LE PLACEMENT DU
    PANE (un move-float d'un pane satellite mute CE float-là ; les cibles cellulaires
    (split/dock) localisent par cellId — mints globaux uniques). Zéro churn de wire.
  (c) PARITÉ N=1 : `satellites: {}` ⇒ bytes STRICTEMENT identiques à l'existant (normalize
  hisse {} sur les vieux snapshots — pas de bump de version ; version-fence intacte) ; le
  gate headed re-vert est LA preuve.
  (d) PORTES : les 3 kinds neufs au CMD_DOOR (checklist 7 pièges — dont from récursif
  borné, toWindow/ctxId isSafeId, rect fini).
  (e) TÉMOINS : reducer (detach depuis cell/float/spatial + arbre refermé + unicité ;
  redock ; close-window refloat/stash ; refus : pane inconnu, toWindow réservé, redock
  d'un non-détaché, '__proto__' partout) ; inversibilité (invertCommand total sur les 3,
  undo×rebase) ; lint sous-arbres ; parité goldens ; hub e2e (2 clients : detach commité
  chez l'étranger ; convergence). Protocole : tranche → drills → full check → sceau 2-CLEAN.
  (g) DÉCISIONS D'IMPLÉMENTATION GRAVÉES (S4-2 livrée — le sceau juge contre CECI) :
  · `index: number|null` AJOUTÉ à detach-pane (position d'arrivée dans floats) et à
    RedockTarget.float — l'esprit float-pane : « the index makes the restore array-order
    EXACT » ; sans lui l'unwind fuzz deep-exact rougit sur l'ordre array.
  · `from` = auto-contenance §12bis + GARDE STRUCTUREL anti-rebase (kind, et cellId pour
    cell, comparés au placement RÉEL — un monde qui a bougé REFUSE et le fold droppe ;
    la dérive continue rect/z/index est tolérée). Les INVERSES lisent l'état before
    (doctrine du fichier), jamais from — l'inverse de redock matérialise son from depuis
    cmd.to (zéro lecture post-état).
  · Inverses EXACTS : detach root-float → redock float (rect/z/pinned/index) ; detach
    cell-survivante → redock cell (wasActive positionnel round-trip) ; redock float-origine
    non-pinnée → detach (retour au spot d'origine). COARSE (replace-layout, doctrine) :
    mono-membre, spatial (RedockTarget sans bras spatial v1), cross-surface
    (satellite→satellite, rapatriements float/lift/stash/dock), close-window, set-focused
    satellite à prior null, ET (sceaux p2/p3) TOUT kind dont le forward efface un
    focus/maximize porté par le pane : detach/redock (p2), dock-as-tab/move-tab vers une
    cellule SATELLITE (p3 — la garde teste refs ET destination ; root-to-root reste
    granulaire), stash-pane (p3, forward clearRefs inconditionnel W5-P6). LA LOI :
    l'undo mono-pas restaure le view-state — tout clearRefs forward a sa garde coarse
    inverse. ★ SON DUAL (sceau p9) : une commande ÉMISE COMME INVERSE **est un forward**
    quand elle s'applique. Le seul restore dont le forward clearRefs INCONDITIONNELLEMENT
    est stash-pane, donc l'inverse granulaire d'un DÉ-STASHAGE (forwards float-pane /
    lift-spatial / dock-as-tab, tous via moveInverse — seul appelant de
    restorePlacementCommand) doit être COARSE quand le pane stashé porte le focus/maximize
    racine. Cet état est légal et lint-clean, et atteignable : le focus-return ne teste que
    l'existence du RECORD, donc fermer le pane focusé peut rendre le focus à un pane STASHÉ.
    Sans la garde, l'undo mono-pas effaçait la ref et le redo ne la ramenait jamais — perte
    CANONIQUE (le hub re-soumet les inverses en commandes ordinaires).
  · (sceau p2) Les atterrissages CELLULAIRES cross-surface (split-with-pane / dock-as-tab /
    move-tab vers une cellule SATELLITE) font clearRefs — ces kinds ne sont pas
    lint-gatés par le hub, des refs root pendouillantes deviendraient canoniques. Un
    atterrissage ROOT les GARDE (le pin #8 estate « dock preserves the held focus »).
  · 'root' est la CLÉ RÉSERVÉE de la lentille (home) : refusée à toWindow/ctxId (porte ET
    reducer), refusée comme clé satellites (porte état), signalée au lint. Les noms
    Object.prototype refusés au reducer même en dispatch local ('__proto__' assigné
    swapperait le prototype du record — arrivée évaporée, pane orphelin).
  · branchPath reste ROOT-ONLY v1 (gutter/wrap/sash/weights) : un chemin positionnel
    n'identifie pas d'arbre — S4-4 tranchera avec la vue satellite. Les cibles cellId
    (split/dock/move-tab/set-active-tab/close-cell) routent GLOBALEMENT (mints uniques).
  · set-maximized REFUSE un pane satellite (root-only v1, SatelliteState sans maximized) ;
    set-focused ROUTE par le home du pane (null = clear ROOT) ; stash-pane/float-pane/
    lift-spatial/dock-as-tab d'un pane satellite = RAPATRIEMENT root ; detach d'un pane
    STASHÉ refuse (le geste vit sur les panes visibles) ; arrivée detach = float pinned
    false toujours ; un satellite ne peut naître d'arbre qu'à S4-4 (seed hors commandes
    v1 ; replace-layout le porte légalement d'ici là).
  · close-window ordre déterministe replay-safe : floats par z croissant (sort stable) →
    panes d'arbre ordre leaves() → spatial ordre array ; refloat re-empile topZ root+1..
    rects préservés (pinned aussi), arbre/spatial en cascade 24+16i 320×240 ; stash en
    bloc TÊTE MRU même ordre, lastRect des seuls floats.
  · normalize v1 = CONTAINERS satellites seulement (champ non-record droppé ; entrée
    réservée/fantôme/insonde droppée avec SAUVETAGE des ids lisibles refloatés root
    cascade, discipline occupied anti-doublon) ; les VALEURS restent au lint + portes ;
    normalizeBootState = spatial-root ∘ satellite-containers.
  **DESIGN FIN FIGÉ S4-3 — LE BOOTSTRAP PAR URL** (figé 2026-07-25 après revue adversariale
  Opus ; périmètre = IDENTITÉ + gate node-testable, la VUE est S4-4) :
  (S1) LA LECTURE QUI TRANCHE. Verbatim mother spec :540 « `?role=satellite&ws=…&parent=…&
  handoff=<nonce>` — **l'identité dans l'URL**, l'état récupéré du hub par nonce ». `handoff`
  **EST** l'identité : le ctxId, un UUID minté par le parent (« nonce » au sens propre), et
  l'état vient du welcome (`satellites[W]`) — seul canal d'état du protocole. Un premier
  design mettait l'identité en sessionStorage et un nonce INDIRECT dans l'URL : c'était la
  lecture divergente, et elle portait à elle seule tous les défauts listés en (S6).
  (S2) LA CHAÎNE (zéro aller-retour hub avant le hello) : le parent minte W, dispatche
  `detach-pane {toWindow: W}` (S4-2), ouvre `satelliteUrl(...)` SYNCHRONEMENT dans le geste
  (sinon popup bloqué) ; le satellite fait `resolveWindowIdentity(URL)` → `tryAcquire
  (wos-win:W)` → `bootHubWindow({ctxId: W, tombstone})` → hello. F5 / restauration de session
  / bookmark : l'URL porte toujours `handoff=W` ⇒ même chemin, ZÉRO stockage, et **aucun
  `replaceState`** (retirer le handoff détruirait l'identité).
  (S3) LE VERROU — LA LOI DE LA TRANCHE : tout chemin à ctxId PERSISTANT acquiert par
  `tryAcquire` (ifAvailable, NON volant ; extension additive du seam TombstoneHost + twin).
  `holdWindowTombstone` est un STEAL-acquire dont la justification en place (`hub-presence.ts:
  53` : « un détenteur pré-existant est un revendiquant PÉRIMÉ de NOTRE identité ») n'est vraie
  que parce que tout ctxId root est frais à chaque boot (`chart-boot.ts:594`) — S4-3 casse la
  prémisse, le steal reste RÉSERVÉ au chemin root frais. ★ La conséquence réelle d'un vol,
  MESURÉE contre le twin scellé (une analyse antérieure disait « detach immédiat de l'original »
  — FAUX) : le voleur saute la file et re-tient le nom, le waiter du hub RESTE EN FILE ⇒ (1)
  DEUX entrées W au roster, (2) le filet (b) de l'original est DÉSARMÉ À VIE (son crash ne sera
  jamais vu), (3) le detach fantôme part à la mort du VOLEUR, attribué à l'original.
  ★★ AMENDÉ AU SCEAU p3 (MED, mesuré) : ces trois dégâts sont atteignables SANS AUCUN VOL, par
  pure position FIFO — le waiter net (b) n'est posé qu'au HELLO (après le grant, loi
  hold-avant-hello) ; un second document même-handoff (restore d'onglet, double-clic bookmark)
  qui résout dans la fenêtre grant→hello met son adoption DEVANT le waiter du hub ; au crash
  SALE, FIFO accorde le SUCCESSEUR d'abord et le fantôme reste rosteré jusqu'à sa mort
  (deathsAfterCrash=0 mesuré, zéro steal). LA CURE PRISE : l'ÉVICTION AU HELLO (hub-core
  onHello) — tout port DÉJÀ rosteré sous le même ctxId est détaché (et son waiter de mort
  CANCELÉ) avant de roster le nouveau ; sûre parce que le helloeur DÉTIENT prouvablement
  wos-win:<ctxId> à cet instant, donc tout porteur antérieur est mort ou dépossédé. Ce N'EST
  PAS la porte-refus rejetée en (S6) : le nouveau est ACCEPTÉ, rien n'est jamais refusé — une
  reconnexion légitime évince son propre port mort. Le témoin du VOL est RÉ-ADJUGÉ avec la
  cure : vol ⇒ l'original est évincé AU HELLO du voleur (zombie immédiat, roster véridique à
  UNE entrée), plus aucun dégât différé — l'histoire pré-cure reste gravée au témoin.
  (S4) ÉTATS OBSERVABLES, union totale : `root` (AUCUN lock, AUCUN hub — **précédence gravée :
  le rôle de l'URL D'ABORD**, ce qui rend la parité N=1 vraie par construction) · `satellite`
  (lease déjà tenu) · `contended` (adoption bloquante non-volante, annulable) · `malformed`.
  `contended` n'a PAS d'UX propre en v1 : au F5 le waiter du hub tient le nom le temps d'une
  tâche (`hub-presence.ts:77-81`, release dans un `.then`) ⇒ `tryAcquire` rend null de façon
  TRANSITOIRE, et sans horloge rien ne distingue ce transitoire d'un vrai double — afficher
  quoi que ce soit ferait clignoter une barre à chaque F5. Le verrou EST l'arbitre, l'attendre
  EST la réparation. ⚠ Trou NOMMÉ : un vrai double ne doit pas rester indéfiniment en attente —
  charge de S4-6 (dont l'échappatoire « Vue indépendante » = annuler l'adoption, booter root).
  (S5) DÉRIVÉ, JAMAIS STOCKÉ : `ws` est un NOM muté par `rename-workspace`, et le valider
  `isSafeId` CONTREDIRAIT le sceau p4 (`hub-protocol.ts:35`) ; surtout le reducer lentille
  toujours sur `activeWorkspace` (partagé) — stocker un `ws` par fenêtre serait une SECONDE
  vérité. Le workspace d'un satellite se DÉRIVE (celui dont `layout.satellites` a
  `Object.hasOwn(W)`). `ws=`/`parent=` restent dans l'URL par conformité littérale, décoratifs
  (`parent` relu par S4-5 seulement). ★ QUESTION LÉGUÉE À S4-4, à trancher explicitement : que
  voit un satellite quand la root fait `switch-workspace` ? (aujourd'hui : toutes ses commandes
  refusées — fenêtre vivante et inerte). BUILD-SKEW : `satelliteUrl` propage `hub=1` (le mode
  hub est opt-in, `chart-boot.ts:593`) mais PAS `b=` — un document neuf pilotant un realm d'un
  vieux build ressusciterait ce que le drain vient de terminer ; le skew converge par la
  machinerie scellée, au prix d'une fenêtre vide transitoire (NOMMÉ). PARITÉ N=1 :
  `bootHubWindow` gagne UN champ optionnel `tombstone?` (absent ⇒ chemin identique à l'octet).
  INVARIANT GRAVÉ ICI DONT S4-5 DÉPEND : le tombstone `wos-win:` se relâche à la MORT du
  document, JAMAIS à `pagehide`/`freeze` (l'annonce propre :507 passera par une FRAME) — sinon
  une page en bfcache serait détachée VIVANTE et le waiter d'un jumeau accordé à tort. Payé
  ici aussi : le latent S4-1 №2 (`isClientMsg` complété) avec un pin api-check STRUCTUREL
  `Record<ClientMsg['t'], true>` — toute extension future casse la COMPILATION.
  (S8) ★ OBLIGATION MESURÉE (sceau S4-2 p25) : **les portes jumelles du namespace ctxId ne
  s'accordent pas sur la CHAÎNE VIDE** — `isCommandShaped({kind:'detach-pane', toWindow:'',…})`
  rend true, le reducer applique, produit `satellites: {"": …}`, le lint est aveugle, l'état
  passe la porte d'hydratation, et la fenêtre '' est intégralement pilotable — alors que
  `isClientHello` REFUSE `ctxId: ''` (length > 0). Une entrée `satellites['']` est donc une
  fenêtre qu'AUCUN client ne pourra JAMAIS adopter (hello refusé), récupérable seulement par
  redock/close-window depuis une autre fenêtre. Conséquence NULLE aujourd'hui (zéro producteur
  applicatif, ctxIds = crypto.randomUUID, aucun consommateur ne lit les CLÉS de satellites) —
  mais S4-3 est LA tranche qui minte et consomme le ctxId depuis l'URL : `?handoff=` VIDE
  rendrait ''. PAIEMENT DÛ ICI : `length > 0` sur `toWindow`/`ctxId` aux deux entrées
  CMD_DOOR + clé non vide dans `isSatellites` + le parser d'URL traite un handoff vide comme
  ABSENT (⇒ `malformed`, pas satellite). Corollaire gravé : six mutants « garde falsy sur une
  valeur ctxId » survivent au full check (le code est correct, `=== null` strict partout) —
  distinguables uniquement par '', l'entrée que ce paiement supprime.
  (S6) ALTERNATIVES REJETÉES (ne pas re-proposer sans élément neuf) : nonce INDIRECT + table
  hub + parking (porte : verdict manquant à la mort du port éphémère ; purge des handoffs à la
  mort du PORT du parent ⇒ pop-out puis fermeture du parent = fille tuée ; build-skew en deny
  franc ; et il rendrait la restauration S6 :532 IMPOSSIBLE à froid — elle exigerait un parent
  vivant pour ré-enregistrer un nonce) · ctxId en sessionStorage (casse la parité N=1 : un
  onglet ayant hébergé un satellite puis navigué vers une URL nue booterait satellite) · TTL
  horloge (entropie au hub ; `grep TTL` sur la mother spec = ZÉRO occurrence) · propager `b=`
  (zombie de realm) · porte d'unicité au hello EN MODE REFUS (refuserait une reconnexion
  légitime dont le detach n'est pas encore traité — cf. table d'états sceau-ancre p5) : le
  REFUS reste rejeté ; sa DUALE accepteuse — l'ÉVICTION du jumeau rosteré au hello — a été
  PRISE au sceau p3 avec sa mesure (voir l'amendement ★★ de (S3)) : le nouveau n'est jamais
  refusé, l'ancien port du même ctxId est détaché (helloeur = détenteur prouvé du verrou).
  (S7) TROUS NOMMÉS, renvoyés : mode dégradé sans SharedWorker (:487) — sans hub partagé il n'y
  a AUCUN point de rendez-vous, le bootstrap satellite est structurellement impossible et le
  geste doit disparaître (comme :643 pour le mobile) → S7. `lease.lost` reste sans producteur
  NI consommateur (plus aucun chemin ne vole un tombstone de fenêtre) — cohérent, à re-adjuger
  si un chemin volant réapparaît. :528 (barre 3-voies) n'est PAS `contended` : son déclencheur
  est « même workspace ouvert ailleurs », un fait de ROSTER (workspace par fenêtre) non porté
  aujourd'hui — S4-6 le paiera avec son consommateur.
  **DESIGN FIN FIGÉ S4-4 — LE GESTE ET LA VUE SATELLITE** (figé 2026-07-25 après revue
  adversariale Opus — verdict initial « DESIGN À REPRENDRE », 4 bloquants ; les décisions
  ci-dessous sont la REPRISE, deux d'entre elles vérifiées par sonde) :
  (T1) LA PROJECTION, **AU MODÈLE** : `surfaceOf(ws, home)` rend la MÊME RÉFÉRENCE pour root
  (parité N=1 + zéro alloc par construction) et substitue les lanes du satellite en gardant
  les records partagés. Elle doit vivre DANS `LayoutModel.activeWorkspace()` — UNE porte : la
  vue lit la racine DIRECTEMENT en plusieurs points (`chart-boot.ts:1036/1080/1126/1138`,
  `layout-dom.ts:183`), donc projeter « dans les dérivations » laisserait une fenêtre satellite
  comparer son clic au `focused` RACINE et empiler ses flottants sur le `topZ` RACINE.
  Conséquence assumée : re-piner `layout-model.api-check.ts`.
  ⚠ `splitTree: null` n'est rendu par AUCUN chemin (`layout-solver.ts:46` exige un SplitTree
  non-nullable ; `layout-dom.ts` fait `leaves(...)` en 8 points) — or TOUT satellite NAÎT
  floats-only : il faut un vrai chemin « surface sans arbre ». ⚠ Un satellite ne monte AUCUN
  slot (sinon son seed de toolbar RÉÉCRIT celle de la racine par `set-slot-entries`). ⚠ Le
  focus-return doit filtrer par SURFACE (payé au sceau p10 pour la racine ; à généraliser au
  home de la fenêtre dispatcheuse ici).
  (T2) ★ AUCUN RETOURNEMENT DE SÉMANTIQUE. Le cas motivant (« sortir un onglet de son dock
  DANS le satellite ») est déjà exprimable : `detach-pane {toWindow: MA PROPRE fenêtre}` —
  VÉRIFIÉ PAR SONDE (flottant né dans la fenêtre, arbre refermé, lint clean, inverse coarse
  round-trip EXACT). C'est donc un choix de DISPATCH DE LA VUE, pas un changement de reducer :
  zéro témoin scellé réécrit, zéro re-adjudication de `moveInverse` (dont la relaxation naïve
  ferait tomber dans `refuse()` HORS de `tryApplyCommand` — `restorePlacementCommand` s'appuie
  sur `placementOf`, ROOT-ONLY — et ferait THROWER `dispatch()`).
  CE QUI RESTE NÉCESSAIRE = le chemin MINT, qui n'a AUCUN équivalent : `float-pane`/
  `lift-spatial` avec `paneRecord !== null` CRÉENT le pane (`locatePane` rend null), et
  `chart-boot.ts:1034/1078` (« + panneau », « + graphique ») sont ce chemin — dans une fenêtre
  satellite ils minteraient dans la fenêtre PRINCIPALE. ⇒ champ `home?: string` OPTIONNEL
  (absent ≡ 'root', porte `isSafeId` + refus `'root'`, parité byte mécanique) : surface
  d'ARRIVÉE pour le mint, et GARDE STRUCTURELLE pour un pane existant (refus si
  `locatePane(pane).home !== home`) — le rapatriement SILENCIEUX gravé en (g) devient un REFUS
  BRUYANT (amendement assumé, témoins scellés à mettre à jour).
  (T3) `seed-window-cell {toWindow, cellId, paneId}` — le premier arbre d'un satellite (aucun
  chemin ne le crée). ⚠ Il DÉPLACE le pane (`takePane`/`detachPane`) avant de poser l'arbre :
  sans cela `placed twice`, et un kind NEUF n'est PAS dans `carriesVerbatimPayload`
  (`hub-core.ts:352`) donc NON lint-gaté ⇒ l'état sale devient CANONIQUE et toute commande
  gatée est faux-rejetée à vie. Refus : fenêtre inconnue · déjà un arbre · pane hors de CETTE
  fenêtre · pane stashé · cellId non unique GLOBALEMENT · `toWindow === 'root'` · noms
  prototype.
  (T4) branchPath multi-surface RESTREINT à `sash` + `set-branch-weights` (`home?` absent ≡
  root), porté par le forward ET SON INVERSE (`layout-store.ts:1119/1121` calculent sur l'arbre
  RACINE — sinon un Ctrl+Z dans le satellite déplace les poids de la fenêtre principale) ;
  `home` disparu au rebase ⇒ REFUS (jamais de retombée `?? 'root'`). `gutter`/`wrap` restent
  root-only (leur re-validation §13bis est entièrement root-codée) ; le satellite masque ces
  affordances.
  (T5) ★ LE GESTE : **c'est l'ENFANT qui commet son détachement** (l'URL porte `pane=`).
  Trois défauts meurent d'un coup : le popup BLOQUÉ ne produit aucun enfant donc aucun dispatch
  (rien à détecter, rien à annuler, plus jamais d'entrée orpheline) — ce qui rend `noopener`
  utilisable et ACQUIERT L'ISOLATION DE PROCESSUS (sans lui, deux documents même-origine
  restent dans le même groupe de contextes ⇒ même processus renderer ⇒ le satellite partage le
  main thread et le budget frame §16, contre « un satellite est un client de rendu complet ») ;
  le `from` est matérialisé depuis l'état AUTORITAIRE que l'enfant vient de recevoir ; le
  `rect` est calculé dans le VIEWPORT DE L'ENFANT. Le parent GRISE l'item quand
  `tryApplyCommand` refuserait — le cas NOMINAL refuse (profil par défaut = UNE chart ⇒
  « detaching the last pane of the last cell », VÉRIFIÉ PAR SONDE). §16.2 : l'item DISPARAÎT
  sous le breakpoint. L'affordance est NEUVE (aucun menu d'en-tête n'existe ; patron
  `makeFlyout`), §17 : roving tabindex + Escape + clic extérieur, et JAMAIS un contextmenu
  ctrl-flavoré (leçon P6).
  (T6) ÉTAT VIDE = DEUX MONDES, discriminés par la dérivation scellée S4-3 (S5) : entrée dans
  un AUTRE workspace ⇒ la fenêtre suit l'espace (bannière + verbes existants) ; entrée NULLE
  PART ⇒ mort de fenêtre (le dernier pane parti par redock/close/stash fait disparaître
  l'entrée — sinon fermer son seul pane afficherait « cet espace n'ouvre pas cette fenêtre »).
  Le ruling « l'espace est la vérité, les fenêtres suivent » AMENDE explicitement S4-3 (S5).
  (T7) PAIEMENTS ET OBLIGATIONS : mint des cellId **préfixé par ctxId** (`cell:<ctxId>-N`) —
  la mother spec §12bis l'exige, et deux fenêtres bootées sur le même état partent aujourd'hui
  du même compteur (collision ⇒ geste droppé au rebase SANS TRACE ; le sceau p10 a payé la
  moitié « seed scanne les satellites », la moitié « préfixe » est ICI, elle touche les
  goldens). · `liveChartPaneCount` (cap 8) doit COMPTER les satellites DÈS QUE la vue les
  monte : aujourd'hui un pane détaché ne rend rien, donc le cap est correct par la doctrine du
  fichier (« dormant = ne monte rien, aucune résidence GPU ») ; à la minute où T1 le monte, la
  doctrine bascule — OBLIGATION DE TRANCHE, sinon 8 racine + N satellites.
  ★★ RULING T7 (pris à l'implémentation 2026-07-28 — le POINT DUR « parité byte N=1 du mint
  préfixé », légué explicitement à trancher AVANT de coder). La note léguée posait le dilemme
  « le préfixe doit être le même des DEUX côtés ou la parité N=1 casse ». MESURÉ : c'est un
  FAUX dilemme, et (T7) portait en plus une erreur de raisonnement. Les quatre mesures :
  · `chart-boot.ts:659` — en mode HUB toute fenêtre a un ctxId (`satIdentity?.ctxId ??
    crypto.randomUUID()`), la ROOT comprise (le `WindowClaim` root n'en porte pas — c'est
    l'identité du CLIENT hub, pas celle de l'URL) ; en mode LEGACY il n'en existe AUCUN.
  · `boot-layout.ts` — le mode legacy n'a NI bus, NI broadcast, NI rebase : deux onglets
    legacy portent deux états INDÉPENDANTS (le perdant du verrou ne persiste pas, il ne
    reçoit rien). ⇒ LA COLLISION (T7) EST HUB-ONLY, par construction, pas par convention.
  · `?hub=1` n'est bootée e2e QUE par le gate de parité lui-même ; les trois
    `tests/gpu-oracle/skin/results/*.json` qui portent `cell:ws-N` sont produits en LEGACY.
  · le script du gate ne MINTE jamais (ses `newCellId` sont des littéraux du fil) : le mint
    vit dans la VUE (`drag-controller.ts:177`), EN AMONT du modèle.
  (G-R1) LE PRÉFIXE EST LE ctxId DE LA FENÊTRE, threadé depuis le boot : PRÉSENT en hub,
  ABSENT en legacy (`cell:ws-N` inchangé, `mintPrefix = opts.hub?.ctxId ?? 'ws'`). La parité
  byte N=1 est PRÉSERVÉE PAR CONSTRUCTION, pas par chance : le gate compare des états issus
  d'un script à ids EXPLICITES, et le mint est en amont du modèle — la parité porte sur le
  MODÈLE À CHARGE ÉGALE, elle n'a jamais couvert l'identité mintée par la vue (qui est
  per-fenêtre par définition). Goldens/oracles legacy intacts. Conformité spec §12bis
  (`DESIGN-liquid-layout-engine.md:452`) LÀ OÙ le ctxId est DÉFINI — le root sans ctxId est
  un ruling S4-3, la spec est antérieure.
  (G-R2) LE SEED RESTE, ET DEVIENT PRÉFIXE-CONSCIENT. La phrase « le besoin de reseeder
  disparaît » est RÉFUTÉE : le ctxId d'un SATELLITE est STABLE à travers F5 (il vit dans
  l'URL `?handoff=`), donc un satellite rechargé re-minterait ses propres ids PERSISTÉS. Le
  scan root ∪ satellites (paiement sceau S4-2 p10) est CONSERVÉ ; la regex se construit
  depuis le préfixe ÉCHAPPÉ (un UUID contient des tirets — une regex générique
  `^cell:(.*)-(\d+)$` lirait le préfixe d'autrui).
  (G-R3) LA FAMILLE ENTIÈRE EST PAYÉE, pas le seul site nommé (loi des jumeaux). UNE loi,
  QUATRE sites, tous « compteur semé de l'état au boot, tenu par fenêtre, non préfixé, jamais
  avancé sur un commit ÉTRANGER » : `cell:ws-N` (`chart-workspace-boot.ts:258`,
  `requireFreshCell`→refuse) · `pane:panel-N` (`chart-boot.ts:1105`, `takePane`→refuse) ·
  `pane:chart-N` (`chart-mint.ts:73`, `takePane`→refuse) — les trois échouent EN SILENCE ;
  · `w-N` (`chart-controls.ts:100`) RULÉ NON PAYABLE : `set-slot-entries` remplace la lane EN
  BLOC (dernier-écrivain, sémantique normale du modèle), aucune corruption — et il porte DÉJÀ
  la ceinture de ré-avance (`:105`) que (T7) avait oubliée.
  (G-R4) CEINTURE D'AUTO-AVANCE au mint (le patron de `chart-controls.ts:105`, généralisé) :
  avancer tant que l'id est PRIS dans l'état VIVANT. Elle ferme la moitié SYSTÉMATIQUE de la
  collision — un compteur périmé face aux mints ÉTRANGERS DÉJÀ ATTERRIS — indépendamment du
  seed ET du préfixe, donc elle survit à une régression de l'un ou de l'autre.
  (T8) NOMMÉ, NON PAYÉ : unicité des paneId ENTRE workspaces (`DEFAULT_CHART_PANE_ID` réutilisé
  par tout workspace) — une commande en vol rebasée après `switch-workspace` frappe l'HOMONYME
  de l'espace d'arrivée ; PRÉEXISTANT et orthogonal (deux fenêtres racine suffisent), corriger
  touche les goldens ⇒ ruling à prendre avant la clôture de S4, pas dans S4-4. · latents S4-1
  №1/№3 : toujours aucun consommateur (le pop-out part de la fenêtre qui a le GESTE, le
  placement multi-écran est S6) → re-adjuger en S6. · §17 retour de focus côté parent après un
  détachement. · boot offline/stale-build d'un satellite (état « entrée nulle part »).
  **DESIGN FIN FIGÉ S4-5 — FERMETURES RUNTIME, DORMANCE, PROMOTION** (figé 2026-07-25 après
  revue adversariale Opus — verdict initial « DESIGN À REPRENDRE », 6 BLOQUANTS ; trois
  étaient FATALS et sont dissous, pas rapiécés, par la décision (W1)) :
  (W1) ★ LA DÉCISION QUI DISSOUT TROIS BLOQUANTS : **une fenêtre absente du roster est
  DORMANTE, jamais ramassée.** Un premier design fusionnait fermeture PROPRE et SALE en « une
  fenêtre meurt ⇒ son placement part », et faisait ramasser par le leader. C'était fatal :
  au transport comme au verrou, F5 · respawn · crash · fermeture sont **le même octet** — le
  filet donne la LIVENESS, jamais l'INTENTION (:508 le dit : de la sale « aucun adieu requis »,
  c'est-à-dire qu'on ne SAIT rien). Trois conséquences mesurées par la revue : (a) un simple
  F5 d'une fenêtre poppée la faisait vider au stash puis renaître vide ; (b) la terminaison de
  realm (chemin NOMINAL depuis S3ter) fait re-wirer toutes les fenêtres et le premier arrivant
  voit un roster de taille 1 ⇒ il ramassait TOUTES les fenêtres vivantes d'un coup ; (c) à la
  fermeture normale du navigateur les fenêtres meurent SÉQUENTIELLEMENT et chaque survivante
  ramassait la précédente ⇒ `satellites` vide au dernier souffle ⇒ **la bannière S6 :532
  « Cet espace s'ouvrait sur N fenêtres — [Rétablir] » ne se déclenche JAMAIS**, S6 mort-né.
  LOI : entrée présente + ctxId absent du roster ⇒ **dormante** (rendue par personne, ramassée
  par personne, RÉVEILLÉE par le retour d'un `handoff=W` identique). La dormance EST le compte
  « N fenêtres » de :532. Le `close-window` destructeur reste réservé à une fermeture
  EXPLICITE (affordance in-app, dispatchée AVANT la mort). La spec avait raison de garder
  l'annonce :507 : elle porte l'INTENTION, pas la liveness — et son best-effort est sans
  danger puisque le repli est la dormance, non-destructive.
  (W2) LA PROMOTION EST **OFFERTE**, PAS APPLIQUÉE. « Orphelinat » ne peut pas se dériver d'un
  INSTANTANÉ : au F5 de la fenêtre principale, son bail leader se libère, un satellite est élu
  AUSSITÔT, le roster ne contient plus aucune racine — et le design initial promouvait, donc
  **détruisait l'espace à chaque F5 de la fenêtre principale**. Aucune garde de transition ne
  suffit (la transition « racine présente → absente » est EXACTEMENT ce que produit un F5).
  ⇒ la fenêtre affiche le toast :509 comme une ACTION (« La fenêtre principale s'est fermée —
  [Continuer l'espace ici] »). Divergence assumée et écrite : la spec dit « se promeut » ; la
  plateforme ne distingue pas un rechargement d'une fermeture, donc promouvoir en silence est
  destructif. Gardes cumulatives quand l'action est prise : `leader.isLeader()` (LE BAIL, pas
  `roster.leader` — voir (W4)) · je me vois moi-même au roster courant · j'ai VU une fenêtre
  racine pendant CETTE connexion (mémoire remise à zéro à chaque welcome, pas à chaque règne :
  le règne est un Web Lock qui SURVIT à la mort du hub, le roster non).
  (W3) ★ LA PROMOTION NE PEUT PAS PASSER PAR `close-window 'refloat'` TELLE QUELLE — mesuré :
  un satellite à 2 cellules dockées ressort en deux flottants en cascade 320×240. Le refloat ne
  préserve les rects QUE des flottants (contrat (g)), or S4-4 (T3) rend le dock local possible.
  :509 dit « re-settle », pas « écrase l'agencement ». ⇒ v1 : la promotion GREFFE l'arbre du
  satellite dans la surface racine si la racine est vide, sinon cascade — à trancher au code
  avec un témoin qui FIGE le choix ; ne pas livrer la cascade en silence.
  (W4) LE LEADER DE CETTE TRANCHE EST **LE BAIL**, jamais `roster.leader` — ce champ est un
  MIROIR avec la race d'effacement du latent S4-1 №1 (au F5, le close du VIEUX port efface un
  leader VIVANT) : y brancher le ménage l'arrêterait en silence après chaque F5, et ce serait
  deux vérités (le verrou et son écho). `roster.leader` reste réservé au keying de
  `reportMissed`. Le latent №1 reste utile à payer mais N'EST PAS une dépendance de correction.
  (W5) LES COMMANDES DE MÉNAGE SONT HORS-HISTORIQUE ET HORS-RING. Hors undo : `close-window`
  s'inverse en `replace-layout` du workspace ENTIER (gravé (g)) et l'undo est par-ctxId — un
  Ctrl+Z de l'utilisateur récupérerait un écrasement global de tout ce que les autres fenêtres
  ont fait depuis. Hors ring : le ring re-soumet les PENDING **à l'aveugle** à chaque
  reconnexion (et TOUT le ring en régression bi-clé) — une décision transitoirement vraie
  redeviendrait vraie après coup, contre une fenêtre revenue entre-temps. ⇒ chemin « décidé au
  welcome, jamais rejoué » : re-décider depuis (état, roster) après CHAQUE hydratation.
  (W6) LE DÉCIDEUR EST UNE FONCTION **TOTALE** `(état, roster, mémoire) → offres`, ré-évaluée à
  chaque changement d'état, de roster ET à l'élection — jamais une réaction au rétrécissement
  du roster : sinon une entrée NÉE APRÈS la mort de sa fenêtre (l'enfant hello, commet son
  detach (T5), meurt dans l'instant) n'est plus jamais vue. Mémoïsée sur `(state, rosterFrame)`.
  (W7) ★ BLOQUANT NON DISSOUS, À PAYER : **`close-window` lentille sur `activeWorkspace`**
  (`layout-store.ts:792`) et refuse « window unknown » si l'entrée est dans un AUTRE workspace
  — état que T6 rend non seulement légal mais CONÇU. Mesuré : un satellite de l'espace A, la
  racine sur B, et la promotion comme le ménage sont REFUSÉS ⇒ la dernière fenêtre de
  l'utilisateur reste bloquée à vie sur la bannière, sans sortie. C'est un défaut d'AUJOURD'HUI,
  dans un espace comme dans plusieurs. Réglé par S4-7 (acteur) ; d'ici là, la promotion doit
  commencer par un `switch-workspace` vers le mien — ce qui déplace TOUTES les fenêtres et doit
  être assumé à l'écran.
  (W8) AUTRES OBLIGATIONS GRAVÉES : `replaceState` et toast au **COMMIT** (l'écho dont
  `srcCtxId`/`seq` sont les nôtres), jamais à l'apply optimiste — sinon une commande droppée au
  rebase laisse une fenêtre qui a MENTI sur son identité et n'honore plus son entrée, fantôme
  permanent (§12 commit-at-release appliqué à un effet de bord d'identité). · `window.close()`
  n'est PAS acquis (T5 a choisi `noopener`, qui retire le statut de contexte auxiliaire) :
  branche d'échec OBLIGATOIRE (surface « cette fenêtre est vide » + fermeture explicite). ·
  §17 : le toast est une annonce `aria-live` assertive ; toute auto-fermeture détruit le focus
  et doit s'annoncer. · Le stash de masse : ordre spécifié, `thumbRef` null assumé (la vignette
  se capture avant `suspend()`, la fenêtre est morte), fallback schématique nommé.

  **DESIGN FIN FIGÉ S4-6 — LA BARRE DE DÉDUP** :
  (X1) DÉCLENCHEUR : ≥ 2 fenêtres RACINE **par ctxId DISTINCT** — le roster pousse une entrée
  par PORT helloed sans dédup (S4-3 (S3) l'a gravé), donc compter les entrées ferait CLIGNOTER
  la barre à chaque F5 : exactement le défaut pour lequel `contended` avait été écarté.
  (X2) MACHINE À DEUX ÉTATS, pas une dérivation pure : le roster est rediffusé au flip
  `visible`, donc une barre purement dérivée réapparaîtrait à chaque Alt-Tab. « Étendre ici »
  pose un LATCH local qui ne se relève que si la condition RETOMBE puis remonte.
  (X3) ★ « ÉTENDRE ICI » DOIT ÉCRIRE L'IDENTITÉ DANS L'URL (`replaceState` ajoutant
  `role=satellite&handoff=<monCtxId>`) — **deuxième exception** à l'interdiction S4-3 (S2),
  après la promotion. Sans elle : l'onglet n'a pas `role=satellite`, donc il rend la RACINE
  (précédence gravée S4-3 (S4)) et ne rendra JAMAIS `satellites[moi]` — le pane déposé
  disparaît de l'application pour toujours ; et son ctxId n'étant pas dans l'URL, un F5 le
  perd. (Alternative : geste ATOMIQUE identité + premier pane.)
  (X4) « BASCULER » = demander le focus PAR LE BUS à l'autre fenêtre (`self.focus()` chez elle)
  et ne fermer qu'à l'accusé de réception — avec `noopener` il n'existe aucun handle, donc
  fermer d'abord détruirait la fenêtre sans rien révéler.
  (X5) « VUE INDÉPENDANTE » : **inexprimable en v1** (voir S4-7). S4-6 livre DEUX voies, la
  divergence :528/:537 documentée, et la troisième arrive avec S4-7.
  (X6) MODE DÉGRADÉ (:487 exige la barre INCHANGÉE sans SharedWorker, où elle est PORTEUSE et
  non informative) : sans hub il n'y a pas de roster, mais le signal existe déjà — **la
  contention de `wos-db-writer`** : la fenêtre qui n'obtient pas le lock sait qu'une autre tient
  l'espace. Le seam bloquant est scellé (`waitAcquire`). Nommé ici, câblé en S7.

  **S4-7 — LE WORKSPACE NOMMÉ, ET LE REDUCER PARAMÉTRÉ PAR L'ACTEUR** (tranche NEUVE, née de
  la revue S4-5/S4-6 ; placée APRÈS S4-6 et AVANT S5) :
  (Y1) LE VRAI DÉFAUT STRUCTUREL n'est pas `activeWorkspace` mais l'ABSENCE d'un `workspaceId`
  stable : §13bis modélise `ctx = {ctxId, workspaceId, role, parentId}` alors que le modèle clé
  les workspaces par NOM, muté par `rename-workspace`. Un `id` stable ADDITIF (le sélecteur
  §14.1 continue d'afficher le `name`) est le préalable, et il ne coûte ni parité d'état ni
  golden.
  (Y2) ★ LA TROISIÈME VOIE (celle qu'il faut prendre) : **paramétrer le reducer par l'ACTEUR,
  pas par le workspace**. `apply(state, cmd, actor)` avec `actor` défaut `'root'`. Le hub
  estampille DÉJÀ `srcCtxId` sur chaque commit DEPUIS LE PORT (donc infalsifiable) et le client
  connaît son ctxId : l'acteur est déjà autoritaire aux deux bouts. Coût : **zéro rider filaire
  par kind**, UNE entrée à la porte du submit, zéro changement de forme des commandes (tous les
  fixtures et goldens de commandes survivent) — contre 27 kinds × (porte + inverse + lentille)
  pour la variante « chaque commande nomme son workspace ». La lentille devient
  `wsOf(state, actor)` : `'root'` ⇒ `activeWorkspace` (parité N=1 MÉCANIQUE) ; un ctxId ⇒ le
  workspace dont `satellites` porte cette clé — dérivation DÉJÀ exigée par S4-3 (S5), T6 et W7.
  Une seule vérité, aucun champ d'état neuf. `LogRecord {rev, cmd}` gagne l'acteur en champ
  additif avec repli legacy `'root'` (patron `satellites` absent ≡ {}).
  (Y3) CE QU'ELLE FERME EN PRIME : W7 (close-window inatteignable hors workspace actif) · T8
  (paneId homonymes : une commande dont l'acteur détermine le workspace ne peut plus frapper
  l'homonyme de l'espace d'arrivée — À CONDITION que le rider soit OBLIGATOIRE SUR LE FIL, le
  repli legacy ne valant qu'au journal) · et elle SUBSUME le `home?` de S4-4 (T2), qui n'avait
  été inventé que parce que le reducer ignore qui dispatche.
  (Y5) ★ OBLIGATION MESURÉE (sceau p17-R1) : **un ctxId peut vivre dans DEUX workspaces par des
  commandes 100 % LÉGALES** — `detach-pane {toWindow: W}` dans l'espace A, `switch-workspace B`,
  puis `detach-pane {toWindow: W}` : appliqué, lint-clean, door-legal (mesuré ; atteint 22 fois
  par le seul detach dans un fuzz multi-workspace). Ni la porte, ni le reducer, ni le lint ne le
  voient : leurs maps sont PAR-WORKSPACE. Or la dérivation « le workspace d'un satellite = CELUI
  dont `satellites` a `hasOwn(W)` » est gravée AU SINGULIER en trois endroits — S4-3 (S5), W7 et
  (Y2) `wsOf(state, actor)`. La tranche qui IMPLÉMENTE cette dérivation doit donc la rendre
  totale (choisir, refuser, ou interdire la conjonction), sinon elle héritera d'un « celui »
  qui n'existe pas. Non payable au sceau S4-2 : zéro producteur applicatif des 3 kinds S4-2 ET
  des 4 kinds workspace aujourd'hui.
  (Y6) NOTÉ, PRÉ-S4-2 (p17-R2) : `undo` × `switch-workspace` — l'inverse `replace-layout` n'est
  adressé à AUCUN workspace, donc un undo après un changement d'espace ÉCRASE le layout de
  l'espace d'arrivée (mesuré). Le jumeau S4-2 est SAIN (l'inverse `detach-pane` est refusé
  proprement). C'est un défaut du patron `replace-layout` que (Y2) referme gratuitement en
  paramétrant le reducer par l'acteur.
  (Y4) COÛT CHIFFRÉ (relevé par la revue) : `layout-store.ts` 27 lentilles + 29 écritures ;
  `invertCommand` 27 bras ; hors store **60 références `activeWorkspace` dans 12 fichiers**,
  chacune devenant « quel workspace rend CETTE fenêtre » — c'est le gros œuvre, et il est
  COMMUN à toutes les issues. 36 fichiers de tests. **Parité byte d'ÉTAT intacte** dans tous
  les cas (aucun octet d'état ajouté).
  **★ CE QUI EST VÉRIFIÉ PAR MESURE (et ce qui ne l'est pas) — 2026-07-25.** Les designs
  ci-dessus ont été relus par des agents adversariaux ; leurs affirmations les plus porteuses
  ont été RE-VÉRIFIÉES par exécution avant gravure, parce qu'un finding ne se fonde jamais sur
  une signature, un commentaire ou un rapport. Mesuré :
  · **W7** — `close-window` sur une entrée d'un workspace NON ACTIF : REFUSÉ
    (« window 'ctx-w1' unknown ») ; APPLIQUÉ depuis son propre workspace. La commande passe la
    porte dans les deux cas : c'est bien le reducer qui refuse, pas le fil. Défaut d'aujourd'hui.
  · **W3** — promotion par `close-window 'refloat'` d'un satellite à DEUX cellules dockées :
    sortie mesurée `[{P1,24,24,320,240},{P2,40,40,320,240}]` — l'agencement est PERDU (seuls
    les flottants gardent leur rect). :509 dit « re-settle », pas « écrase ».
  · **T5 / `noopener`** — mesuré dans Chromium sous VRAIE activation utilisateur (clic), car
    sans gesture le bloqueur de popups confondrait le test : SANS `noopener` le handle est
    non-nul ET le document ouvert est accessible (même cluster d'agents — c'est le mécanisme
    derrière le partage de processus) ; AVEC `noopener` le handle est **null**, avec ou sans
    chaîne de features. La détection de popup bloqué et l'isolation de processus sont donc bien
    EXCLUSIVES l'une de l'autre, ce qui justifie « l'enfant commet son détachement ».
  · **T7 / cap des charts** — vérifié au CHEMIN DE MONTAGE, pas au commentaire du fichier :
    `layout-dom.ts` n'a AUCUNE référence à `satellites` et tout ce qu'il monte dérive de
    `ws().splitTree` / `w.floats` / `w.spatial` (les lanes RACINE). Un pane détaché ne monte
    donc rien aujourd'hui : le cap est correct, et il bascule à la minute où T1 monte la vue.
  · **S4-3 (S5) / noms de workspace** — mesuré : `add-workspace {name:'constructor'}` et
    `rename-workspace {to:'toString'}` PASSENT la porte. Valider `ws` en `isSafeId` refuserait
    donc des noms réellement légaux — le rejet tient sur le comportement, pas sur le sceau p4.
  · **X1 / roster** — vérifié au code (`hub-core.ts:202`) : une entrée est poussée par PORT
    helloed, sans dédup par ctxId. Compter les entrées ferait clignoter la barre au F5.
  NON MESURÉ, à vérifier au moment du code (ne pas traiter comme acquis) : le partage de
  PROCESSUS renderer sans `noopener` (seul le partage d'agent-cluster est mesuré) ; la
  disponibilité de `window.close()` sur une fenêtre ouverte avec `noopener` (W8 exige déjà une
  branche d'échec) ; le comportement de `pagehide` vs bfcache sur le relâchement des Web Locks.
  (f) HORS S4-2 (tranches suivantes) : bootstrap URL (S4-3, figé ci-dessus) ; le GESTE menu
  + window.open + la VUE satellite (S4-4) ; fermetures sales/orphelines RUNTIME + promotion
  root + toast (S4-5) ; dédup 3-voies (S4-6). Les concerns S4-2 du sceau S4-1 (effacement
  scopé aux-ports-vivants, isClientMsg complété, ordre claim-au-flush) se paient à la
  tranche qui câble leur consommateur (S4-4/S4-5), pas ici (toujours sans appelant).
- **S5 — UX CROSS-FENÊTRE** : crosshair bus (`wos-bus:link:<group>`, granularité BUCKET,
  rAF-coalescé, écho passif atténué SANS ligne de prix, anti-écho `srcCtxId` — le payload
  S7-U2 gelé INHÉRITE tel quel), undo par-`ctxId` (piles de commandes INVERSES re-soumises
  ordinaires ; l'historique hub sert la timeline, pas Ctrl+Z), visibilité publiée
  (suspension locale synchrone sur `document.visibilityState` + agrégation cross-fenêtre),
  « Calme »/thème = présentation de session (annonce bus, hors snapshot, max des deux avec
  l'OS par fenêtre).
- **S6 — RESTORE + WM + DRAG-EDGE** : restauration multi-fenêtre (une fenêtre au geste,
  bannière « Cet espace s'ouvrait sur N fenêtres — [Rétablir] », `getScreenDetails()`
  replace sinon cascade, « au lancement » armé au 1ᵉʳ geste), drag-beyond-edge + proxy
  visuel (WM API ; fallback = ré-ouverture via le hub), relais d'alarmes par le leader
  (`showNotification` tag=alertId — le HOOK seul, l'UX alarmes est un autre chantier).
- **S7 — DATA-PLANE (R1+R2)** : migration du feed dans le hub (retrait des 2 ponts
  `window.*`) + cache d'indicateurs partagé WORKER-SAFE (classe `timeAt` exclue nommément).
- **S8 — INTÉGRATION** : témoins e2e multi-PAGES playwright (pages d'un même contexte
  partagent le SharedWorker), R16 multi-fenêtres, goldens, campagne close
  (handoff/mémoire/merge/push).

## Obligations de preuve transverses

- Full check AVANT chaque passe de sceau ; `PORT_AUDIO_TESTS=4573` sur toute invocation
  playwright ; mutants cp→mute→ROUGE→cmp avec vérification d'écriture ; anti-zèle
  bilatéral ; commits FR granulaires + Co-Authored-By.
- Témoins multi-fenêtres : `context.newPage()` (même BrowserContext) = même SharedWorker ;
  la mort de fenêtre se simule par `page.close()` (propre) et par kill du renderer (sale).
- L'ancre S3 est LE gate de la campagne : aucun octet de comportement fenêtre-unique ne
  change avant S4.
- Chaque matrice S1/S2 a ses goldens bit-identiques (reducer pur déterministe) ; les
  scénarios de crash/rejeu sont des tables de vérité, jamais des échantillons.
