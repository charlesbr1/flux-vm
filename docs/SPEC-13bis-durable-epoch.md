# SPEC §13bis — La couche d'époque durable (records, axes, lois, producteurs)

**Statut** : normatif. Écrite d'un bloc au sceau R48 (pin `48f31b95a`), sur décision owner,
après 9 rounds adverses (R40→R48) dont 6 consécutifs où le HIGH frappait le fix de la
veille — le symptôme d'une couche multi-référentielle patchée incrémentalement sans texte
fondateur. Ce document EST ce texte : toute divergence entre lui et le code est un défaut
de l'un des deux, à adjuger par MESURE (loi 13 : rejouer avant de croire).

**Historique** : v1 attaquée le jour même par un agent adverse (10 findings, familles
A/B/C/D — sondes p1..p7, toutes rejouées par le pilote avant crédit). La passe a payé :
un TROU DE LOI (l'axe seq / CAS d'atterrissage — le same-rev/same-line d'un successeur
ADOPTÉ, R43-F1 par la 3e porte), la porte de rev manquante dans l'adoption ET dans la
capture, le re-stamp fatal-au-lieu-de-best-effort, la voix fantôme du plafond, la parité
de clé du journal — et les mensonges du texte lui-même (INV-8.5, §11.1, l'adossement de
l'invariant phare). La v2 a ensuite passé son ROUND DE VALIDATION (RV1 — verdict : PAS
blanc) : **1 payable HIGH, le 21e défaut-dans-le-fix, dans l'axe seq lui-même** —
l'attente du successeur devenait STALE À VIE quand l'octet d'un mort atterrissait dans la
fenêtre [open ; premier compact] (4/4 compacts refusés par son PROPRE CAS, zéro signal,
disque ≡ l'image du mort ; contre-factuel mesuré : SANS l'axe, le même successeur
convergeait). Fermé par le **CAS BOUCLANT** (INV-6.6). Le présent document est la v2.1,
alignée sur le code payé.

**Périmètre** : la couche d'époque durable de `src/layout/db-writer.ts` et son incarnation
IDB `src/layout/idb-durable-store.ts` — les records, le juge scalaire, les cinq axes
d'adoption, les trois lois de store (`epochSaturated`, `metaRegresses`,
`snapshotRegresses`), le compteur d'atterrissage (`nextSnapshotSeq`), les producteurs
(open / compact / réparation de boot) et le non-producteur (adoption S3ter), les deux
instants de jugement. Le fold de boot, persist et la parité lecteur (portes [R37]→[R39])
sont cités seulement où les lois s'y adossent.

**Méthode d'adossement** : chaque invariant porte (a) son énoncé normatif, (b) le
contre-exemple MESURÉ qui l'a payé (round Rnn ou seal trunk pnn — Annexe A), (c) son
témoin (nom de test dans `src/layout/db-writer.test.mjs`, stable aux renumérotations) et
son mutant (driver `mutate-r4N.py`, verdict anti-M7 : exit≠0 ∧ fail≥1 ∧ tests==baseline).
Un invariant sans témoin-sur-l'instrument-qui-retarde-DANS-le-store est réputé NON couvert
(leçon 65 : `parkSnap` a un angle mort structurel — `prevAtEntry ≡ prevAtLanding`).

---

## §1 — Le modèle : trois records, deux référentiels de durabilité

Le disque porte trois records :

- **`MetaRecord { line, writes? }`** — hors du cycle snapshot/journal. `line` est l'époque
  de ligne d'historique (style Raft-term : chaque boot writer EST une ligne neuve) ;
  `writes` est l'empreinte d'adoption (bumpée par chaque compaction).
- **`SnapshotRecord { rev, state, line?, seq? }`** — l'image compactée. `line` est
  l'époque de l'ÉCRIVAIN qui l'a posée (writer-supplied) ; `seq` est le compteur
  d'ATTERRISSAGE, assigné par le STORE (jamais par un writer — §7).
- **`LogRecord { rev, cmd }`** — le journal, append-only PAR REV.

**INV-1.1 (les deux référentiels)** : la meta s'écrit en durabilité **STRICT** ; snapshot
et journal s'écrivent en **RELAXED**. Conséquence normative : l'état
`{meta fraîche, record/journal anciens}` est ATTEIGNABLE par un simple rollback OS (le
relaxed recule, le strict survit) — les lois DOIVENT le traiter comme un état légal du
disque, jamais comme une préuve d'hostilité. C'est ce rollback qui fabrique
`meta.line = 5` sous `snapshot.line = 2^53−1` (le record d'avant un repli ressuscité) : la
cible modélisée de R46-F1. L'état inverse `{meta ancienne, record neuf}` n'est PAS
atteignable par le disque — quand on l'observe, c'est l'octet tardif d'un writer mort, et
c'est précisément ce que les lois §5–§6 refusent.
*Pourquoi strict pour la meta* (seal s3bis-p3) : un bump de ligne annulé par rollback
ferait RÉGÉNÉRER la même ligne au writer suivant — réutilisation servie, le bi-key client
aveugle à la fourche.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-1.2 (append-only par rev)** : un rev déjà journalisé REFUSE — jamais un
remplacement. IDB : `add()` (ConstraintError), jamais `put()` ; le miroir mémoire refuse
d'une seule voix. [R39] — mesuré : `put` remplaçait en dernier-gagne un record acké (le
rollback silencieux que §13bis interdit).
Témoin : `lost MID-WRITE: persist rejects…` + parité IDB de la suite T-C.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-1.3 (ordre du journal non spécifié)** : `readLog` peut rendre `[n+1, n]` (appends
pipelinés) ; tout fold TRIE par rev avant de plier. Le store de référence rend
délibérément l'ordre d'insertion pour modéliser cette réalité.
Témoin : `a journal holding [2, 1] boots as [1, 2]…`.

**INV-1.4 (les portes d'enveloppe)** : un record qui n'est pas `{rev: uint sûr}` n'est pas
un record (`isLogRecordShaped`) ; il est doué AVANT le tri (un record `null` jetait dans
le comparateur — [R38]) et purgé par `truncateLog` (une clé string trie au-dessus de tout
nombre : aucun `upperBound` ne l'atteint jamais — laissée, elle re-déchire chaque boot).

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.

## §2 — Le juge scalaire unique : `isDurableRev`

**INV-2.1 (UN juge)** : tout scalaire `rev` / `line` / `writes` / `seq` venu du disque
passe par `isDurableRev` (un entier SÛR ≥ borne, vivant en `hub-protocol.ts` — le client
le partage, [R40] F6) — JAMAIS une re-formulation inline. Deux portes divergentes ont payé
deux fois ([R39]⇄[p18] : `Number.isInteger` laissait passer `1e21`, `1e21+1 === 1e21`
gelait le curseur À VIE).
**Pourri = ABSENT = 0** en LECTURE : une valeur illisible ne bloque jamais l'époque neuve
qui la répare (fail-ouvert côté lecture). Côté PRODUCTION, fail-fermé : le producteur
n'émet QUE du juge-légal ([R43] F3 — `{line: 2^53−1}` est légal au juge et son successeur
ne l'est pas ; écrit tel quel, le store monotone refusait à vie).

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-2.2 (un record à rev pourri ne témoigne sur AUCUN axe)** — [R48] F1, ÉTENDU par la
passe d'attaque : la porte `isDurableRev(snap.rev)` s'applique PARTOUT où un
`SnapshotRecord` témoigne — le fold de boot, la parité lecteur, `epochSaturated`, le
`prev` de `snapshotVeto` (les axes rev, line ET seq : `landedSeqOf`), la domination de
l'open (§8.1), le re-stamp (exclu — §8.1), **l'adoption** (SPEC-ATK F2 : la ligne du
record s'y lisait SANS la porte — `{rev: 3.5, line: MAX}` faisait fourcher CHAQUE
hand-off, phantom-fork → drain → realm terminated, pendant que les six autres juges le
tenaient pour ABSENT) et **la capture** (`fingerprintOf` de hub-core, le frère du même
défaut : sans la porte, la capture lisait le seq du rot pendant que la relecture
d'adoption corrigée le lit 0 — fourche à tort permanente).
Corollaire doctrinal (ré-adjugé p19⇄R44⇄SPEC-ATK) : le rot n'est pas non plus un
MOUVEMENT — une adoption capturée AVANT l'atterrissage d'un rot ADOPTE (le disque UTILE
n'a pas bougé ; le premier compact l'écrase) ; l'hostile-qui-écrit-du-rot ne force plus
un respawn par lap (le coût que R45-F2 documentait : 6 fourches / 0 adoptions).
Contre-exemple fondateur (R48-F1) : le ré-alignement était gardé par `isDurableRev(rev)`
et la réparation par `dropped > 0` — l'INTERSECTION des deux gardes était le trou
(journal vide, voie legacy) : un record `{rev: 3.5, line: 2^53−1}` gelait la saturation à
vie, `[1,1,1,1,1,1]`, S3ter morte (leçon 66 : quand deux gardes se composent, leur
intersection est le trou).
EXCEPTION voulue : le PLAFOND (INV-6.1) tire même sur un `prev` pourri — il ne lit pas
`prev`, il compare `next` à la META.
Témoins : `record {rev pourri, line MAX} : les lignes AVANCENT…` (M-R48-ROT-TESTIFIES) ·
`un record à rev POURRI n'est PAS ré-estampillé…` · porte de l'open (M-R48-ROT-DOMINATES)
· `record {rev: 3.5, line: MAX} : l'adoption ADOPTE…` (M-SPEC-ADOPT-ROT-GATE) ·
`p19 MED ⇄ [R44] F2 ⇄ [SPEC-ATK F2]…` (hub-core.test.mjs).

## §2bis — LE JETON DE CLÔTURE (`meta.fence`) — la loi qui rend les autres secondaires

**INV-2bis.1 (deux rôles, deux quantités)** : `line` est l'ÉPOQUE VISIBLE DU CLIENT (elle
doit rester STABLE sous adoption — la détection de fourche en dépend) ; `fence` est
l'AUTORITÉ D'ÉCRITURE (elle bumpe à CHAQUE prise de rôle, sans exception). **Leur
confusion est la racine des 22 « défauts dans le fix » de la campagne** : `line` ne
pouvait pas clôturer, alors trois axes de substitution (rev, plafond, seq/CAS) ont été
boulonnés par-dessus, et chaque round trouvait une nouvelle INTERSECTION de leurs angles
morts (leçon 66, payée 22 fois).
Témoin de la SÉPARATION elle-même : `l'adoption prend un JETON neuf sans toucher à sa ligne`
(M-SEAM-ADOPT-TOKEN) — la ligne GARDÉE et le jeton BUMPÉ dans le même geste, ce qui est
exactement ce que cet invariant sépare.

**INV-2bis.2 (le producteur)** : le STORE assigne le jeton à chaque acquisition —
`openDbWriter` ET `adoptDbWriter` — dans la MÊME écriture STRICT que le bump de ligne
(atomique : jamais un writer servi sans jeton durable, jamais deux writers sur le même
jeton). ✅ **« atomique » est désormais un FAIT DU CODE, pas un objectif** : l'acquisition
est UNE PRIMITIVE DU SEAM, `DurableStore.acquireEpoch(bumpLine)` — voir §2ter. Les cinq
rounds RV3→RV7 avaient tenté d'obtenir l'atomicité par la LOI (le CAS d'acquisition, RETIRÉ
en §2ter) ; c'est le seam qui la donne. Un writer RE-STAMPE son jeton dans chacun de ses `writeMeta`
— **non pas** « sans quoi son propre bump l'effacerait » (RV5-F4, re-mesuré FAUX par RV6 :
`metaPreservingFence` le préserve), mais parce qu'un producteur DÉCLARE ce qu'il écrit :
l'explicite se juge (le CAS lit `next.fence`), l'implicite ne se juge pas.
Repli à 1 à saturation.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-2bis.2bis (LA LOI DE STORE — RV3-F1, la racine des 4 findings du round ; RÉDUITE par
le seam à une ÉGALITÉ)** : le jeton a une loi de RECORD (INV-2bis.3) **ET une loi de STORE**
— `metaRegresses` refuse tout `writeMeta` dont le jeton n'est pas **EXACTEMENT** celui du
disque (`next.fence ≠ 0 ∧ next.fence ≠ prev.fence ⇒ REFUS`). Depuis le seam, le SEUL
`writeMeta` qui existe est celui d'un writer qui RE-STAMPE le sien (le bump de `writes` de
`compact`) : la loi n'a donc plus qu'une question à poser, et un « +1 » y est désormais
REFUSÉ — c'est le point, une acquisition n'emprunte plus cette porte. (Avant le seam :
monotonie `nextFence < prevFence`, puis le CAS ±1 de RV5, puis les deux sens de RV6.) Sans elle, l'octet meta TARDIF d'un mort réécrivait son propre jeton
périmé (le writer re-stampe le sien dans chacun de ses trois `writeMeta`) sous une ligne
ÉGALE — que l'adoption garde PAR CONTRAT (INV-8.14) — et un `writes` qui AVANCE : accepté.
Le jeton du disque reculait, puis le porteur du jeton COURANT se faisait refuser par sa
propre loi (mesuré : promotion S3ter perdue en un coup ; 4/4 re-tentatives refusées à vie
sur la branche same-target p25). C'est [R42] F4 — « une clôture ne rattrape pas un octet
ÉMIS ; la monotonie appartient au STORE » — appliqué à l'axe du jeton.
MONOTONE ici, ÉGALITÉ pour le record : le writer vivant re-stampe le MÊME jeton (égal ⇒
passe) et seule une acquisition le fait monter.
**Et le store PRÉSERVE le jeton** : une écriture SANS jeton (vieux build, fixture) ne peut
pas l'EFFACER — sinon le vivant serait refusé par la loi de record (son jeton ≠ meta
absente). Le jeton appartient au DISQUE, pas à l'écrivain qui passe.
Témoins : `l'octet meta tardif d'un mort est REFUSÉ…` (M-RV3-META-FENCE) · `le repli de
saturation reste ADMIS…` (M-RV3-FENCE-PRESERVE).

**INV-2bis.2ter (UNE porte, UNE voix — les deux stores)** : la préservation
(`metaPreservingFence`) et la voix du refus (`metaVetoMessage`) sont des composeurs
PARTAGÉS, comme `snapshotVeto`/`snapshotVetoMessage`. Trouvé par auto-revue AVANT le
sceau : j'avais écrit la préservation avec `Number.isSafeInteger` côté IDB et
`isDurableRev` côté miroir — un jeton NÉGATIF (safe-integer mais pas un rev durable)
aurait été préservé d'un côté, écrasé de l'autre : la classe deux-portes [R39]/leçon 35,
déjà payée 4 fois ; et les deux voix avaient divergé (INV-10.5 : seul le miroir nommait
l'axe du jeton). Témoin : `préservation ET refus : le miroir et IDB répondent à
l'identique, y compris sur un jeton POURRI` (M-RV3-PARITY ; mutants M-RV3-PARITY-DOOR / -VOICE).

**⚠ DISCIPLINE D'ADOSSEMENT (RV4-F4)** : une ancre citée ici est un NOM DE TEST présent
dans `src/`. Un nom de MUTANT (driver du banc) n'en est pas un — la confusion a fait
passer pour « adossée » une propriété que personne n'avait écrite (RV4-F1 : la clause
d'ÉGALITÉ survivait à son effacement sur 2240 tests, parce que ses quatre témoins avaient
été perdus par un merge « take theirs » en bloc et que RIEN ne surveille le nombre de
tests). Vérification : `grep` de chaque ancre dans `src/` avant de la citer.

**INV-2bis.2quater — RETIRÉ (le CAS D'ACQUISITION, RV5-F1 → RV7-F1) — remplacé par §2ter.**
Cet invariant exigeait du jeton l'ÉGALITÉ ou **+1 exactement** dans `metaRegresses`, plus une
clause « la ligne ne BOUGE pas — dans les deux sens — sous un jeton égal » (RV6-F1/F2). Il
était la tentative d'obtenir par la LOI l'atomicité qu'INV-2bis.2 annonçait. **Trois raisons
de le retirer, toutes MESURÉES :** (a) sa dérivation (« la ligne avance ⇒ le jeton avance »)
était vraie de l'INTENTION du producteur, fausse au moment de l'ATTERRISSAGE — RV7-F1 : elle
refusait la fondation d'un `openDbWriter` VIVANT, jamais volé, seul tenant du lock, sur un
disque SAIN (voie legacy : LECTEUR POUR LA VIE DU DOCUMENT) ; (b) elle imposait un PERDANT DE
CAS, donc une boucle de re-tentative dans les deux points d'entrée, donc une garde pour ne pas
masquer une vraie panne ; (c) elle n'était que le CINQUIÈME axe d'ÉTAT, et les cinq fenêtres
payées de RV3 à RV7 ont toutes la MÊME forme — l'octet d'un mort atterrit dans l'intervalle
[le successeur acquiert ; le successeur écrit], où l'état est ambigu PAR CONSTRUCTION.
**Depuis le seam, aucun writer ne CALCULE de jeton ; il n'y a plus d'intervalle, donc plus
de CAS, plus de perdant, plus de boucle, plus de garde.** La loi de store se réduit à
l'ÉGALITÉ (INV-2bis.2bis). Les trois témoins de RV5/RV6/RV7 sont RÉ-ADJUGÉS, pas supprimés :
leur scénario n'a plus de PRODUCTEUR, et la propriété plus forte qui les remplace est
witnessée par le bloc `[SEAM]` (M-SEAM-*, §2ter).

**INV-2bis.3 (la loi, en UNE comparaison)** : `next.fence ≠ 0 ∧ next.fence ≠ meta.fence
⇒ REFUS`. **ÉGALITÉ, pas monotonie** — un jeton SUPÉRIEUR n'a aucun producteur légitime
(le store bumpe la meta avant de servir), ce qui ferme d'un coup la famille que le
PLAFOND [R47] fermait par un axe séparé, et sans la brique de saturation ([R43] F3 :
après un repli à 1, un mort porteur de 2^53−1 est refusé, là où une monotonie l'admettrait
— M-FENCE-EQUALITY).

**INV-2bis.4 (ce que ça garantit)** : le VIVANT passe TOUJOURS (rien ne bouge le jeton
tant qu'il tient le lock — seule une acquisition le bumpe, et une acquisition est
précisément ce qui le tue) ; le MORT est refusé TOUJOURS, sans consulter rev, ligne,
plafond ni attente. Le scénario qui a coûté 22 paiements — rev gelé (voie legacy) ∧ ligne
gardée (adoption) ∧ sous le plafond ∧ attente fraîche — meurt sur une comparaison
(M-FENCE-LAW, M-FENCE-ADOPT).

**INV-2bis.4bis (les trois portes de l'acquisition — RV3 F2/F3/F4)** : (a) l'adoption est
un site d'ÉCRITURE depuis le jeton : sa clôture est COLLÉE (INV-8.2 — elle était le seul
point d'entrée writer sans stolen-check ; volée, elle écrivait quand même ET rendait un
writer) ; volée ⇒ FOURCHE, le contrat du perdant. (b) Son jeton se dérive de la lecture
DU PRÉDICAT, jamais d'une seconde lecture : celle-ci ouvrait un read-modify-write non
atomique et son `catch` mappait une panne transitoire sur la valeur du REPLI, donnant
DEUX prises de rôle sur le MÊME jeton. Une panne de lecture relâche et jette. (c) TOUT
producteur de record estampille — le bras de guérison p42/p43 était le dernier nu, et son
unique bouclier était un check MOU en processus, ce que INV-5.1 déclare « ceinture, jamais
preuve » : volé pendant son écriture, il posait un record HORS de la loi de clôture.
Témoins : M-RV3-ADOPT-GUARD · M-RV3-ADOPT-READ · M-RV3-HEAL-STAMP (ce dernier ÉNUMÈRE les
producteurs par lecture de la source — un producteur neuf non estampillé le rougit).

**INV-2bis.5 (les deux fenêtres qui restent, et qui les garde)** :
(a) **INTRA-writer** — deux octets du MÊME writer (son propre octet parqué par un stall
p23) portent le même jeton : la clôture ne discrimine pas, l'axe SEQ (INV-6.6) le fait
(M-FENCE-INTRA) ; (b) **TIER LEGACY** — un octet SANS jeton (vieux build, disque
d'avant la clôture) échappe à la loi : les axes de substitution (rev, ligne, plafond,
seq) et la machinerie de recalage/ré-émission (RV1/RV2) gardent tout leur emploi LÀ, et
nulle part ailleurs.

## §2ter — LE SEAM : l'ACQUISITION est une OPÉRATION ATOMIQUE DU STORE

**INV-2ter.1 (la primitive)** : `DurableStore.acquireEpoch(bumpLine) → {line, writes, fence,
snapshot}`. Dans UNE transaction, le store lit la meta ET le snapshot, produit l'époque servie
et le jeton par la routine PARTAGÉE `computeEpoch`, et écrit la meta. Miroir : le modèle
mono-thread de JS EST l'atomicité (aucun `await` entre lecture et écriture). IDB : UNE tx
`readwrite` **STRICT** sur `[meta, snapshot]` (s3bis-p3 — un bump `relaxed` rollbacké
régénérerait la ligne ; [R46] F1 — la lecture du record doit être atomique avec l'écriture de
la meta). `bumpLine: true` = boot aveugle (nouvelle ligne d'historique) ; `false` = adoption
S3ter, qui GARDE sa ligne (INV-8.14) et ne prend qu'un jeton neuf.
Témoins : M-SEAM-ASSIGN · M-SEAM-ADOPT-TOKEN · M-SEAM-PARITY · M-SEAM-IDB-STRICT.

**INV-2ter.2 (ce que ça ferme, par CONSTRUCTION et non par énumération)** :
· aucun writer ne calcule jamais un jeton ⇒ **deux writers n'en portent jamais le même** ;
· l'acquisition n'a plus d'INTERVALLE — elle a commis ou elle n'a rien fait ⇒ il n'existe
  plus d'« octet d'acquisition en vol » à juger tardivement ;
· la loi de la meta se réduit à UNE égalité : plus de clause de sens, de tier, de
  saturation, ni de « perdant du CAS ».
Les cinq fenêtres RV3→RV7 vivaient TOUTES dans cet intervalle. Témoins : M-SEAM-NO-INTERVAL-
(les trois instants : l'octet du mort atterrit AVANT, PENDANT, APRÈS l'acquisition — le
writer vivant est servi dans les trois cas) · M-SEAM-EQUALITY · M-SEAM-SATURATION ·
M-SEAM-LIVING · M-SEAM-FAIL-HONEST (une panne d'acquisition jette : plus de boucle à masquer).

**INV-2ter.3bis (LE CAS D'AUTORISATION — RV8-A F1 / RV8-B F4, deux repros INDÉPENDANTES)** :
`acquireEpoch(bumpLine, stillAuthorized?)`. La garde est lue **DANS la transaction, à
l'instant de COMMETTRE** (le veto-dans-`onsuccess`, l'idiome déjà établi par
`writeMeta`/`writeSnapshot`) ; refus ⇒ `tx.abort()` + `UnauthorizedAcquisitionError`, que
les deux points d'entrée mappent sur leur réponse de PERDANT (lecteur / fourche).
**Pourquoi le check du writer ne pouvait pas suffire** : `acquireEpoch` commence par
`await db()`, et sur la PREMIÈRE opération d'un contexte c'est un `indexedDB.open()` — le
chemin de boot de production. Au moment de son check, le demandeur **n'a pas encore de
transaction** : elle naît après. Un vol + l'acquisition COMPLÈTE du successeur tiennent dans
cette fenêtre (mesurée à **8 tours** sur une connexion froide), la tx du perdant est créée
APRÈS celle du vainqueur, commet APRÈS, et **PÉRIME le jeton d'un writer VIVANT** — 0/4
compacts, `fenced() === false`, journal jamais tronqué, snapshot jamais posé, ZÉRO signal,
pour la vie du document. Mon INV-2ter.3 disait « le store SÉRIALISE les acquisitions » :
c'était vrai des TRANSACTIONS, pas des ACQUISITIONS — un ARGUMENT, pas une mesure, et faux.
Témoins : M-RV8-CAS-AUTORISATION · M-RV8-CAS-ADOPTION · M-RV8-GARDE-SYNCHRONE.

**INV-2ter.3ter (LA PERTE SE LIT SYNCHRONEMENT — `WriterLease.isLost()`)** : `lost.then(cb)`
place `cb` dans la file de microtâches, et l'adaptateur EXPÉDIÉ résout `lost` depuis un
`.catch()` — deux sauts après le signal plateforme. Mesuré : le check d'acquisition ne tirait
à **AUCUNE** profondeur d'attente (0→10) contre `createWebLocksHost`, alors qu'il tirait
contre le host mémoire (signal synchrone). **Le remède du round précédent avait été validé
contre un host plus rapide que la plateforme.** Un drapeau posé dans le MÊME job que le
signal est la seule vérité qu'une transaction puisse consulter. Le jumeau `TombstoneLease`
porte le même contrat (il est passé TEL QUEL à `adoptDbWriter`).
**Portée exacte, MESURÉE (RV9-B F3, re-mesuré ici)** : sur l'adaptateur expédié, après
l'éviction, `isLost()` devient vrai à **1 microtâche** et `stolen` à **2** — la fenêtre où le
synchrone sait et l'asynchrone ignore vaut donc UNE microtâche, et `openDbWriter` cède déjà
une microtâche avant sa garde : à CETTE fenêtre-là, `!stolen` seul suffirait. Ce que
`isLost()` couvre réellement, c'est la **LATENCE DE NOTIFICATION entre contextes** (RV9-A F1 :
`isLost()` est lui-même en retard sur le GRANT au successeur) — là, `stolen` ne tire jamais à
temps. Écrit ici parce qu'un instrument de test avait exagéré la fenêtre d'un facteur ~10⁴
en prétendant modéliser la plateforme : un instrument infidèle donne une preuve fausse.
Témoins : M-RV8-ISLOST-SYNC · M-RV8-WEBLOCKS-ISLOST · M-RV8-GARDE-SYNCHRONE (mutants R4·R5·R6).

**INV-2ter.3quater — RÉÉCRIT (RV9-A F1 / RV9-B F2). CE QU'IL DISAIT ÉTAIT UN TROU.**
Il posait une CEINTURE : « périmé malgré tout, le writer RE-ACQUIERT et ré-émet une fois,
gardé par `!lease.isLost()` ; un vrai mort ne passe jamais là ». **La garde était aveugle
exactement là où le mécanisme existait** : le résiduel EST, par définition, l'instant où
`isLost()` est FAUX pour un mort. D'où un dilemme sans troisième branche — si le résiduel
n'existe pas, la reprise est du code mort ; s'il existe, c'est un trou. MESURÉ (deux agents,
repro rejouée) : le compact d'un mort RÉUSSISSAIT — il reprenait le jeton du vivant (2→3) et
son image périmée ÉCRASAIT celle du successeur au MÊME rev (« égal passe » : drain legacy,
`promote()` à bootRev constant, réparation de boot), `fenced()` FAUX des deux côtés, donc
aucun supersede : **rollback silencieux d'un geste durable**. La reprise ré-alignait à elle
seule TROIS des axes de substitution du mort (`snapSeq`, `line`+plafond, `fence`) ; il ne
restait que le `rev`, le seul axe où l'égalité passe.
**LA LOI EST DONC : NE PAS RÉ-ACQUÉRIR.** Un writer ne peut pas savoir, localement, s'il est
le vivant ou le mort. Ce qu'il peut faire est ce que le module fait partout ailleurs
(doctrine p13) : CONSTATER que le jeton du disque n'est plus le sien, et **FAIL-STOP** —
`fenced()` passe à vrai, `hub-core` supersede, le realm draine, le boot suivant DOMINE.
Bruyant, borné, convergent ; et sûr pour le mort comme pour le vivant, parce qu'il ne
prétend pas distinguer ce qui n'est pas distinguable. Contrepartie indispensable, witnessée :
une VRAIE panne (jeton du disque INCHANGÉ) ne fence PAS — sinon la re-tentative p23/p25
mourrait avec la reprise. Témoins : M-RV9-PERIMAGE-FAILSTOP · M-RV9-MORT-SANS-RESURRECTION ·
M-RV9-PANNE-NE-FENCE-PAS (mutants R7 · R8 · R9).

**INV-2ter.3 (ATOMIQUE ≠ AUTORISÉ — le trou du remède, trouvé par le banc et MESURÉ)** :
l'atomicité garantit qu'une acquisition ne peut pas être *tardive* ; elle ne garantit PAS
qu'elle soit *autorisée*. Un `openDbWriter` volé pendant `lockHost.acquire` acquérait quand
même : il prenait le jeton SUIVANT et **PÉRIMAIT celui du vainqueur DÉJÀ SERVI** — mesuré :
jeton du vainqueur 1, disque à 2, **0 compact accepté / 4 refusés, `fenced() === false`, zéro
signal** — la forme EXACTE de RV5/RV6, rouverte par le remède lui-même. Cause : la clôture
d'AVANT était **DEAD CODE** (le tracker `stolen` est armé sans aucun `await` avant le check,
donc il ne pouvait jamais être vrai ; le mutant qui le supprime SURVIVAIT au gate entier).
Cure : un tour de microtâche avant le check, qui laisse la notification de perte s'installer.
⚠ **La suite de ce paragraphe était FAUSSE et a coûté deux HIGH** — je l'avais écrite ainsi :
« Résiduel BORNÉ, non consigné parce que DÉMONTRÉ inoffensif : un vol qui arrive après ce
tour laisse notre transaction déjà en file — le store SÉRIALISE les acquisitions, donc celle
du vainqueur commet APRÈS la nôtre et DOMINE. » La transaction n'est PAS en file au moment du
check (voir INV-2ter.3bis) ; « démontré » qualifiait un ARGUMENT, jamais une mesure. Le
résiduel réel est celui d'INV-2ter.3quater, et il est CONSIGNÉ (§11), pas déclaré inoffensif. Témoin : M-SEAM-LOSER-NO-ACQUIRE (mutants
S11-OPEN-SANS-CLOTURE-AVANT, S11b-SANS-YIELD).

**INV-2ter.4 (le prédicat de l'adoption est RE-VÉRIFIÉ sur la lecture de l'acquisition)** :
entre le prédicat 5 axes d'`adoptDbWriter` et son acquisition vivent trois `await`
(`readSnapshot`, le `readLog` de `durableMaxOf`) — le MÊME intervalle que le seam supprime
pour l'open. Le store ayant lu `line`, `writes` et le record DANS sa transaction, l'adoption
les recompare : toute divergence ⇒ **FOURCHE** (sa définition même, INV-8.14 — on répond un
instant plus tard, et exactement). Sans cette re-vérification, l'octet de compact d'un mort
atterrit dans l'intervalle (jeton encore valide, aucune acquisition n'ayant eu lieu),
l'adoption sert l'empreinte d'AVANT, et son propre bump la REGÈLE d'un cran : la classe
d'érasure p19, par la porte censée la fermer. Le jeton déjà pris n'est pas un dommage —
aucun writer ne le porte, et le prochain acquéreur en prend un autre.
Témoin : M-SEAM-ADOPT-RECHECK (mutant S8-ADOPTION-SANS-RECHECK).

## §3 — Les cinq axes d'adoption

L'empreinte que la promotion S3ter capture à son boot éphémère et re-juge SOUS le lease :

| Axe | Producteur | Ce que lui seul voit |
|---|---|---|
| `line` | l'open (bump), strict | un writer a re-booté (époque neuve) |
| `durableMax` | append du journal — `durableMaxOf(store, snapRev)`, une propriété du STORE, jamais un point d'arrêt de fold ([R38]) | le mourant a encore journalisé |
| `writes` | compact (bump-par-cible §8.2), strict | la voie legacy à rev GELÉ : snapshot-on-change qui ne bouge ni line ni durableMax ni snapRev (p19) |
| `snapRev` | compact + réparation de boot | la réparation torn-tail d'un locataire — la SEULE mutation qui ne bouge aucun des trois axes précédents ([R41] F4) |
| `snapSeq` | **le STORE**, atomique avec l'état (§7) | la fenêtre d'atterrissage : snapshot posé, `writeMeta` d'atterrissage tué par l'éviction — les 4 autres axes gelés pendant que le disque a bougé ([R44] F2) |

**INV-3.1** : l'adoption compare les CINQ, strictement (`!==` sur chacun). Toute
différence ⇒ `{forked: true}` + release DANS la fonction (jamais de zombie holder).
Témoins : `inchangé : writer MÊME ligne…` · `fourche par LIGNE…` · `fourche par
DURABLE…` · `capture stable → le locataire répare son tail déchiré…` (M-R41-SNAPREV-AXIS)
· `éviction JUSTE APRÈS l'atterrissage (writes gelé)…` (M-R44-ADOPT-SEQ,
M-R44-FIVE-AXIS-CAPTURE).

## §4 — La saturation : `epochSaturated`, LE juge unique

```
epochSaturated(meta, snap) :
  s        = snap si snap ≠ null ∧ isDurableRev(snap.rev), sinon null      [INV-2.2]
  metaLine = porte(meta.line) ; snapLine = porte(s.line)                    [INV-2.1]
  retour     max(metaLine, snapLine) === 2^53−1
```

**INV-4.1 (UN juge, DEUX records)** : l'époque n'est épuisée que si le MAX des deux lignes
du disque touche `2^53−1`. Le producteur (open) domine les deux records depuis [R45] ; ses
deux lois doivent voir la MÊME quantité — mesuré sinon (R46-F1) : meta 5 + snapshot MAX ⇒
l'open émet le repli 1 et SA PROPRE loi meta le refuse (brique, jetée à chaque boot, lock
relâché — et `[1,1,1,1]` dans le cas aligné). Atteignable par INV-1.1 (rollback du record
relaxed sous meta strict survivante).
**INV-4.2 (rot ne témoigne pas)** : voir INV-2.2 — un record à rev pourri est `null` ici.
Témoins : `record MAX + meta BASSE (le rollback relaxed modélisé en VÉRITÉ de store)…`
(M-R46-EPOCH-SAT) · `record {rev pourri, line MAX}…` (M-R48-ROT-TESTIFIES) · scènes
discriminantes sous meta BASSE (sous meta saturée les deux mondes coïncident — un mutant
n'est discriminé que par une CONSTRUCTION ÉTAGÉE saturée-puis-rollback).

## §5 — La loi de la meta : `metaRegresses(prev, next, snap)`

```
prev = null                                          ⇒ PASSE (premier record)
lineRegresses   = nextLine < prevLine  ∧ ¬epochSaturated(prev, snap)
writesRegresses = nextWrites < prevWrites ∧ prevWrites ≠ 2^53−1
fenceMismatch   = nextFence ≠ 0 ∧ nextFence ≠ prevFence          # §2ter : ÉGALITÉ
legacyLineMove  = nextFence = 0 ∧ prevFence ≠ 0 ∧ nextLine ≠ prevLine
refus = lineRegresses ∨ writesRegresses ∨ fenceMismatch ∨ legacyLineMove
```
**Chaque clause a un PRODUCTEUR nommé, et aucune n'en a plus qu'un** (c'est le critère qui
a manqué pendant cinq rounds) : `fenceMismatch` juge le re-stamp d'un writer (le seul
`writeMeta` qui existe depuis le seam) ; `legacyLineMove` juge un vieux build sur un disque
jetonné ([R44] F1 — un octet nu n'a aucune AUTORITÉ pour bouger la ligne) ; `lineRegresses`
et `writesRegresses` gardent le monde PRÉ-jeton, où `fenceMismatch` est muette.

**INV-5.1 (monotonie du STORE, pas du writer)** : une clôture côté writer ne rattrape pas
une écriture DÉJÀ ÉMISE ([R42] F4 — mesuré : open volé PENDANT son writeMeta rend `null`
ET son octet atterrit quand même, `{2,6}` restauré `{2,5}`, adoption ADOPTE, geste
effacé). La loi vit dans le store ; le stolen-check de l'open (INV-8.2) est la ceinture,
jamais la preuve.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-5.2 (l'échappement de saturation lit les DEUX records)** : le repli de `line` n'est
admis que sous `epochSaturated(prev, snap)` — la version mono-record
(`prevLine ≠ MAX`) était copiée d'un monde où `prev` et la source du repli étaient le
même record ; depuis la domination [R45] le repli peut venir du SNAPSHOT saturé pendant
que la meta est basse (R46-F1).
**INV-5.3 (writes mono-record)** : l'axe `writes` n'a qu'une source et un référentiel —
pas de jumeau à consulter ; son repli n'est admis qu'à SA propre saturation.
**INV-5.4 (égal passe)** : la loi est strictement-inférieur sur chaque axe.
**INV-5.5 (par axe)** : la saturation de `line` n'ouvre RIEN à `writes`, ni l'inverse
([R43] F3).
Témoins : `open volé PENDANT son writeMeta : W1 rend null ET son écriture tardive est
REFUSÉE…` (M-R42-META-MONOTONE) · `la loi de monotonie est celle du STORE, sur le juge
SSOT…` · `{line: 2^53−1} : l'open RÉUSSIT (repli à 1…)…` (M-R43-SAT-LAW, M-R43-SAT-OPEN)
· `le JUMEAU writes…` (M-R43-SAT-WRITES) · `le 3e JUMEAU (union p25)…`
(M-R43-SAT-LANDING).

## §6 — La loi du snapshot : `snapshotVeto(prev, next, meta)` → axe | null

La loi rend l'AXE du refus (`'ceiling' | 'rev' | 'line' | 'seq'`) ou `null` — la voix
(§9, INV-9.4) nomme cet axe sans re-formuler le jugement (classe deux-portes [R39]).
`snapshotRegresses` est le wrapper booléen historique (`veto !== null`).

```
1. PLAFOND   : nextLineCap > metaLineCap             ⇒ 'ceiling' (avant toute lecture de prev)
2. p = prev trusté par rev (INV-2.2) ; si p ≠ null :
   REV       : nextRev < prevRev                     ⇒ 'rev'    (pas de clause de saturation)
   LIGNE     : nextLine < prevLine ∧ metaLine ≥ prevLine ⇒ 'line'
   (metaLine < prevLine = SIGNATURE DE WRAP/ROT — l'axe ligne CÈDE)
3. SEQ (CAS) : next.seq FOURNI ∧ next.seq ≠ landedSeqOf(prev) ⇒ 'seq'
   (jugé MÊME sur prev absent/pourri — le filet sous les deux axes aveugles)
4. sinon                                              ⇒ null (PASSE)
```

**INV-6.1 (le PLAFOND)** — [R47] F1 + [R48] F3 : un snapshot dont la ligne DÉPASSE la meta
courante n'a AUCUN producteur légitime (l'open écrit la meta AVANT de servir ; compact et
réparation écrivent `line === meta.line`) : c'est l'octet tardif d'un writer d'AVANT le
repli. Le plafond tire AVANT toute lecture de `prev` — donc AUSSI au premier record
(`prev === null`, R48-F3 : après une session de guérison sans compact, le poison
`{line: MAX}` échappait au plafond et la ligne 1 était servie DEUX fois) et AUSSI sur un
`prev` pourri (R48-F1). Une meta ABSENTE (lue 0) sous un snapshot ligné n'a pas non plus
de producteur (HELD R48 mesuré : aucun chemin de production bloqué).
Contre-exemple fondateur (R47-F1) : un franchissement LÉGAL de frontière + l'octet de
compaction déjà émis (`{rev égal, line 2^53−1}`) = record empoisonné À VIE, la loi n'avait
aucun plafond, promotion S3ter morte à chaque hand-off. Leçon 61 : une loi qui CÈDE a
besoin d'un PLAFOND — chaque échappement (saturation, wrap) est une porte que l'octet
d'un mort peut franchir ; la borne « aucun producteur légitime au-dessus de la meta »
ferme la famille ENTIÈRE.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-6.2 (rev : pas de saturation)** : aucun producteur ne replie les revs, et aucune
brique n'existe (à rev saturé la compaction continue à rev ÉGAL — seule `persist` refuse,
honnêtement, [R41] F5).

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-6.3 (la signature de wrap/rot fait CÉDER l'axe ligne)** — [R46] F1+F3 : en régime
normal la meta DOMINE toujours le record (l'open bumpe au-dessus de tout ce qu'il
domine). Les deux seules façons d'atteindre `meta < record` : le repli d'époque (l'open a
écrit `{line: 1}` par-dessus une saturation) et la meta POURRIE lue 0 sous un record
ligné (session de convalescence R45). Dans les deux cas, REFUSER perdait chaque geste de
la session EN SILENCE (`readOnly = false`, flush résolu — mesuré). La fenêtre cédée vit
UNE session (le premier compact ré-aligne record et meta ; le re-stamp INV-8.4 la ferme
même sans compact) ; l'octet tardif d'un mort y reste borné par l'axe REV et par le
PLAFOND (résiduel §11.1).

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-6.4 (la clause `prevLine ≠ MAX` est MORTE)** : elle admettait TOUTE décroissance
sur un record saturé (un mort ligne 5 par-dessus MAX quand meta == MAX) ; le couple
{signature de wrap, plafond} couvre tout ce qu'elle couvrait, sans le trou ([R47] F1).
**INV-6.5 (égal passe, les axes rev et ligne)** : la re-tentative same-rev à image
fraîche du drain legacy (p23) est un mouvement LÉGAL que l'axe `writes` compte par
ailleurs — et que l'axe `seq` ne refuse jamais pour le PROPRE writer (son attente suit
chaque atterrissage, INV-8.7bis).

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-6.6 (l'axe SEQ — le CAS d'atterrissage)** — SPEC-ATK F1, le trou de loi de la
passe : l'axe REV est aveugle sur la voie legacy (rev gelé — l'adopté ne possède QUE
`durableMax` comme rev de compaction) et l'axe LIGNE est aveugle sous un successeur
ADOPTÉ (même ligne : son contrat, INV-8.14) — leur INTERSECTION laissait l'octet parqué
d'un mort atterrir `{rev égal, line égale}` PAR-DESSUS le compact du successeur : état
final ≡ l'image du mort, 2 gestes durables effacés, boot suivant `dropped=0` (« boot
propre ») — R43-F1 par la TROISIÈME porte (leçon 66, mesuré sonde p1). Le remède : un
producteur VIVANT fournit son ATTENTE (`next.seq` = le seq qu'il croit atterri, son
compteur local §8) ; la loi la compare au seq réellement atterri (`landedSeqOf`,
porte-par-rev). L'attente est OPTIONNELLE (absente = pas de CAS) : les vieux builds n'en
émettent pas (l'axe line les refuse sur tout disque ligné ; le monde pré-ligne entre
vieux builds reste pré-ligne — consigné §11), les semis de fixtures restent légaux. Le
CAS est jugé même sur `prev` absent/pourri : le jour-1 passe (attente 0 contre disque
vierge), un mort `{seq: n}` sur disque re-vierge refuse (fail-safe). Aux DEUX instants
(§9) : l'octet émis AVANT le compact du successeur passe l'entrée et meurt à
l'atterrissage ; émis APRÈS, il meurt dès l'entrée.
**Le CAS est BOUCLANT** (RV1-F1, le 21e défaut-dans-le-fix — dans l'axe lui-même) : un
compteur d'attente qui ne re-lit JAMAIS échoue pour toujours. L'octet d'un mort atterri
dans la fenêtre [open du successeur ; son premier snapshot] porte une attente FRAÎCHE
(la 5e porte de R43-F1 : rev gelé ∧ record encore à la ligne du MORT ∧ plafond aveugle ∧
CAS vierge — et sous l'adoption ou §11.5, l'axe ligne n'existe pas du tout) : son
atterrissage n'est PAS le dommage (un état acké légitime — le successeur n'avait rien
écrit), mais l'attente du successeur devenait STALE À VIE — 4/4 compacts refusés par son
PROPRE CAS, `fenced = false`, zéro signal, journal jamais tronqué, boot suivant ≡ l'image
du mort (contre-factuel mesuré : SANS l'axe, il convergeait). Le remède : à CHAQUE échec
d'écriture, `compact` RECALE l'attente sur la vérité du disque (`landedSeqOf(readSnapshot)`,
une lecture sous le lock) ; le MORT, lui, ne re-tente jamais (fencé au guard d'entrée,
mesuré). Sur le chemin open → boot, c'est le resync du BOOT (INV-8.7bis) qui recale une
attente d'open stale — un recalage au re-stamp serait indiscriminable (le boot repasse
toujours derrière) et n'existe pas.
**Et la RE-TENTATIVE est INTERNE** (RV2-F1, le 22e défaut-dans-le-fix : RV1 comptait sur
« la re-tentative du drain » — or la re-tentative appartient à l'APPELANT, et trois
appelants sur quatre n'en avaient pas : `promote()` DISPOSAIT au premier refus —
promotion perdue, durable=0, lock abandonné, 40 gestes d'une session effacés au
rechargement, realm terminé sous cap serré ; la réparation de boot FENÇAIT sans même
recaler — « lecteur pour la vie du document » ; seul le drain legacy convergeait) : au
refus, si l'attente a BOUGÉ au recalage (= un octet étranger a atterri — un échec-quota
ne bouge rien) et que le writer est VIVANT, `compact` RÉ-ÉMET une fois — le refus est
ABSORBÉ, l'appelant ne voit rien. La réparation de boot porte la même boucle. Un writer
FENCÉ ne ré-émet jamais et rejette son erreur D'ORIGINE (la voix de la loi, jamais un
FencedError travesti). Un DEUXIÈME octet étranger entre recalage et ré-émission (hostile
continu) fait échouer honnêtement après exactement deux émissions — jamais une boucle
infinie (consigné §11.1(d)) ; le drain reste la seconde ceinture.
Témoins : `compact TARDIF d'un writer volé…` (axe rev — M-R46-REV-AXIS ;
M-R43-SNAP-MONOTONE/-PREDICATE sont SUPERSEDED, voir Annexe B) · `rev ÉGAL : l'écriture
tardive du writer fencé (ligne N) est REFUSÉE…` (M-R44-SNAP-LINE) · `le chemin PRODUCTEUR
du poison…` (M-R47-CEILING) · `le plafond tire au PREMIER record…` (M-R48-CEILING-NULL) ·
`le veto des époques NORMALES vit toujours…` (M-R46-WRAP-SIG) · `ÉGAL passe : la
re-tentative same-rev…` · `IDB : la même loi, la même VOIX…` (M-R43-SNAP-IDB) ·
`successeur ADOPTÉ sur la voie legacy : l'octet parqué du mort est REFUSÉ (axe seq)…`
(M-SPEC-CAS-SEQ) · `CONTRÔLE : le compteur d'attente SUIT chaque atterrissage…`
(M-SPEC-SEQ-COUNTER) · `IDB : le CAS parle la MÊME voix dans la transaction`.

## §7 — Le compteur d'atterrissage : `landedSeqOf` · `nextSeqFrom` · `nextSnapshotSeq`

**INV-7.1 (amendé SPEC-ATK F1)** : le `seq` STOCKÉ est produit par LE STORE (SSOT partagé
par les deux stores), atomiquement avec l'état — dans la MÊME tx IDB, dans la même
affectation du miroir. Une valeur fournie par un writer n'est JAMAIS stockée telle
quelle : elle est une **ATTENTE** (le CAS, INV-6.6) que la loi juge, puis le store
assigne le sien.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-7.2** : il bouge à CHAQUE snapshot posé — y compris le re-stamp de l'open (HELD R48
mesuré : une adoption capturée avant le re-stamp FOURCHE, fail-safe) et la voie legacy à
rev constant. C'est le design (b) du seal p25, livré [R44] F2 : la fenêtre
[snapshot atterri ; writeMeta d'atterrissage] n'est plus adoptable — l'éviction/dispose Y
EST l'événement qui accorde le lease au lecteur de `writes`.
**INV-7.3** : repli de saturation du producteur ([R43] F3) : `prevSeq` saturé ⇒ 1.
**INV-7.4 (une porte, une formule)** : `landedSeqOf(snap)` est LA lecture du seq atterri
(record trusté par rev PUIS seq trusté — INV-2.2 appliqué au seq : un rot a un seq lu 0,
et `nextSnapshotSeq` assigné après un rot repart de 1, pas du seq du rot) ;
`nextSeqFrom(prevSeq)` est LA formule d'avancement, partagée par l'assignation du store
ET le compteur local des producteurs (§8) — deux implémentations divergeraient au premier
disque rot et chaque CAS suivant serait refusé à tort (classe deux-portes [R39]).
Témoins : `le régime permanent : générations successives à rev CONSTANT…` (M-R44-SEQ-MEM)
· `IDB : le seq est assigné DANS la tx (1, 2, …)…` (M-R44-SEQ-IDB) · `éviction JUSTE
APRÈS l'atterrissage…` (M-R44-ADOPT-SEQ) · `p19 MED ⇄ [R44] F2 ⇄ [SPEC-ATK F2]…`
(hub-core.test.mjs : le seq repart de l'espace du disque UTILE après un rot écrasé).

## §8 — Les producteurs et leurs droits

Trois producteurs écrivent les records d'époque ; chacun n'a le droit d'émettre QUE ce que
les lois §5–§6 acceptent (le producteur n'émet que du juge-légal, INV-2.1).

### §8.1 — `openDbWriter` (le boot aveugle)

```
yield microtâche + stolen-check          → volé ⇒ release + null   [§2ter INV-2ter.3 : ATOMIQUE ≠ AUTORISÉ]
{line, writes, fence, snapshot} = store.acquireEpoch(true)         [§2ter : UN geste, UNE transaction]
      ↳ dans le store : line0 = porte(meta.line) ; writes = porte(meta.writes) (REPORTÉ)
        snapLine0 = porte(record trusté par REV) ; base = max(line0, snapLine0)  [R45 DOMINATION]
        line = isDurableRev(base+1) ? base+1 : 1   [R43 F3]   ; fence = nextFenceFrom(meta.fence)
replied   = line < snapLine0                                    [R47 : un repli SOUS le record]
snapSeq   = landedSeqOf(rawSnap0)                               [SPEC-ATK F1 : l'attente, calée sur CETTE lecture]
si replied ∧ snapTrusted0 ≠ null :
  stolen-check COLLÉ → try { writeSnapshot({rev0, state0, line, seq: snapSeq}) ; snapSeq++ }
                       catch { volé ⇒ null ; sinon AVALÉ }      [R47 RE-STAMP · SPEC-ATK F5 BEST-EFFORT]
stolen-check final → makeWriter(store, lease, line, writes, snapSeq, fence)
```
⚠ **Ce pseudo-code a changé de forme au seam** : il n'y a plus de `readMeta` puis
`writeMeta` séparés, ni de `readSnapshot` distinct, ni de boucle de re-tentative (le
PERDANT DU CAS de RV7 n'existe plus). Tout ce qui suit et qui parle d'une « fenêtre entre
la lecture et l'écriture » décrit l'HISTOIRE — la fenêtre est fermée par construction (§2ter).

**INV-8.1 (domination)** — [R45] F1 : l'époque servie DOMINE toute ligne que le disque
PORTE — `max` des deux lignes, une QUANTITÉ, un producteur. Mesuré sinon : meta pourrie
(lue 0) sous snapshot ligné N ⇒ chaque compact refusé pendant N rechargements (journal
vide voie legacy, drain qui avale : geste PERDU, zéro signal). La porte discrimine
toujours un mort : sa ligne est STRICTEMENT sous celle du successeur.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-8.2 (la clôture COLLÉE — et VIVANTE)** — [R41] F2 : le stolen-check précède
IMMÉDIATEMENT chaque écriture (zéro await entre les deux). ⚠ **« collé » ne suffit pas : il
faut aussi que le check puisse être VRAI** — collé au point d'être armé dans la même passe
synchrone que son tracker, il est DEAD CODE, et le perdant acquiert quand même (INV-2ter.3,
mesuré : le vainqueur périmé, 0/4 compacts). Le check d'acquisition est précédé d'un tour de
microtâche pour cette raison, et cette raison seule. Volé ⇒ `release()` + `null` (le contrat du perdant
est LECTEUR, pas exception) ; un refus du store pendant un vol est la bretelle qui
travaille, pas une panne ([R42] F4). Échec de store SANS vol ⇒ release + throw honnête
(pas de handle ⇒ un lock non relâché serait un zombie holder).
**INV-8.3 (bump-et-persiste avant tout service)** : jamais deux lignes concurrentes,
jamais une réutilisation — `writes` se REPORTE (seul compact le bumpe).

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-8.4 (le repli RÉ-ALIGNE le record dans le MÊME geste — le re-stamp, BEST-EFFORT)**
— [R47] F1, amendé SPEC-ATK F5 : sans le re-stamp, le record saturé maintient
`epochSaturated` vrai et chaque session re-sert la ligne 1 (mesuré : `[1,1,1,1,1,1]` tant
qu'aucun compact n'atterrit — leçon 63 : « payé » se prononce sur le chemin le plus
PAUVRE). Le re-stamp conserve `{rev, state}`, ne réécrit que la ligne, fournit son
attente (`seq`), et PASSE les lois par construction (rev égal ; plafond :
`line == meta.line` ; wrap-signature : `metaLine(1) < prevLine(MAX)` ⇒ l'axe ligne cède ;
CAS : l'attente vient de la lecture du même open). QUAND l'écriture réussit, l'état
déclencheur est CONSOMMÉ (leçon 62). QUAND elle échoue : c'est un geste de MAINTENANCE
(l'état et le rev sont déjà sur le disque), PAS un geste fondateur comme le bump de meta
(lui reste FATAL : servir sans ligne persistée serait une réutilisation non bornée) —
l'échec est AVALÉ. Mesuré avant (sonde p3) : sous un quota qui ne refuse que les GROS
writes, l'open JETAIT — 4 sessions = 4 throws, AUCUN writer, persisted=0 — pendant que le
même store cassé SANS repli servait un writer ligne 4 qui journalisait (persisted=3).
[RV1 obs-2] « il PASSE les lois par construction » a une exception : un octet étranger
atterri dans la fenêtre [lecture de l'open ; re-stamp] le fait refuser par le CAS
(attente stale) — avalé comme tout échec, SANS recalage ici (indiscriminable : le chemin
réel est open → boot et le resync du BOOT recale toujours — M-RV1-BOOT-RESYNC — le
premier compact passe alors sans refus).
Résiduel de l'échec avalé (consigné §11.5) : sessions ligne-1 répétées pendant la panne —
BORNÉ (l'adoption fourche par `snapLine > line` et `durableMax` ; les revs restent
contigus ; le premier write réussi ré-aligne par la signature de wrap). Volé PENDANT le
re-stamp : lecteur (`null`) — le contrat du perdant, jamais un throw.
**INV-8.5 (rot exclu du re-stamp — et INERTE, corrigé SPEC-ATK F3)** : un record à rev
pourri n'est PAS ré-estampillé, ne déclenche pas `replied`, et — la v1 mentait ici — la
réparation de boot ne le réécrira PAS sur la voie legacy (journal VIDE ⇒ `dropped = 0` ⇒
la réparation ne tire jamais, INV-8.11 ; mesuré sonde p2). La vraie garantie est
l'INERTIE : aucun juge ne l'écoute (INV-2.2 — ni loi, ni saturation, ni domination, ni
adoption, ni capture), il n'est un mouvement pour personne, et le PREMIER snapshot venu
l'écrase (`prev` rot ⇒ `p = null` ⇒ seul le plafond juge ; le seq assigné repart de 1,
INV-7.4).
Témoins : `meta POURRIE sur un disque dont le record porte line N : l'open DOMINE…`
(M-R45-DOMINATION) · `le repli RÉ-ALIGNE le record dans le même geste : [1,2,3,…] SANS
aucun compact` (M-R47-RESTAMP) · `un record à rev POURRI n'est PAS ré-estampillé…` ·
`repli de saturation avec record EN RETARD (meta MAX, record MAX−1)…` (M-R46-REPLI) ·
`openDbWriter() : volé pendant readMeta ⇒ null…` (M-R41-OPEN-GLUE) · `p28 LOW: stolen
DURING an ACCEPTED writeMeta ⇒ null…` · `bout-en-bout voie legacy (bootLayout réel)…` ·
`quota « gros writes seulement » : l'open SERT le repli…` (M-SPEC-RESTAMP-EFFORT) ·
`volé PENDANT le re-stamp : lecteur (null)…` · `p19 MED ⇄ … ⇄ [SPEC-ATK F2]…` (l'inertie
du rot mesurée de bout en bout).

### §8.2 — `compact(state, rev)` (makeWriter)

```
guard → juge du rev (isDurableRev ∧ rev ≤ durableRev)
bump PAR CIBLE :  pas d'annonce en cours            → writeMeta(writes+1) ; pending
                  cible DIFFÉRENTE (targetPrint)     → writeMeta(writes+1) (un mouvement de PLUS)
                  MÊME cible                         → landingNeedsBump    (p25)
guard COLLÉ → BOUCLE (deux tentatives max) :
  writeSnapshot({rev, state, line, seq: snapSeq})
  échec ⇒ mémorise la cible ; RECALE : snapSeq = landedSeqOf(readSnapshot)   [RV1/p41]
          si l'attente a BOUGÉ ∧ 1re tentative ∧ writer vivant ⇒ RÉ-ÉMET (une fois) [RV2]
          sinon ⇒ throw (l'erreur d'ORIGINE — un fencé ne ré-émet jamais et garde sa voix)
succès      → snapSeq = nextSeqFrom(snapSeq)         [SPEC-ATK F1 : le compteur SUIT l'atterrissage]
guard → si landingNeedsBump : writeMeta(writes+1)    (l'atterrissage RE-PAIE l'annonce consommée)
truncateLog(rev) ; logSize = issuedRev − rev
```

**INV-8.7bis (le compteur d'attente — exact PAR RECALAGE, amendé RV1)** — SPEC-ATK F1 :
`compact` est **UN-À-LA-FOIS par writer** (le drain idle est séquentiel ; le pipelining,
c'est `persist`). Ce contrat exclut la concurrence avec soi-même — PAS un atterrissage
ÉTRANGER (l'octet tardif d'un mort — l'hypothèse que la v2 taisait, RV1-F1). Le compteur
est donc exact par CONSTRUCTION ET PAR RECALAGE : seedé de la lecture de l'open/adoption,
RESYNCHRONISÉ par le boot sur SA lecture (M-RV1-BOOT-RESYNC), avancé par `nextSeqFrom` à
chaque écriture RÉUSSIE, et RECALÉ sur la vérité du disque à chaque ÉCHEC (le CAS
bouclant, INV-6.6 — M-RV1-CAS-RESYNC), avec RÉ-ÉMISSION INTERNE une fois (RV2 —
M-RV2-REEMIT). Un échec-quota recale sans effet (rien n'a atterri : la re-tentative
p23/p25 re-porte la même attente) ; un refus-CAS sur UN atterrissage étranger est
ABSORBÉ par la ré-émission (l'appelant ne voit RIEN — la v2.1 disait « jamais plus d'une
fois » en présumant une re-tentative externe que trois appelants sur quatre n'avaient
pas, RV2-F3) ; un hostile qui atterrit avant CHAQUE émission fait échouer honnêtement
après deux émissions exactement (fail-safe, jamais une érasure ni une boucle —
consigné §11.1(d)).

**INV-8.6 (bump-FIRST, par CIBLE)** — p19/p23/[R41] F3 : l'annonce précède l'octet (un
crash entre les deux SUR-compte : une fourche réparable, fail-safe ; bump-last laisserait
un disque bougé sous un compteur immobile : l'érasure). L'idempotence est PAR CIBLE
(rev + image) : re-tenter la MÊME image ne re-bumpe pas (anti-île [R40] F2), une image
DIFFÉRENTE sous annonce en cours est UN MOUVEMENT DE PLUS et re-bumpe.
**INV-8.7 (le print de cible est INJECTIF et TOTAL)** — [R42] F1 + [R43] F4 :
`JSON.stringify` est lossy (NaN/±Infinity → `null`, clé `undefined` disparaît, `-0` → `0`)
— chaîne préfixées et valeurs encodées balisées par un préfixe U+0000 pour qu'aucune
collision avec un print authentique ne soit possible. Une image NON-sérialisable (BigInt —
que le rejeu admet et que le disque porte) ne remplace JAMAIS l'erreur du store : la
sentinelle par-rev STABLE `U+0000 unprintable U+0000 rev` ([R44] F3 — une sentinelle
par-occurrence détruisait l'anti-île ; depuis p25 + le seq, la distinction entre deux
non-imprimables ne protège plus rien). Le nominal ne stringifie JAMAIS (le print n'est
calculé que sur le chemin d'échec, sous annonce en cours).

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-8.8 (l'ordre épinglé)** : snapshot(revS) PUIS truncate ≤ revS — un crash entre les
deux laisse des restes ≤ revS que boot() SAUTE (idempotents).
**INV-8.9 (le guard COLLÉ, trois fois)** — [R40] F1 + [R41] F2 : à l'entrée, avant le
writeSnapshot (l'await du bump vit entre les deux), avant le writeMeta d'atterrissage et
le truncate. Un FencedError n'est PAS un échec de snapshot : il ne mémorise jamais une
cible.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-8.10** : le snapshot émis porte `line === writer.line` — jamais une autre.
Témoins : `[R40] a FENCED/DISPOSED writer writes NOTHING…` · `p19/p20: bump-FIRST
witnessed…` · `p23 HIGH: a pending bump never covers a DIFFERENT image…` · `p25 HIGH: the
SAME image retried after a transient failure lands WITH a bump…` · `p28 MED: a DIFFERENT
image under a pending bump goes ANNOUNCE-first…` · `A.x = NaN puis B.x = Infinity…`
(M-R42-TARGET-PRINT) · `un état BigInt venu du disque SE COMPACTE…` (M-R43-PRINT-TOTAL,
M-R46-PRINT-PARTIAL) · `store en panne : la VOIX du quota survit…` (M-R44-SENT-REV) ·
`compact() : volé pendant le writeMeta du bump ⇒ FencedError ET le snapshot du légitime
SURVIT` (M-R41-COMPACT-GLUE) · `guard C: a steal DURING the snapshot write never reaches
the destructive truncate` · `[R44] F1 …` (M-R44-LINE-IN-COMPACT).

### §8.3 — La réparation de boot

**INV-8.11 (déclencheur)** : `dropped.length > 0 ∧ ¬isProvenNewerSchema(state)` — un
disque prouvé-plus-neuf n'est JAMAIS réparé-par-dessus (p12 : un build v1 écrasait le
snapshot v2 et tronquait le journal du build neuf) ; il boote lecteur.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-8.12 (le geste)** : `writeSnapshot({rev: maxSeen, state: préfixe-valide, line,
seq: snapSeq})` PUIS `truncateLog(maxSeen)` — brûler les revs déchirés pour qu'ils ne
collisionnent jamais avec de futurs appends (un gap-skip naïf laisse des orphelins
numériquement contigus au boot suivant). Le record émis porte l'ÉPOQUE (p31 : sans le
terme `line`, la loi (rev, LINE) veto-ait chaque réparation d'un disque ligné — writer
fencé à chaque boot, origine briquée à vie) et l'ATTENTE — RESYNCHRONISÉE sur la lecture
de CE boot (`snapSeq = landedSeqOf(rawSnapshot)` avant le fold, pas celle de l'open :
entre les deux, l'octet tardif d'un mort a pu atterrir et bumper le seq ; une attente
stale ferait refuser par son propre CAS une réparation dont le fold, lui, est frais). Le
compteur avance après le succès (`nextSeqFrom`).

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-8.13 (fencée + best-effort)** : guard COLLÉ avant chaque écriture ([R41] F2 — un
vol pendant readLog laissait un writer fencé AVANCER la marque durable puis sauter la
troncature) ; un échec d'écriture ⇒ `fenced = true`, JAMAIS un boot() rejeté (l'état est
servi, le premier persist voit la clôture, le hub supersède) ; le FencedError du guard
reste LOUD (re-thrown).
Témoins : `p12 HIGH-1/HIGH-2…` · `boot() : volé pendant readLog ⇒ la RÉPARATION n'écrit
rien…` (M-R41-BOOT-GLUE) · `guard mirror: a steal DURING the boot-repair snapshot…` ·
`p31 MED: repairing a torn tail over a LINED snapshot converges…` · `le JUMEAU : la
réparation torn-tail d'un boot volé porte la même forme…` · `hand-planted gap tail…`.

### §8.4 — `adoptDbWriter` (le NON-producteur)

**INV-8.14 (l'adoption ne domine pas)** : son contrat est MÊME ligne, pas de bump — donc
elle FOURCHE quand le record domine la ligne qu'elle servirait (`snapLine > line`,
[R46] F2 : mesuré sinon, servie ligne 0 sous record 7, 4/4 compacts refusés, seq immobile,
AUCUNE convergence). Fourcher est cohérent avec p27 (« burning revs is only legal on a
fresh line ») : le respawn passe par `openDbWriter`, qui DOMINE et guérit.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-8.15** : relecture des 5 axes SOUS le lease (INV-3.1) ; curseurs semés au point
durable (`issuedRev = durableRev = durableMax`, `logSize = durableMax − snapRev`, et le
compteur d'attente `snapSeq` semé de la relecture — INV-8.7bis) ; `release()` DANS la
fonction sur toute sortie non-writer (fourche, store mort).
**INV-8.15bis (le prédicat est RE-VÉRIFIÉ sur la lecture de l'ACQUISITION — §2ter
INV-2ter.4)** : l'adoption prend son jeton par `store.acquireEpoch(false)` (elle GARDE sa
ligne, INV-8.14 : `bumpLine = false`), puis recompare `line`, `writes`, `snapshot.rev` et
`landedSeqOf(snapshot)` à ce que le store a lu DANS sa transaction. Divergence ⇒ FOURCHE.
`durableMax` (le journal) reste hors transaction — il est couvert par le rev ET le seq du
record, tous deux relus ici. Témoin : M-SEAM-ADOPT-RECHECK.
**INV-8.16 (la trust boundary de la relecture)** — SPEC-ATK F2 : le record relu est
trusté par REV avant TOUTE lecture d'axe (`snapRev`, `snapSeq`, `snapLine` — INV-2.2) ;
et la CAPTURE d'en face (`fingerprintOf`, hub-core) porte la MÊME porte — sans la
symétrie, un rot ferait diverger capture et relecture (fourche à tort permanente, le
frère du défaut).
Témoins : `meta POURRIE (lue 0) sous record ligné 7 : l'adoption FOURCHE, le respawn
(open) domine et guérit` (M-R46-ADOPT-SNAPLINE) · `store VIERGE adopté…` · `store mort à
la relecture : throw + lease relâché` · `record {rev: 3.5, line: MAX} : l'adoption
ADOPTE…` + `CONTRÔLE : un record SAIN qui domine la ligne fourche toujours`
(M-SPEC-ADOPT-ROT-GATE) · `p19 MED ⇄ [R44] F2 ⇄ [SPEC-ATK F2]…` (hub-core.test.mjs).

### §8.5 — Le corps du writer : normatif résiduel (SPEC-ATK F10 — ce que la v1 taisait)

- **`dispose()` / `fenced()`** : `dispose` est idempotent et relâche le lease ; le guard
  et `fenced()` répondent sur la DISJONCTION `fenced || disposed` — un writer disposé est
  indistinguable d'un fencé pour tout appelant.
- **`persist` (fail-stop, deux étages)** : un échec d'`appendLog` FENCE (`fenced = true`)
  puis re-jette (un journal déchiré = writer mort) ; et APRÈS un append réussi, un writer
  devenu fencé PENDANT l'écriture jette `FencedError` AVANT de résoudre — le caller ne
  purge jamais son ring sur un octet dont le sort est ambigu. La marque durable avance
  CONTIGUËMENT (resolved-set : une résolution au-delà d'un trou parque).
- **`logSize`, les cinq sites** : seedé du TAIL RÉEL au boot (p35) ; `= 0` après la
  réparation ; `+= 1` à chaque persist ; `= issuedRev − rev` après compact ;
  `= durableMax − snapRev` à l'adoption.
- **Le troisième stolen-check de l'open** : après le try (writeMeta + re-stamp), avant
  `makeWriter` — un vol pendant la QUEUE du try ne sert jamais.
- **Le `writeMeta` du miroir n'est pas gaté** (boot-control : un gate sur la meta
  interbloquerait chaque témoin gate-puis-respawn en ne modélisant rien de réel) — c'est
  l'instrument qui permet aux témoins INV-9.x de faire atterrir un repli de meta PENDANT
  qu'un octet snapshot est en vol.

## §9 — Les deux instants de jugement et leur UNION

**INV-9.1 (la plateforme, MESURÉE)** : la portée IDB SÉRIALISE — une tx `readwrite`
retardée lit l'état COURANT quand elle s'exécute : le jugement IDB est un jugement
d'ATTERRISSAGE. Ce fait a été RAISONNÉ à l'envers en R47 (« portée capturée à la
création ») et mesuré en R48 (leçon 64 : un modèle de plateforme se MESURE avant de
fonder un fix dessus).
**INV-9.2 (le miroir juge sous les DEUX paires)** — [R48] F2 : `writeSnapshot` du store
mémoire capture `{prev, meta}` à L'ENTRÉE, franchit le `gate()` (la latence de
durabilité), puis juge sous LES DEUX paires — l'entrée ET l'atterrissage — et refuse sous
L'UNE OU L'AUTRE. La capture SEULE gelait `prev === null` sur disque vierge : jour 1,
chemin nominal, la 1re compaction parquée d'un mort effaçait 3 gestes durables du
successeur — R43-F1 ROUVERTE par le fix R47 (le 20e défaut-dans-le-fix, le plus grave de
la campagne). L'union des deux paires est FAIL-SAFE : elle ne peut que refuser PLUS que
chaque monde seul.
**INV-9.3 (la matrice mesurée)** : octet-du-mort émis avant le repli de meta ⇒ l'ENTRÉE
refuse (jugé contre la meta de SON émission) · compact-tardif R43 (parqué, atterrit après
les gestes du successeur) ⇒ l'ATTERRISSAGE refuse · nominal et re-stamp ⇒ les deux
passent.
**INV-9.4 (la voix : l'axe ET la paire, jamais un fantôme)** — [R48] F4, RENDU VRAI par
SPEC-ATK F6 (la v1 le déclarait fermé alors que le PLAFOND — qui retourne AVANT toute
lecture de `prev` — parlait « regresses on rev undefined (line 0) » : une régression
annoncée contre un record INEXISTANT, dans les DEUX stores — mesuré sonde p7) : le
message vient du COMPOSEUR PARTAGÉ `snapshotVetoMessage(axis, prev, next, meta, pair)` —
le plafond parle SA voix (« exceeds the meta line M — no legitimate producer above the
meta »), l'axe seq la sienne (« expected seq S mismatches the landed seq D »), les axes
rev/line gardent « regresses on … » ; la paire (`entrée` / `atterrissage`) est TOUJOURS
nommée, et seuls des records réellement JUGÉS sont cités.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.
**INV-9.5 (le témoin sur l'instrument qui retarde DANS le store)** — leçon 65, APPLIQUÉE
à l'adossement par SPEC-ATK F4 : tout témoin de cette loi passe par `gate()` (le retard
INTERNE) ; `parkSnap` (parquer l'appel AVANT le store) est structurellement aveugle au
gel d'entrée (`prevAtEntry ≡ prevAtLanding` par construction) — une suite verte sur
parkSnap seul certifie une loi INERTE. La v1 adossait l'invariant phare au témoin
« JOUR 1 » alors qu'il parquait au niveau WRAPPER : mesuré (sonde p6), il résolvait par
la paire d'ENTRÉE et TOUTES ses assertions restaient vertes sous le mutant
`atLanding := null` — seul le pipeliné tuait. Le témoin est RÉÉCRIT sur gate interne
(l'octet du mort ÉMIS sur disque vierge — entrée qui PASSE — et refusé à l'ATTERRISSAGE) :
il discrimine désormais le mutant lui-même.
Témoins : `JOUR 1, disque vierge : la 1re compaction parquée d'un mort n'efface plus les
gestes du successeur` (M-R48-DUAL-PAIR — le park est un gate INTERNE depuis SPEC-ATK F4 ;
l'entrée du jour 1 est vierge et PASSE, l'atterrissage refuse) · `le sens ENTRÉE vit
toujours : l'octet du mort jugé contre la meta de son émission` (M-R47-ENTRY-CAPTURE) ·
`cohérence pipelinée [R48] F4 : deux écritures en vol jugées chacune contre les DEUX
paires` · `disque vierge, line > meta : le message nomme le plafond et la paire — dans
les DEUX stores` (M-SPEC-VOICE-GHOST).

## §10 — L'incarnation IDB : transactions bi-store, la voix de la loi

**INV-10.1 (`writeMeta`)** : UNE tx `[META, SNAP]` readwrite **STRICT** — read-then-judge-
then-put dans LA transaction (la seule forme atomique ; un get/put en deux tx laisserait
la fenêtre même que la loi ferme). La loi consulte le record snapshot DANS la même tx
([R46] F1 : `epochSaturated` lit les deux).
**INV-10.1bis (`acquireEpoch` — §2ter)** : UNE tx `[META, SNAP]` readwrite **STRICT** —
lire les DEUX records, produire époque + jeton par `computeEpoch` (SSOT partagé avec le
miroir), écrire la meta. Elle NE PASSE PAS par `metaRegresses` : le store PRODUIT la valeur,
il n'y a pas d'octet tardif à juger. STRICT comme tout bump d'époque (s3bis-p3). La requête
`SNAP` est émise AVANT la requête `META` et son résultat est lu dans le `onsuccess` de cette
dernière — la forme exacte de `writeMeta` (les requêtes d'une transaction sont traitées dans
l'ordre d'émission) : **une seule formulation pour les deux méthodes**, jamais deux.
Témoins : M-SEAM-IDB-STRICT (une tx, deux stores, `strict`) · M-SEAM-PARITY (les deux stores
rendent la MÊME époque, le MÊME jeton et le MÊME record, sur quatre régimes de disque).
**INV-10.2 (`writeSnapshot`)** : UNE tx `[SNAP, META]` readwrite **RELAXED** — même forme,
la signature de wrap/rot se lit sur la META dans la même tx ; le `seq` est assigné DANS la
tx (INV-7.1).
**INV-10.3 (la voix de la loi)** : le refus s'exprime par `tx.abort()` + un veto qui parle
la voix de la loi — composée par `snapshotVetoMessage` avec la paire `atterrissage`
(INV-9.1 : la portée sérialise, IDB est un jugement d'atterrissage par nature), préfixe
`idb`. Un `abort()` nu rejette « transaction aborted » (tx.error est null sur un abort
volontaire), indiscernable d'un quota ([R43] p1-HELD). RIEN n'atterrit sur un refus. La
base reste utilisable après l'abort.
**INV-10.4** : journal `add()` (INV-1.2) ; `truncateLog` purge aussi les enveloppes
déchirées (INV-1.4) ; `versionchange` ⇒ `close()` (céder à un schéma plus neuf, s3bis-p5).
**INV-10.5 (une seule voix — par CONSTRUCTION, amendé SPEC-ATK F7/F8)** : le miroir
mémoire et IDB répondent op-for-op — mêmes prédicats ET même composeur de message
importés (`metaRegresses`, `snapshotVeto`, `snapshotVetoMessage`, `nextSnapshotSeq` :
SSOT, leçon 35), mêmes refus, mêmes messages au préfixe `idb` près (la v1 le PROMETTAIT
pendant que le miroir seul disait `meta N, entrée|atterrissage` — mesuré sonde p4 ; le
composeur partagé rend la promesse structurelle). La parité du JOURNAL est une parité de
CLÉ (SPEC-ATK F8) : IDB `add()` refuse par ConstraintError toute clé ÉGALE — enveloppe
déchirée comprise (`{rev:'3'}` deux fois : 1er accepté, 2e refusé) — et le miroir juge
désormais le doublon sur la clé BRUTE. Divergences résiduelles CONSIGNÉES : une clé
INVALIDE pour IDB (NaN, null, objet) y meurt au PREMIER `add` (DataError) quand le miroir
l'accepte — hostile pur, `persist()` doue chaque rev avant d'écrire. La suite T-C diffe
les BootResults des deux.
Témoins : `IDB : la même loi, la même VOIX, dans UNE transaction — et la base reste
utilisable après l'abort` · `IDB : le seq est assigné DANS la tx…` · `IDB : les deux tx
lisent le record jumeau — repli admis (meta basse + record MAX) et signature de wrap,
mêmes voix` · `IDB : … un vieux build sans ligne est refusé sur un disque ligné`.

**NON MESURÉ (adossement par invariant)** — cet invariant porte un quantificateur universel et ne cite aucun témoin qui lui soit propre. La campagne citait ses témoins en FIN DE SECTION : commode, mais un témoin de section ne dit pas QUELLE affirmation il prouve — c'est ainsi qu'un invariant a pu citer des témoins tout en étant faux (RV9). L'adossement est désormais exigé PAR INVARIANT, et ce trou est ouvert, compté, et à payer.

## §11 — Résiduels CONSIGNÉS (l'état honnête, à re-attaquer)

1. **Same-rev — FERMÉ pour tout producteur** (réécrit SPEC-ATK F1, RE-réécrit RV1-F1 —
   la v2 mentait encore : il existait une TROISIÈME queue, NON hostile, le drill de
   supersession ordinaire dans la fenêtre [open du successeur ; son premier snapshot],
   où l'attente du mort est FRAÎCHE et où le CAS retournait sa lame contre le
   successeur) : l'axe SEQ refuse l'octet à attente STALE de tout producteur mort, et le
   CAS BOUCLANT (INV-6.6) absorbe l'octet à attente FRAÎCHE — son atterrissage n'efface
   rien (le successeur n'avait rien écrit), et la première écriture du successeur le
   RECOUVRE (un refus, un recalage, la re-tentative atterrit). Restent consignés :
   (a) la collision post-repli-seq (astronomique) ; (b) **le monde pré-ligne** (deux
   VIEUX builds — l'exposition d'avant R44, la couche neuve ligne dès son premier
   open) ; (c) **l'image du mort SERVIE dans la fenêtre** : un boot survenant entre
   l'atterrissage de l'octet tardif et la première écriture du successeur sert l'état du
   mort — un état ACKé légitime, plus frais que le précédent, AUCUN geste du successeur
   perdu (non-dommage mesuré).
2. **Gate-vs-portée du miroir** (documenté R47-F2, maintenu R48) : le `gate()` modélise la
   LATENCE de durabilité, pas la CONTENTION de portée — en IDB un `writeMeta` émis APRÈS
   un `writeSnapshot` en vol ATTEND la portée ; le miroir le laisse atterrir (l'ordre
   d'ÉMISSION fait foi). L'union INV-9.2 le rend fail-safe (refuser plus, jamais moins).
3. **Rollback OS du `seq` relaxed non modélisé sous fake-indexeddb** (observation R45,
   borne corrigée RV1) : le seq vit dans le record RELAXED — un rollback peut le faire
   reculer ; l'adoption compare les 5 axes ENSEMBLE et `writes` (STRICT) discrimine sous
   rollback relaxed (HELD R47, mesuré). Un rollback qui recule le seq fait refuser le
   CAS du writer courant UNE fois — le recalage (INV-6.6) le re-cale sur le disque
   reculé et la re-tentative atterrit (la v2 disait « jamais une érasure » alors que le
   refus-à-vie EN ÉTAIT une — RV1-F1 l'a mesuré sur la voie snapshot-only ; le CAS
   bouclant rend la promesse vraie). La modélisation fake-indexeddb reste à faire.
4. **Note perf bi-store** (HELD R47) : la tx STRICT de `writeMeta` ouvre `[META, SNAP]` —
   le flush strict tient le verrou du store SNAP pendant sa durée. Zéro interblocage
   mesuré ; contention possible sous charge, non quantifiée.
5. **Sessions ligne-1 répétées sous panne gros-writes** (SPEC-ATK F5, l'échec avalé du
   re-stamp — INV-8.4) : tant que le quota refuse le re-stamp, chaque open re-sert la
   ligne 1. BORNÉ : le lock sérialise (jamais deux concurrentes), les revs restent
   contigus (le journal vit), l'adoption fourche (`snapLine > line` + `durableMax`), et
   le PREMIER write réussi ré-aligne. L'alternative mesurée était pire : AUCUN writer,
   `persisted = 0`.
6. **Parité de clé, queue divergente** (SPEC-ATK F8) : clé invalide-pour-IDB au premier
   `add` — voir INV-10.5. Hostile pur.
7. **Cap `sinks.length` sans témoin discriminant** (héritage, découvert par le re-run du
   banc r41) : M-R41-SINK-CAP survit — la Σ-arités (M-R42-SINK-COLS, tué) le subsume si
   toute sortie a ≥ 1 colonne ; la question « un sink 0-arité est-il constructible ? »
   est à adjuger au prochain round flux (hors périmètre §13bis).

---

### §11.RV8 — les résiduels du SEAM, consignés (RV8)
**(a) Le résiduel du CAS d'autorisation** (INV-2ter.3quater) : entre « la plateforme accorde
le lock au successeur » et « la plateforme nous dit qu'on l'a perdu », un perdant peut encore
commettre une acquisition. Aucune primitive de plateforme ne ferme cet instant. Il est
RÉTRÉCI (le veto se lit DANS la transaction, sur une vérité SYNCHRONE — donc au plus tôt).
⚠ **Ce paragraphe affirmait « et son DOMMAGE est SUPPRIMÉ (le vivant se reprend) » — par un
mécanisme que le MÊME commit avait supprimé** (RV10-A F2 / RV10-B F7 : zéro occurrence de la
reprise dans le code). Le dommage réel, MESURÉ : le writer périmé se FENCE, `hub-core`
supersede, le realm draine et respawn, et le boot suivant DOMINE — une session perdue,
BRUYAMMENT, pas une brique silencieuse. C'est le bon arbitrage ; ce n'est pas « inoffensif »,
et une ligne de résiduel doit décrire le mécanisme qui EXISTE.
**(b) Le terme `snapRev` du recheck d'adoption** : il n'a AUCUN producteur qui lui soit
propre — tout `writeSnapshot` assigne un `seq` neuf (INV-7.1), donc l'axe `seq` tire
toujours en premier. Le terme reste comme CEINTURE (un producteur futur qui poserait un
record sans bouger le seq n'aurait que lui), mais son mutant est RETIRÉ DU BANC avec ce
motif : un mutant qu'aucun état ne peut tuer, laissé au banc, devient une alerte permanente
qu'on apprend à ignorer — et c'est ainsi qu'une VRAIE alerte se perd.
**(c) Le journal n'a AUCUNE loi de clôture** : `appendLog` est un `add()` nu des deux côtés,
et un `LogRecord` ne porte pas de jeton. C'est le seul magasin dans ce cas. Le recheck
d'adoption relit donc `durableMax` explicitement (INV-8.15bis) — un `readLog` sur le seul
chemin de hand-off. Le remède STRUCTUREL (faire porter le jeton au `LogRecord`) n'est PAS
fait : il touche le format du journal et se paiera dans une tranche à lui.

## Annexe A — Les trous payés R40→R48 (contre-exemples gravés)

Chaque entrée est un état du disque ou un interleaving MESURÉ qui a vaincu la couche
d'avant — la spec ci-dessus doit refuser chacun, à jamais.

| Round | Le trou (mesuré) | L'invariant qui le ferme |
|---|---|---|
| R40-F1 | compact d'un writer fencé écrivait la meta AVANT le guard : époque reculée `{2}→{1}`, ligne réémise | INV-8.9 |
| R40-F2 | le bump pending couvrait l'INTENTION, pas le mouvement : re-tentatives sans re-bump après image changée | INV-8.6 |
| R41-F2 | vol PENDANT l'await (compact/réparation/open) : un fencé écrasait le snapshot du légitime, avançait la marque durable | INV-8.2, INV-8.9, INV-8.13 |
| R41-F3 | bump inconditionnel par tentative (revert) : l'île permanente — re-adjugé p23 en par-cible | INV-8.6 |
| R41-F4 | la réparation torn-tail d'un locataire ne bougeait AUCUN des 3 axes : adoption adoptait | INV-3.1 (snapRev) |
| R41-F5 | `2^53` passait `isInteger` : le curseur gelé une couche SOUS les portes de fil | INV-2.1 |
| R42-F4 | la clôture ne rattrape pas un octet ÉMIS : `{2,5}` atterrissait par-dessus `{2,6}` — la monotonie DOIT vivre dans le store | INV-5.1 |
| R42-F1 | JSON lossy : `NaN` puis `Infinity` = MÊME print, le 2e bump blanchi, l'érasure | INV-8.7 |
| R43-F1 | le writeSnapshot parqué d'un volé atterrissait rev 8→5 : gestes effacés, boot suivant « propre » | INV-6 (axe rev) |
| R43-F3 | `{line: 2^53−1}` juge-légal briquait À VIE (readOnly à chaque boot) : saturé = espace neuf | INV-2.1, INV-5.5 |
| R43-F4 | BigInt jetait DANS le catch : l'erreur du store remplacée, plus jamais de snapshot | INV-8.7 |
| R44-F1 | rev GELÉ voie legacy (0,0,0,0 sur 4 générations) : l'octet tardif à rev ÉGAL passait — la LIGNE discrimine | INV-6 (axe ligne) |
| R44-F2 | éviction dans [snapshot atterri ; writeMeta d'atterrissage] : 4 axes immobiles, disque bougé, adoption ADOPTE | INV-3.1 (snapSeq), INV-7.2 |
| R44-F3 | sentinelle par-occurrence : 6 re-tentatives = 6 bumps, 0 mouvement — l'anti-île détruite | INV-8.7 |
| R45-F1 | la loi jugeait DEUX référentiels (next de la META, prev du SNAPSHOT) : meta pourrie sous record ligné = N sessions perdues | INV-8.1 |
| R46-F1 | meta 5 + record MAX (rollback relaxed) : le repli refusé par sa propre loi — brique ; `epochSaturated` mono-record | INV-4.1 |
| R46-F2 | adoption servie ligne 0 sous record 7 : aucune convergence (elle ne bumpe jamais) | INV-8.14 |
| R46-F3 | refuser la session de convalescence perdait chaque geste EN SILENCE | INV-6.3 |
| R47-F1 | franchissement légal + octet de compaction émis = record `{line: MAX}` empoisonné À VIE (aucun plafond) ; et `[1,1,1,…]` sans compact (pas de re-stamp) | INV-6.1, INV-8.4 |
| R47-F2 | les deux stores jugeaient à des instants DIFFÉRENTS : verdicts opposés dans les deux sens | INV-9.2 (corrigé R48) |
| R48-F2 | la capture d'entrée SEULE (modèle IDB faux) gelait `prev===null` : jour 1, R43-F1 rouverte | INV-9.1, INV-9.2 |
| R48-F1 | `{rev: 3.5, line: MAX}` : l'intersection des gardes (isDurableRev ∧ dropped>0) gelait la saturation à VIE | INV-2.2 |
| R48-F3 | le plafond court-circuité par `prev===null` : poison post-guérison, ligne servie DEUX fois | INV-6.1 |
| R48-F4 | le refus citait un record JAMAIS jugé | INV-9.4 |

Seals trunk du même métal : p18/p19 (portes + writes), p21 (fenêtre du fold), p23
(par-cible), p25 (l'atterrissage re-paie), p28 (l'ordre discrimine), p31 (la réparation
porte l'époque), p35 (logSize du journal réel).

**La passe d'attaque de la spec (SPEC-ATK — v1 → v2, tout mesuré par sondes p1..p7) :**

| Finding | Le trou (mesuré) | Ce qui le ferme |
|---|---|---|
| F1 HIGH (C) | successeur ADOPTÉ + voie legacy : `{rev égal, line égale}` — l'octet parqué du mort effaçait 2 gestes durables, boot `dropped=0` (R43-F1, 3e porte) | INV-6.6 (l'axe seq / CAS), INV-8.7bis |
| F2 HIGH (A) | l'adoption lisait `snap.line` SANS la porte de rev : `{rev:3.5, line:MAX}` fourchait CHAQUE hand-off (phantom-fork) ; la capture hub-core portait le même défaut | INV-2.2 étendu, INV-8.16 |
| F3 MED (A) | INV-8.5-v1 promettait « la réparation le réécrira » — jamais sur journal vide (`dropped=0`) | INV-8.5 corrigé (l'INERTIE est la garantie) |
| F4 HIGH (D) | l'adossement de l'invariant phare mentait : « JOUR 1 » (parkSnap) ne tuait PAS `atLanding := null` — seul le pipeliné tuait | INV-9.5 appliqué (témoin réécrit sur gate interne) |
| F5 MED (A+B) | le re-stamp FATAL : quota gros-writes ⇒ 4 sessions = 4 throws, AUCUN writer, `persisted=0` (contrôle sans repli : ligne 4, persisted=3) | INV-8.4 (best-effort), §11.5 |
| F6 LOW-MED (A) | le plafond parlait « regresses on rev undefined (line 0) » — un record jamais jugé, dans les DEUX stores | INV-9.4 (composeur, l'axe nommé) |
| F7 LOW (A) | les voix divergeaient (`meta N, paire` côté miroir seulement) — INV-10.5-v1 faux | INV-10.5 (composeur partagé, par construction) |
| F8 LOW (A) | le miroir empilait deux `{rev:'3'}` quand IDB refuse le 2e (ConstraintError) | INV-10.5 (parité de CLÉ), §11.6 |
| F9 LOW (D) | l'Annexe B-v1 : « 25 mutants » pour 35 cités, 5 ancres r42/r43 mortes non dites, FIVE-AXIS-CAPTURE hors scope annoncé | Annexe B v2 (comptes vrais, superseded nommés) |
| F10 LOW (B) | dispose/fail-stop de persist/logSize×5/3e stolen-check/writeMeta non-gaté : normatif absent du texte | §8.5 |

**Le round de validation (RV1 — la v2 attaquée avec elle-même pour référentiel) :**

| Finding | Le trou (mesuré) | Ce qui le ferme |
|---|---|---|
| RV1-F1 HIGH | la 5e porte de R43-F1 : dans la fenêtre [open ; premier compact], l'attente du mort est FRAÎCHE (rev gelé ∧ record à la ligne du mort ∧ plafond aveugle ∧ CAS vierge) — son octet atterrit, et l'attente du SUCCESSEUR devient stale À VIE : 4/4 compacts refusés par son propre CAS, zéro signal, journal jamais tronqué, boot ≡ l'image du mort ; contre-factuel : SANS l'axe, il convergeait (21e défaut-dans-le-fix) | INV-6.6 (le CAS BOUCLANT), INV-8.7bis |
| RV1 obs-1 LOW | le composeur exporté pouvait refabriquer « regresses on rev undefined » (axes rev/line + prev null — inatteignable par les stores, latent) | INV-9.4 (forme défensive) |
| RV1 obs-2 LOW | INV-8.4-v2 « passe les lois par construction » — faux dans la fenêtre [lecture ; re-stamp] | INV-8.4 (l'exception dite ; resync du boot) |
| RV1 obs-3 LOW | `landedSeqOf` ré-écrit INLINE dans l'adoption et la capture (classe deux-portes [R39] sur un axe porteur) | INV-2.1 (l'appel remplace la re-formulation) |

## Annexe B — Adossement : loi → témoins → mutants

**Les comptes vrais (SPEC-ATK F9 — mesurés au banc, 10 drivers r41→r48 + spec + rv1)** :
99 tests db-writer (+ hub-core/hub-assembly/hub-client/boot-layout/dag/infer pour les
mutants hors db-writer) · **49 mutants TUÉS** (r41 : 10 · r42 : 6 · r43 : 4 · r44 : 7 ·
r45 : 1 · r46 : 6 · r47 : 3 · r48 : 4 · spec : 6 · rv1 : 2) · **6 SUPERSEDED documentés** (ancres
historiques gardées à dessein — M-R41-BUMP-PENDING, M-R43-SNAP-MONOTONE,
M-R43-SNAP-PREDICATE, M-R43-SNAP-IDB-v1, M-R43-SAT-OPEN, M-R43-PRINT-TOTAL-v1 ; leurs
clauses vivent, couvertes par les héritiers cités dans la table) · **1 SURVIVANT
consigné** (M-R41-SINK-CAP, couche flux — §11.7). Sauf mention, les témoins vivent dans
`db-writer.test.mjs`.

| Loi / clause | Témoins | Mutants (vivants au banc) |
|---|---|---|
| INV-2.1 juge SSOT | `[R39] the LINE epoch is doored…` · `p21 (M13)…` · `p21 (M19)…` · `p13 HIGH(b)…` | M-R41-WIRE-UNSAFE (hub-protocol, tué par hub-core.test) · M-R42-META-ROT-JUDGE |
| INV-2.2 rot ne témoigne pas | `record {rev pourri, line MAX} : les lignes AVANCENT` · `un record à rev POURRI n'est PAS ré-estampillé` · `record {rev: 3.5, line: MAX} : l'adoption ADOPTE` · `p19 MED ⇄ [R44] F2 ⇄ [SPEC-ATK F2]` (hub-core.test) | M-R48-ROT-TESTIFIES · M-R48-ROT-DOMINATES · M-SPEC-ADOPT-ROT-GATE |
| INV-4 epochSaturated | `record MAX + meta BASSE…` · `le veto des époques NORMALES vit toujours` | M-R46-EPOCH-SAT · M-R46-REPLI |
| INV-5 metaRegresses | `open volé PENDANT son writeMeta…` · `la loi de monotonie est celle du STORE…` · `{line: 2^53−1} : l'open RÉUSSIT…` · `le JUMEAU writes` · `le 3e JUMEAU (union p25)` | M-R42-META-MONOTONE · M-R42-META-WRITES-AXIS · M-R43-SAT-LAW · M-R43-SAT-WRITES · M-R43-SAT-LANDING |
| INV-6.1 plafond | `le chemin PRODUCTEUR du poison…` · `le plafond tire au PREMIER record` | M-R47-CEILING · M-R48-CEILING-NULL |
| INV-6 axe rev | `compact TARDIF d'un writer volé…` · `le JUMEAU : la réparation torn-tail…` · `ÉGAL passe…` | M-R46-REV-AXIS (héritier des deux SNAP-* superseded) |
| INV-6 axe ligne + wrap | `rev ÉGAL : l'écriture tardive du writer fencé…` · `saturation de l'axe LIGNE du snapshot…` · `IDB : les deux tx lisent le record jumeau…` | M-R44-SNAP-LINE · M-R46-WRAP-SIG |
| INV-6.6 axe seq (CAS) | `successeur ADOPTÉ sur la voie legacy…` · `CONTRÔLE : le compteur d'attente SUIT…` · `IDB : le CAS parle la MÊME voix…` | M-SPEC-CAS-SEQ · M-SPEC-SEQ-COUNTER |
| INV-6.6 le CAS BOUCLANT | `la 5e porte de R43-F1 (fenêtre [open ; premier compact])…` · `voie JOURNALISÉE : … le journal reste borné` · `successeur ADOPTÉ (même ligne) : le CAS bouclant … converge` · `le resync du BOOT rattrape une attente d'open STALE…` | M-RV1-CAS-RESYNC · M-RV1-BOOT-RESYNC |
| INV-7 seq store-assigné | `le régime permanent…` · `IDB : le seq est assigné DANS la tx` · `éviction JUSTE APRÈS l'atterrissage` | M-R44-SEQ-MEM · M-R44-SEQ-IDB · M-R44-ADOPT-SEQ · M-R44-FIVE-AXIS-CAPTURE (hub-core.ts, tué par hub-assembly.test — le seul de cette ligne HORS db-writer) |
| INV-8.1 domination | `meta POURRIE sur un disque dont le record porte line N…` · `bout-en-bout voie legacy (bootLayout réel)` | M-R45-DOMINATION |
| INV-8.4 re-stamp best-effort | `le repli RÉ-ALIGNE le record dans le même geste…` · `quota « gros writes seulement » : l'open SERT…` · `volé PENDANT le re-stamp : lecteur` | M-R47-RESTAMP · M-SPEC-RESTAMP-EFFORT |
| INV-8.2/8.9/8.13 clôtures | `compact() : volé pendant le writeMeta du bump…` · `boot() : volé pendant readLog…` · `openDbWriter() : volé pendant readMeta…` · `guard C…` · `guard mirror…` | M-R41-COMPACT-GLUE · M-R41-BOOT-GLUE · M-R41-OPEN-GLUE |
| INV-8.6/8.7 bump par cible + print | `p23 HIGH…` · `p25 HIGH…` · `p28 MED…` · `A.x = NaN puis B.x = Infinity…` · `un état BigInt venu du disque SE COMPACTE` · `store en panne : la VOIX du quota survit…` | M-R42-TARGET-PRINT · M-R44-SENT-REV · M-R46-PRINT-PARTIAL · M-R44-LINE-IN-COMPACT |
| INV-8.14/8.16 adoption | `meta POURRIE (lue 0) sous record ligné 7 : l'adoption FOURCHE…` · `capture stable → le locataire répare…` · `CONTRÔLE : un record SAIN qui domine la ligne fourche toujours` | M-R46-ADOPT-SNAPLINE · M-R41-SNAPREV-AXIS |
| INV-9 union des deux instants | `JOUR 1, disque vierge…` (gate INTERNE — discrimine `atLanding` depuis SPEC-ATK F4) · `le sens ENTRÉE vit toujours…` · `cohérence pipelinée [R48] F4…` | M-R48-DUAL-PAIR · M-R47-ENTRY-CAPTURE |
| INV-9.4 la voix | `disque vierge, line > meta : le message nomme le plafond et la paire — dans les DEUX stores` | M-SPEC-VOICE-GHOST |
| INV-10 IDB | `IDB : la même loi, la même VOIX, dans UNE transaction…` (+ les témoins IDB ci-dessus) · `une enveloppe déchirée à clé ÉGALE refuse au 2e add` | M-SPEC-IDB-LAW (successeur de M-R43-SNAP-IDB-v1) · M-R44-SEQ-IDB |

Hors périmètre de cette table (couche flux, mêmes rounds) : M-R43-MERGE-SIGMA (cap
Σ-arités de mergeDags, R43-F2) · M-R42-SINK-COLS · M-R41-F1-DEADKIND · M-R41-SINK-CAP
(SURVIVANT — §11.7) · M-R42-WEBLOCKS-FENCE (weblocks, tué par boot-layout.test) · les 4
portes client M-R41-*-DOOR (hub-client).

### Annexe B — addendum SEAM / RV8 (loi → témoins → mutants)
| Loi | Témoins | Mutants |
|---|---|---|
| INV-2ter.1 (l'acquisition est UNE op du store) | M-SEAM-ASSIGN · M-SEAM-ADOPT-TOKEN · M-SEAM-PARITY · M-SEAM-IDB-STRICT | S1 · S12 · I1 · I2 · I3 |
| INV-2ter.2 (plus d'intervalle) | M-SEAM-NO-INTERVAL- (2 instants) · M-SEAM-EQUALITY · M-SEAM-SATURATION · M-SEAM-LIVING · M-SEAM-FAIL-HONEST | S2 · S3 · S5 · S6 · S7 |
| INV-2ter.3 (atomique ≠ autorisé, 1re passe) | M-SEAM-LOSER-NO-ACQUIRE | *(S11 · S11b RETIRÉS — ceintures depuis le veto en transaction ; la propriété est gardée par R1–R4)* |
| INV-2ter.3bis (le CAS d'autorisation) | M-RV8-CAS-AUTORISATION · M-RV8-CAS-ADOPTION · M-RV8-GARDE-SYNCHRONE | R1 · R2 · R3 · R4 · **Y1 · Y2 · Y3** (le veto IDB — il n'avait AUCUN mutant, RV9-B F1) |
| INV-2ter.3ter (la perte est SYNCHRONE) | M-RV8-ISLOST-SYNC · M-RV8-WEBLOCKS-ISLOST | R5 · R6 |
| INV-2ter.3quater (**FAIL-STOP**, plus de reprise) | M-RV9-PERIMAGE-FAILSTOP · M-RV9-MORT-SANS-RESURRECTION · M-RV9-PANNE-NE-FENCE-PAS | R7 · R8 · R9 |
| INV-8.15bis (le recheck d'adoption, 5 termes) | M-SEAM-ADOPT-RECHECK · M-RV8-RECHECK-LIGNE · M-RV8-RECHECK-SEQ · M-RV8-RECHECK-DURABLEMAX | S8 · R10 · R11 · R12 · R13 (R14 retiré, §11.RV8(b)) |
| INV-8.2 appliquée au DERNIER await de l'adoption | M-RV9-ADOPT-CLOTURE-FINALE | Y4 *(S10 · S13 RETIRÉS — ceintures amont, même motif)* |
| INV-10.1bis (l'incarnation IDB) | M-SEAM-IDB-STRICT · M-SEAM-PARITY · M-RV9-IDB-VETO · M-RV9-VETO-PARITE | I1 · I2 · I3 · Y1 · Y2 · Y3 |
| Plancher de SURFACE (aucun implémenteur partiel) | M-RV4-COVERAGE-FLOOR | drill A/B (forme repliée) |

**LES RETRAITS DE MUTANTS, ET POURQUOI ILS SE COMPTENT** (RV9-B a demandé le contrôle, et il
était justifié) : quatre mutants sont retirés du banc AVEC leur motif écrit — `R14` (terme
`snapRev` : aucun producteur propre), `S11`/`S11b`/`S13`/`S10` (clôtures amont devenues des
ceintures depuis qu'un veto ou une clôture PLUS TARDIVE attrape le même geste). Le motif est
toujours le même et il faut le nommer : **à mesure qu'un garde plus tardif est posé, les
gardes amont cessent d'être tuables** — ils restent utiles (ils évitent des allers-retours de
store, ils portent des lois scellées) mais leur mutant ne peut plus rougir. Les laisser au
banc produirait des survivants PERMANENTS, et un survivant permanent est une alerte qu'on
apprend à ignorer — c'est ainsi qu'une vraie alerte se perd. Chaque retrait nomme le mutant
qui garde désormais la propriété.

**RÈGLE DE TÉMOIN (RV8, la plus chère du round)** : toute loi d'**ORDRE** entre deux
acquisitions doit être témoignée sur un store dont l'acquisition **NE COMMET PAS
SYNCHRONEMENT à l'appel**. `createMemoryDurableStore` commet dans le job de l'appel : il est
STRUCTURELLEMENT incapable de produire une inversion d'ordre, donc la spec exécutable est
AVEUGLE à cette classe. C'est pour cela que deux HIGH sont passés sous 138 tests verts.
Les témoins RV8 utilisent `lentStore` (latence AVANT la transaction, comme `await db()`) et
`hostLent` (perte SYNCHRONE, notification TARDIVE, comme l'adaptateur expédié).
