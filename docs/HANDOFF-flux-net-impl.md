# HANDOFF — flux-net-impl (implémentation du pilier NET, host-side + kind-side)

Branche : `flux-net-impl` (worktree `<worktree>/m0trading-flux-net`,
base `origin/wyckoff-game-draft` @ `0482516be`). **Ne pas merger sans GO owner. Ne pas
déployer. Ne jamais travailler dans `<worktree>/m0trading` (worktree partagé).**

## Mandat owner (2026-07-16)

GO implémentation du plan [`DESIGN-flux-net.md`](DESIGN-flux-net.md) (scellé 2-CLEAN + amendements
+ précision post-scellage codec<κ>/Sink<μ>). Directives : (1) worktree isolé off game-draft ;
(2) chaque étape : design state-of-the-art réfléchi → impl → **couverture de test forte (edge,
corner, matrix)** → **2 passes adversariales CLEAN consécutives** (un fix ⇒ streak de l'étape à 0) ;
(3) enchaîner jusqu'au bout, **aucun item différé** dans le périmètre ; (4) **APP-plane TEA runtime
ABSENT** : tout faire sans lui, puis DEMANDER à l'owner au blocage (ne pas contourner).

## Périmètre — ce qui se construit SANS le runtime TEA

Le moteur net **host-side** (`src/flux/net/`, cœurs purs + effets injectés, idiome
`src/layout/slotmap.ts` : fonctionnel, total, déterministe) + l'extension **kind-side L0**
(`codec<κ>`/`Sink<μ>` plats invariants, kinds.ts). La surface LANGAGE (verbes en .flux, diff de
`subs(m)`, livraison `msg` dans `update`, A0 catalogue, complétions éditeur), le bus d'observe,
l'app superviseur, la chaîne rtc/social et le câblage chart live = **liste BLOQUÉE-TEA** (demander
à l'owner à la fin, jamais différer en silence).

Hors-périmètre v1 par la SPEC elle-même (pas des différés de campagne) : framings
`LenPrefixed`/`Chunked`, codecs `Protobuf`/`Form`(décodage)/`Ics`/`Md`/`FixJson`/`FixSbe`,
protocoles « later » (§6.3), relais 🛰️, `net:rtc` média (capture différée), §11 post-v1.

## Étapes (scoreboard) — chaque étape : impl ✚ tests ✚ 2-CLEAN

| # | Étape | Modules | Statut | Streak |
|---|---|---|---|---|
| N1 | kinds L0 : `codec<κ>`/`Sink<μ>` plats invariants (join id-ou-⊤, meet ⊥, showKind) | `lang/kinds.ts` (+tests) | **SCELLÉ** (r5+r6 CLEAN ; r1 MEDIUM canal [ErrArg] dupliqué→SSOT `consumedEqSort` ; r4 MEDIUM trou d'oracle→probe clock==clock ; commits c593e2969·080cd5ad3·5e144f5a2·3540003e9) | **2/2** |
| N2 | arène de frame + vues zéro-copie générationnées + promotion (A12) ; framing `Whole`/`Lines`/`WsFrames` (scan-état borné). ⚠ Curseur d'octets REPORTÉ à N3 (r4-F2, écrit) | `net/bytes.ts`, `net/framing.ts` | **SCELLÉ** (r6+r7 CLEAN dont différentiel WHATWG 5,5M cas ; 5 familles fermées r1-r5 : aliasing carry-loan, BOM par-vue→stripLeadingBom, résurrection→emitView, verdicts cap-dépendants→utf8PrefixPlausible+LOCALITÉ (early-return supprimé) ; oracles tués par mutation à chaque fix ; commits 5df46502b→2c30dd3b4) | **2/2** |
| N3 | cœur codec : schéma (kinds réels), liaisons positionnel/renommage, `Json` schema-directed garbage-less (~700-850 ns/op ~0 B/op, 1.2-1.5M msg/s) + `Utf8`/`Raw` + encode déterministe + curseur | `net/schema.ts`, `net/cursor.ts`, `net/codec-json.ts`, `net/codec.ts` | **SCELLÉ** (r9+r10 CLEAN opus ; 30 findings fermés r1-r8 — racines : classification contenu/structurel, marque-Symbol VIEW_BRAND, matrice d'assainissement params (vec.n/osc/decimal hash+compile mort-sûr), symétrie encode, __proto__, {} variant ; preuves : diff 20k×8 lanes ≡ parseDec/Number, 50k×4 RFC ≡ JSON.parse, 200k+440k fuzz 0-throw, déterminisme cross-process sha256 ; commits 4c1bf37b7→cba3c27e1) | **2/2** |
| N4 | `Csv`/`Tsv` (RFC 4180, en-tête vérifié/positionnel, débord lignes/colonnes = TRONCATURE+diag §4.4 l.167, nombres miroir-json diff-prouvés, ~640 ns/ligne ~0 B/op 1.5M lignes/s) + `Url` (WHATWG-subset STRICT documenté, record de composantes DÉCODÉES, dot-removal sur pleins AVANT caps, resolveUrl RFC 3986 §5.2 épinglé §5.4 + diff new URL 260k+) + form-urlencode (sérialiseur WHATWG ≡ URLSearchParams) + câblage catalogue (ValueCodecKind SSOT schema.ts, gates hash Csv/Url, BOM document, sink.ts partagé, cursor.ts en-tête réconcilié r9-N3). 2ᵉ jet (1ᵉʳ jet réverté owner : d54f345ba reflog). | `net/codec-csv.ts`, `net/codec-url.ts`, `net/sink.ts` | **SCELLÉ** (r7+r8 CLEAN opus ; 10 findings fermés r1-r6 — LA classe racine « émission zéro-octet → re-décodage AUTRE » fermée sur ses 4 membres : paire query {'',''}→`=` (r1), ligne mono-colonne ''/na→`""` (r4), table POS vide→encErr (r5), record 0-colonne→hash+compile (r6) ; + identités NON-TRONQUABLES (r2 : dots-avant-caps — une borne ne fabrique jamais un dot-segment ; scheme/host/segment/k na/encErr, données v/fragment troncature A12), symétrie encode r5-F2 (portes Q/caps), backslash-path WHATWG (r2), diags path en position de FIL wi (r3), base resolveUrl bornée-canonique (r3), BOM (0,0) POS force-quoté (r6) ; preuves : produit cartésien minima 36k+2.9k, property 300k RT, diff numériques 420k ≡ Number/parseDec, resolveUrl 260k+ ≡ new URL + vecteurs §5.4 complets, parse 120k+ ≡ new URL, encodeForm ≡ URLSearchParams, fuzz 500k+ 0-throw, I7 sha256 cross-process, O(len) 10MB/2M lignes ; mutation-verified chaque fix ; commits 72248d5b0→1b4236c00) | **2/2** |
| N5 | binaires `Cbor` (RFC 8949, subset déterministe : définis only, tags/simples → na+diag, ai 28-30 structurel) + `MsgPack` (ext → na+diag ; 0xc1 structurel) sur le FOYER `wire-tree.ts` (arbre compilé miroir-cité de compileNode json scellé + entonnoirs de feuille partagés + classification d'encode) ; doctrine décimale binaire A11 (int/u64-bigint EXACT garde-precision, texte parseDec, FLOAT DE FIL REFUSÉ ; encode Dec = text toStringDec) ; -0 → int 0 (canon inter-codecs) ; saut ITÉRATIF pile-de-crédits (bombes 100k-deep, cap 512) ; cursor.ts += readU64be/I64be/F32be/F16be (additif pré-déclaré, GENUINEMENT consommé — openCursor = porte de fraîcheur) ; encode formes les plus courtes, maps ordre schéma ; decode ~300 ns/op ~0-2 B/op 3.3-3.4M msg/s (2.3× Json). | `net/wire-tree.ts`, `net/codec-cbor.ts`, `net/codec-msgpack.ts` | **SCELLÉ** (r3+r4 CLEAN opus ; 3 findings r1-r2 : r1-F1 MAJEUR skipHeadedBody unifié CBOR — les cascades inline oubliaient les floats major-7 DIFFÉRÉS → clé/tag flottante légale désalignait la trame (7/7 rejets + réalignement silencieux malformé) ; r1-F2 NIT branche morte ; r2-F1 MINEUR pin bigSeen >32 ; preuves : matrice 1474 cellules major×cible sentinelle, oracle de consommation INDÉPENDANT 720k paires byte-exact (double implémentation), 56 formes en clé/tag, réalignement 66×3, f16 exhaustif 65536 ≡ getFloat16, 64-bit 140k ≡ BigInt oracle, Dec 40k RT, cross-codec Json≡Cbor≡MsgPack 22k+, I7 sha256 x-process, fuzz 640k+ 0-throw, O(len) comptes menteurs 0-alloc ; commits aeb194073→bca058174) | **2/2** |
| N6 | `lang/time.ts` (A10 tranche fil : parseIso8601 + parseRfc822 + parseTimeText ÉPINGLÉS → epoch ms, days-from-civil Hinnant ENTIER, jamais Date/Intl/Temporal, :60 rejetée, MAX_TIME_TEXT=64) + câblage des 3 sites time-string PRÉ-DÉCLARÉS (json decodeTime, wire-tree leafFromTextSpan Time, csv convertCell Time) + `XmlFeed` (RSS 2.0 rss>channel>item / Atom feed>entry, chemins FIXES jamais XPath ; QName intégral = wireKey ; entités 5-nommées + numériques bornées, DTD/DOCTYPE/encoding≠UTF-8/racine-inconnue → na ; CDATA ; Atom <link href> ; contenu mixte → na ; caps A12 ; self-close ≡ paire-vide aux 4 niveaux ; ENCODE = encErr « codec d'ENTRÉE », inverse de Form) | `lang/time.ts`, `net/codec-xmlfeed.ts` (+CTag exporté de codec-csv) | **SCELLÉ** (r7+r8 CLEAN opus ; 11 findings/6 rounds — r1 CRITIQUE hang « <!- » prologue + MAJEUR amplification mémoire collectText (capByte xtCap+4) + contrôles C0 illégaux XML ; r2 cohérence entité↔brut U+FFFE + href paire-vide ; r3 self-close≡paire-vide item/channel/feed (§189 non contournable) + gate encoding leurre ; r4 self-close≡paire-vide FEUILLE (§189) ; r5 isTime dérivé SSOT classifyLeaf (dim·decimal·T·pt = Dec, A11) ; r6 hrefLeaf xtCap AVANT boucle (fuite inter-champ, I7) ; preuves : diff time.ts indépendant 1M+ ≡ oracle civil, terminaison 1M+ fuzz sous-process 0-hang, I7 sha256 x-process, audit d'état global exhaustif read-before-write, cross-codec numérique ; commits db15e96b6→24ece95d6) | **2/2** |
| N7 | `NetSpecDesc` (§2.3 INERTE, ocap host-fd) + validation TOTALE (caps fail-closed, template L1 §2.3 confiné QUERY/VALEUR ⇒ autorité littérale, borne de COÛT profondeur+visites anti-DAG) + classif Hot/Reopen SSOT `LEAF_TABLE`+walk (asymétrie Ws.subscribe AJOUT=hot/RETRAIT=reopen) + réconciliation `connKey` (diff Elm : reconcileSpec + reconcileSet trié) + presets §6.2 ; BackPressure descripteur (éviction=N8) | `net/spec.ts` (+tests) | **SCELLÉ** (r6+r7 CLEAN opus ; 11 findings/5 rounds + 1 auto-trouvé — r1 schemaEq FAUX-POSITIF via showKind (aveugle aux charges de variant)→`kindEq` structurel + throw protocol.tag hors-set ; r2 totalité STRUCTURELLE (champ interne absent→throw) + fail-OPEN discriminants imbriqués→fail-closed sur CHAQUE variant/enum clos ; r3 3 throws résiduels (schema.kind incomplet→try/catch bord N3 ; params undefined/non-Record ; String() sur null-proto→`show` total) ; r4 deepEq NON borné→borne de profondeur + `show` durci (Symbol.toStringTag piégé) ; r4b profondeur de kind via kindEq N1→gate au build ; r5 borne de COÛT anti-DAG (`schemaTooComplex`+deepEq budget de VISITES : « diamant » à partage de refs = 2^d chemins) + garde input top-level null/undefined ; totalité INCONDITIONNELLE sur objet-plat (arbre/cycle/DAG), seul getter/Proxy vivant hors-modèle documenté ; preuves : fuzz 60k+ 0-throw, 40k URLs 0-forge (croisé `new URL`), classif 19 champs + 30k combos, faux-positif d'égalité cherché-absent, I7 ; commits `1459d8979`→`3cc69b977`) | **2/2** |
| N8 | algèbre de flux §5.1 (decode par codecs scellés + map/scan/window≤10k/take/drop + dedup PREMIER-gagne fenêtre-K + throttle front+queue-bord + debounce silence + sample grille-époque + merge-k étiqueté + bars fold causal tick→OHLCV lanes num/Dec EXACTES foyer A11, clôture tick+bord-de-temps, anti-réouverture I2, atomicité TOTALE) + contre-pression §5.3 (5 politiques : Latest≡DropOldest anneau O(1), DropNewest, Sample conflation jamais-Dropped, Block jamais-drop pause/coupure ; Dropped agrégé un/drain ; Lagged hystérésis ⌈3n/4⌉/⌊n/4⌋ tampon DÉDIÉ sans-perte) + coalescing UPSERT dernier-gagne (≠dedup, ordre premier-sali, slots permanents) ; TEMPS VIRTUEL injecté (I7, échéances (deadline,index), régression clampée) ; promotion à CHAQUE point de RÉTENTION §4.2 (own : window/scan/throttle/debounce/sample + terminal) ; état par-instance | `net/pipeline.ts` (+tests) | **SCELLÉ** (r6+r7 CLEAN opus ; 6 findings/5 rounds + arbitrage design r5 — r1 MAJEUR bords Lagged perdus sous flot DecodeError (ring cappé partagé)→tampon dédié borné-par-construction + MINEUR lanes bars fail-open (isDec)+atomicité s.lane ; r2 CRITIQUE atomicité bar Dec (débord addDec mutait h/l avant rejet — extrême fantôme d'un tick rejeté, I2)→addDec avant toute écriture ; r3 couverture (mutant garde-après-clôture survivait)→test event-time≠host-time ; r4 MAJEUR qty:null lane Dec (« ?0 » number rendait le zéro-Dec inatteignable → 100 % ticks rejetés sur feed OHLC-only)→« ?null » ; r5 frontière §4.2 owner-déléguée : rétention BRUTE livrait null sur toute frame retenue au-delà du recyclage d'arène (throttle sur record à strings PERDAIT ses données)→own() aux points de rétention, staleViews=vues mortes à l'ARRIVÉE seulement ; preuves cumulées : ~600k runs de modèles de référence indépendants (30k barres num + 17k Dec byte-exactes, 480k fuzz §5.1, 12k lockstep I7 sha256, 3k promotion 0-vue-vivante, politiques/upsert/dedup différentiels), totalité 0-throw, O(1) anneau ; commits `eda5bd5e3`→`f883bf397`) | **2/2** |
| N9 | pagination §5.2 : `parseLinkHeader` RFC 8288 subset épinglé (A12 zéro-regex O(len), caps 8k/4k/64, next/prev SEULS, premier-gagne, quoted-string échappements, resync borné) + `makePaginate` dépliage HOST-PILOTÉ borné (champ RÉSERVÉ `links` — gate [ErrField] schéma+runtime ; plafond maxPages DUR sans consulter `next` ; PROVENANCE des curseurs-lien — forge/périmé rejetés, « jamais une url » ; curseur-app record BORNÉ double-budget) + `makeBatch` id-match (slotmap in-flight 1..1024 [ErrInflight], clés canoniques s:/n:, ordre de requête, dup premier-gagne, trous na) + `makePace` token-bucket ccxt (ask réserve w·minInterval, Retry-After jamais-avancé, monotone) ; régime pull = app-side documenté ; recompose cursor→requête = N11/N12 | `net/paginate.ts` (+tests) | **SCELLÉ** (r2+r3 CLEAN opus après r1 CLEAN-avec-2-NITs-test (pace(0) légal, result() copie — verrouillés+mutation) ; 0 finding de code sur 3 passes — ~100 déclencheurs r1, 20k headers différentiels + 30k dépliages + 5k batch + 240k pace ops r2/r3, UTF-8 octet-exact, anti-détournement/anti-forge/anti-pollution prouvés, I7 multi-graines ; nuance rel-répété-union notée non-défaut ; commits `6db403262`→`8d90d7704`) | **2/2** |
| N10 | profil SOURCE §7.3 : gates canoniques Trade{time,price,qty,id\|na,side\|na}/Bar{openTime,open,high,low,close,volume} via classifieur SSOT classifyLeaf + `makeSplice` la COUTURE backfill↔live (live-d'abord bufferisé, backfill ARRIÈRE trié au seal, watermark=min(live>lastT), chevauchement dédupliqué premier-émis-tient I2, AUTO-SEAL débordement, heal onGap à CHAQUE reprise + QUALITÉ anneau K=512 signatures — bucket ré-livré différent ⇒ qualityFlags jamais accepté, identique ⇒ bénin, hors-anneau ⇒ unverifiable) + `runAggregate` seed + `stampTag` (B,Q) const-foldé (Index DÉFAUT/Venue→price, Fx→fx[quote/base], Metric→inert, extensible additif, jamais un parse du fil A12) + `cacheKey` id+tf+plage+version injectif | `net/source.ts` (+tests) | **SCELLÉ** (r14+r15 CLEAN opus CONSÉCUTIVES sur le texte final — 15 rounds, 11 findings fixés+mutation-tués, r5/r11 CLEAN intermédiaires ; rounds correctifs : r1 noms CANONIQUES §7.3 (le code inventait t/o/h/l/c/vol — la forme interne N8 est mappée par le seam N15) ; r2 NIT commentaire ; r3 MAJEUR watermark EMPOISONNÉ en re-couture (barre live périmée ≤ lastT bufferisée → min(buffer)=lastT → TOUT le backfill de downtime défaussé « bénin ») → filtre symétrique seam lateDropped ; r4 MAJEUR stampTag pivotait sur 'Spot' (extension FUTURE — les 2 kinds-prix v1 Index/Venue tombaient à top ⇒ sûreté-unités désactivée) → branche prix = DÉFAUT du variant v1 ; r5 CLEAN (oracles indépendants : monde-propre 5k, victim-isolé 6k qualité, I2/I3 8k, lockstep pas-à-pas 2k, cacheKey 4.7k négatifs) ; **r6 (revue FRAÎCHE opus sur le texte final, 25k+ probes — cœur I2/I3/totalité/déterminisme SAIN) : 4 findings MINOR/NIT tous fixés+mutation-tués `581e1039b`** — (F1) flush du seal & auto-seal : un t ≤ lastEmitted y est TOUJOURS intra-live (l'histoire s'arrête < watermark ≤ buffer) — l'étiquette « overlap backfill↔live bénin » avalait une RÉVISION live divergente d'une close ⇒ bucket ÉMIS = confrontation qualité (identique→overlapDeduped, ≠→qualityFlags+flag, jamais accepté), jamais émis = lateDropped ≡ phase live ; (F2) flaggedTimes DÉDUPLIQUÉS (scan borné ≤64 — un bucket re-conflictuel par guérison ne mange plus le cap) ; (F3) cacheKey réellement digit-only (époque ≥ 0, version entier SÛR — Number.isInteger(1e21) rendait « v:1e+21 ») ; (F4) runAggregate seed/step PROPRES (hasOwn — fold-undefined silencieux fermé, prototype ignoré) ; +5 tests régression (flush ×3 branches, auto-seal ×3, dédup×guérisons, stale multi-barres, seed, digit-only), 6 mutations tuées ; **r7 (fraîche opus, cœur re-confirmé SAIN) : 4 findings (3 MINOR + 1 NIT) tous fixés+mutation-tués `91313d60a`** — (F1) « unverifiable » MENTAIT pour un bucket JAMAIS émis : l'anneau retient les K dernières émissions à t strictement croissant ⇒ il couvre [ringOldest, lastEmitted] SANS trou d'émission ⇒ un miss DANS la fenêtre est PROUVÉ jamais-émis → nouveau compteur `gapDropped` (trou passé de la région scellée, jamais inséré rétroactivement I3) ; SOUS la fenêtre = émis-puis-évincé ou trou ancien, indécidable (unverifiable honnête) ; (F2) la dédup intra-histoire (prevT) COURT-CIRCUITAIT l'anneau — une copie INCOMPLÈTE dupliquée dans le backfill de guérison finissait en histConflicts SANS qualityFlag ⇒ frontière `sealedT` (= lastEmitted AVANT ce seal) : toute copie ≤ sealedT est confrontée à l'anneau (CHAQUE copie — le tri met ces copies avant toute émission de ce seal, anneau non pollué), la région FRAÎCHE (> sealedT) garde la dédup premier-gagne histConflicts ; (F3) gates verrouillés sur les kinds CANONIQUES RÉELS §7.3 (PRICE/VOLUME = chemin dim→F64 du classifieur, side=DIR) + stampTag Metric-ignore-base/quote + cacheKey plage zéro-largeur ; (F4) barSig : bool → 'b'+v, classes hors-canon → tag de classe borné (divergence de CLASSE ≠ « bénin » aveugle) ; +4 tests, 4 mutations tuées (dont branche dim codec-csv TRANSITOIRE git-restaurée byte-identique) ; **r8 (fraîche opus — I2/I3/watermark/cacheKey/stampTag/runAggregate re-confirmés SAINS sous attaque) : 3 findings (1 MEDIUM + 2 MINOR) tous fixés+mutation-tués `9f29754da`** — (F1) MEDIUM TOTALITÉ : barSig passait un Dec NON validé à toStringDec (isDec ne juge que unscaled ; padStart(scale+1) THROW RangeError sur scale ∞/2^30 HORS d'onLiveBar, méga-signature sur 1e6) ⇒ gate A11 (scale entier 0..38) avant toStringDec, sinon jeton fail-closed 'dX'+unscaled+'@'+scale (total, O(entrée), divergence préservée) ; (F2) anneau NON PLEIN = zéro éviction jamais ⇒ un miss SOUS la première émission est PROUVÉ jamais-émis ⇒ ringOldest rend −∞ (avant : ringOrder[0] ⇒ « unverifiable » mensonger pour un trou décidable) ; (F3) segments string LONGUEUR-PRÉFIXÉS ('s'+len+':'+v) : un « | » injecté ne forge plus une égalité inter-champs (close incomplète masquée « bénin ») ; +3 tests, 3 mutations tuées ; **r9 (fraîche opus — I2/I3+conservation 20k fuzz, cacheKey preuve droite-à-gauche, stampTag §4.6.4, gates, totalité Dec forgé re-confirmés SAINS) : 2 findings (1 MINOR + 1 NIT) fixés+mutation-tués `0148a4041`** — (F1) OFF-BY-ONE de décidabilité à EXACTEMENT K=512 émissions de vie : length === K mais AUCUNE éviction encore (la 1re arrive à la K+1e) — un miss sous la 1re émission était classé « unverifiable » alors qu'il est PROUVÉ jamais-émis ⇒ flag `ringEvicted` (le prédicat est « évincé au moins une fois », PAS « à capacité ») + test frontière K−1/K/K+1 ; (F2) NIT doc histOverflow « pages » → par-BARRE (asymétrie voulue vs staleHistory par-PAGE, compteur inchangé test-verrouillé) ; **r10 (fraîche opus — splice conservation 5k fuzz in-contract, cacheKey 15k combos, stampTag, gates, décidabilité K−1/K/K+1, totalité : TOUT re-confirmé SAIN ; 3 suspicions déchargées contract-protected) : 1 finding MINOR fixé+mutation-tué `4beabf060`** — runAggregate : hasOwn({seed: undefined}) est VRAI ⇒ un seed présent-mais-undefined foldait en silence et rendait {ok: undefined} MALFORMÉ (∉ WireValue) ⇒ garde de DÉFINITION (undefined → err ; null reste le na légal) ; **r11 CLEAN (fraîche opus — 5k fuzz I2/I3 + 2k fuzz totalité + décidabilité 0/K/K+1 + barSig injectivité + stampTag §4.4 + cacheKey 288 adversariaux : 0 finding ; 4 suspicions déchargées spec-consistent)** ; **r12 : 1 finding MINOR fixé+mutation-tué `bc45b7d54` (streak recassée)** — le RETOUR de step n'était jamais vérifié : un step qui OUBLIE return (jumeau exact du « seed oublié » r10) rendait {ok: undefined} MALFORMÉ, un undefined MID-fold repliait en silence — paginate.ts (scellé) valide la décision de SA recette, c'était le SEUL chemin recette non gardé ⇒ garde PAR-ITEM fail-closed (err à l'item fautif, null reste le na légal) + 2 verrous de sémantique documentée (watermark divergent = live-gagne ; révision live phase-live = lateDropped skew) signalés non-testés en r12 ; **r13 : 1 finding MINOR fixé+mutation-tué `51fc77c70`** — le flush du buffer live à l'ordre d'ARRIVÉE perdait un bucket backfillé quand le live du seam était DÉSORDONNÉ (l'histoire ≥ watermark s'efface au profit du live, le live désordonné jamais-émis tombait « tardif » ⇒ ni l'un ni l'autre n'émettait — hors contrat N8 monotone mais entrée acceptée) ⇒ flush TRIÉ stable (même-t premier-arrivé tient ; monotone en-contrat ⇒ byte-identique) — l'autorité live émet TOUJOURS son couvrant ; le verrou r6(c) « désordre ⇒ tardif » SUPERSÉDÉ (il attestait une perte) + frontières d'acceptation exactes (id 256/tf cap/items cap) ; commits `04bf34b89`→`51fc77c70` ; **r14 CLEAN (fraîche opus — 4k fuzz riche + 20k CONSERVATION à contenu unique (émis XOR compté, balance exacte) + gate array/object→HorsFil (le collapse ?arr hors-modèle par câblage validé) + décidabilité K−1/K/K+1 + stampTag §4.4 + cacheKey brute-force : 0 finding)** ; **r15 CLEAN (injectivité de signature 1296 paires 0 collision ; conservation balance EXACTE 6k scripts uniques + 0 négatif 6k mixtes ; preuve cacheKey « le seul token “ tf:” » ; K−1/K/K+1 ; 4 observations explicitement NON-inflées) ⇒ SCEAU 2/2** ; code seal N10 = `51fc77c70`) | **2/2** |
| N11 | runtime de session par `connKey` (cœurs de DÉCISION purs — le driver N15 n'exécute que des actions dial/write/ping/close/abort/dispatch ; temps virtuel + PRNG injectés I7 ; contrat de pompe tick/nextDeadline borné) : FSM Idle→Connecting→Ready⇄Resuming→Down\|Revoked (Unauthorized ⇒ Down immédiat ; RateLimited ⇒ plancher Retry-After ; backoff PAR-incident ; dial-timeout ; heartbeat 1-ping-par-tick ; watchdog SSI heartbeat, timeout ≤ heartbeat REFUSÉ) + file d'envoi AT-MOST-ONCE (FIFO bornée flush-ordonnée, jetée observable) + reprise Sse lastEventId/validateurs Poll rejoués par dial + revoke TERMINAL-disposant + `makeRequest` one-shot (retry statuts SEULS, transport terminal ; latch a1 nom+valeur UNE fois rejoués verbatim, fabrique invalide fail-loud ; timeout/tentative ; NetCancel idempotent Closed(na)-cancelled ; dest:File offset monotone→rangeFrom) + `makeBackoff` (clamp itératif, PRNG assaini) + `makeProgressThrottle` (done() flush) + table `ErrClass`/`asErrClass`/`classifyHttpStatus` | `net/session.ts` (+tests) | **SCELLÉ** (r5+r6 CLEAN opus CONSÉCUTIVES — 6 rounds, 5 findings fixés+mutation-tués dont 1 MAJEUR ; impl `191250859`, 27→33 tests ; **r1 : 1 finding MINOR fixé+mutation-tué `3422db213`** — revoke ne DISPOSAIT pas : la séquence canonique §2.2 revoke→subRemoved (l'app retire son Sub en réaction au bras Revoked) rétrogradait l'état TERMINAL Revoked en Down re-tentable (télémétrie §8.3 mensongère) ⇒ disposed=true à revoke + test 3-phases×2-ordres ; suspicion callables-qui-throw DÉCHARGÉE hors-modèle (code engine propre, documenté en-tête) ; **r2 : 1 finding MINOR couverture verrouillé `6cc379231`** — le comportement « revoke d'un Down d'ÉCHEC surface encore Revoked (§8.4 — failDecide ne dispose PAS, seuls subRemoved/revoke disposent) » était correct mais non-testé (la régression naturelle « Down⇒disposed » aurait tué le signal en silence) ⇒ +3 verrous (revoke post-Down ×2 voies ; dial-timeout en Resuming ; hash I7 request+progress), mutation tuée ; deadline-algèbre/conservation de file/latch a1/TICK_ITER_CAP-inatteignable re-confirmés SAINS par probes ; **r3 : 1 finding MINOR fixé+mutation-tué `c48d8b0a9`** — incohérence inter-couches : spec.ts (scellé) accepte Sse.lastEventId ≤ FRAME_LEN (65536), la session cappait la MÊME valeur logique à 1024 ⇒ une Sse spec-valide (graine 2000) était rejetée au makeSession ⇒ EVENT_ID_CAP DÉRIVÉ de CAPS.FRAME_LEN (« la session n'étrécit jamais le contrat scellé ») ; VALIDATOR/IDEM caps session-propres documentés (échos runtime, pas des champs de spec) ; durées-strictes (hb/to ≥ 1 vs spec ≥ 0) DÉCHARGÉES protectrices ; **r4 : 2 findings (1 MAJEUR + 1 MINEUR) fixés+mutation-tués ×3 `622aa90be`** — MAJEUR : watchdog/timeout-de-dial ne rendaient AUCUNE action ⇒ fd VIVANT orphelin (0 close de toute la vie sur timeout→Down ; backoff 0 ⇒ [ping, dial] même tick = 2 sockets) ET l'app ne recevait jamais son NetErr (conn Ready pendant session Down — prémisse du jet de file fausse) ⇒ internalFail = close (si fd ouvert) + action `notify(cls)` (le driver livre Recv::NetErr), watchdog PRIME sur ping au même instant ; MINEUR : wasLive-par-phase sur-émettait close pour un fd que l'onFail EXTERNE avait constaté mort ⇒ flag `fdOpen` PRÉCIS (l'externe n'émet rien, close jamais deux fois) ; **r5 CLEAN (fraîche opus — bilan fd 4k trials dial≡close 0 orphelin/0 double, notify exactement-une-fois 8k (errors == onFails-externes + notifys), backoff 3k configs ≡ oracle, request 5k ≡ oracle, file 6k conservation, totalité 20k 0-throw, liveness 3k 0-deadlock : 0 finding ; 3 minceurs de test notées NON-défauts oracle-vérifiés)** ; **r6 CLEAN (~94k scénarios — simulateur de driver contract-correct 20k : 0 fd orphelin/0 double-close/0 write-sur-mort ; conservation de file 30k EXACTE ; request 24k ; progress 20k ; ⇒ SCEAU 2/2)** ; ⚠ OWNER-FLAG r6 : le validateur générique de durées N7 (scellé) admet 0 (heartbeat/timeout) — des configs dégénérées que la session refuse à raison ; si l'owner veut la symétrie de couches, la réconciliation vit dans N7 (refuser durée 0), pas ici ; code seal N11 = `622aa90be`) | **2/2** |
| N12 | `GrantNet` + profils (transport⇒profil : Http=Fetch, Ws/Wt/Sse/Poll=Stream — le TRANSPORT tranche) + couverture requête-vs-grant (Source COUVRE Fetch+Stream, auth même-mode-même-réf dans le plafond trust, schedule) + budgets/quotas (fenêtres FIXES par époque-seconde + cumul totalBytes + conns/perDomaine ; peeks wouldX pour two-phase) + plafond hôte global + `tightenBudget` (resserrer SEULEMENT, min champ-à-champ, cohérence perDomaine≤maxConns) + porte de consentement par-domaine (UN prompt, reqId séquentiel, denied inerte, hors-scope=plafond) + file offline idempotente (idempotents SEULS, FIFO cappée) + membrane M (forwarder ocap : open = révoquée→couverture→consentement→quotas TWO-PHASE grant+hôte peek-puis-commit ; enfants par connId ; transits comptés §8.3 ; closeConn=ForceClose ; revoke=RevokeCap CASCADE idempotente ; audit APPEND-ONLY seq-croissant, overflow GRAVÉ en queue) | `net/grant.ts`, `net/membrane.ts` (+tests) | **SCELLÉ** (r4+r5 CLEAN opus CONSÉCUTIVES — 5 rounds, 8 findings fixés+mutation-tués dont 2 MEDIUM ; impl `966064e88`, 16→23 tests ; **r1 : 3 findings (1 MEDIUM + 2 MINOR) fixés+mutation-tués ×4 `2f3beb7cb`** — MEDIUM : le marqueur auditOverflow PRÉPENDU au drain régressait le seq (4098→2 — un consommateur §8.4 validant la monotonie anti-falsification false-alarmait exactement quand la perte était signalée) et l'horodatait à la plus VIEILLE survivante (les perdues sont les plus récentes) ⇒ marqueur en QUEUE, tsMs = dernière survivante ; usage(now).msgPct ajouté (budgetUse §8.3 = triple complet, fenêtre-courante) ; garde consent-cap prouvée VIVANTE (desc forgé 100 domaines) + cohérence tighten + msg cosmétique ; **r2 : 3 findings (1 MEDIUM + 2 MINOR) fixés+mutation-tués ×3 `d8cc8e5d8`** — MEDIUM : coverage déréférençait grant.trust.tag SANS garde (grant forgé trust:null ⇒ TypeError hors du point d'application §8.2, atteignable au 1er open avec désignation) ⇒ garde+raison fail-closed ; close/revoke refusaient d'agir sur now non-fini = FAIL-OPEN pour des primitives de SÉCURITÉ (revoke(NaN) laissait M vivante vs §8.1) ⇒ l'action s'exécute TOUJOURS (now malformé compté, audit ts=0) ; duck-check hostCeiling wouldOpen-seul ⇒ les 7 méthodes exigées (0-throw différé fermé) ; two-phase/fenêtres/conservation/audit-queue re-confirmés SAINS (20k oracle, 5k walk) ; **r3 : 2 findings (1 MINOR couverture + 1 NIT) fixés+mutation-tués `fe70cf8a0`** — les branches de refus octets/msgs du plafond HÔTE n'avaient aucune couverture (jamais la contrainte liante en volume : une régression du throttle anti-DoS §7.1 passait la suite) ⇒ verrou hôte-plus-strict + zéro-fuite two-phase prouvée ; scheduleAllows coerçait vrai une Window forgée à bornes string ⇒ bornes re-typées (fail-closed RÉEL) ; conservation 160k ops + audit 3 cycles overflow + matrice auth 3×3 re-confirmés SAINS ; **r4 CLEAN (fraîche opus — totalité 400k appels 0-throw ; conservation 2-membranes/hôte-partagé 400×300 pas 0 violation ; no-leak two-phase conns+bytes+msgs hôte-liant ; déterminisme 60 graines timestamps adversariaux ; audit 6 cycles overflow seq contigus ; 3 observations non-bloquantes prouvées correctes)** ; **r5 CLEAN (oracle budget from-scratch ~180k ops byte-exact, peek≡commit prouvé, conservation 2-membranes 4000 ops, 30 cycles overflow d'audit, matrice consentement 3000 ops, totalité 0-throw ⇒ SCEAU 2/2)** ; code seal N12 = `fe70cf8a0`) | **2/2** |
| N13 | auth deux-tiers (Public/TierA/TierB) : coffre injecté (PRÉSENCE seule {hasKey,hasOauth}→bool, retour non-booléen=false), plan à RÉFS seules (le driver matérialise au fd — aucun secret ici), injection requête(Http **+ Poll** r7)/handshake(Ws/Wt/Sse) SEULE jamais in-frame, strip redirection à l'ORIGINE **MONOTONE sur la chaîne** (r6) sous plafond DUR 32 toutes-politiques (r7), credentials-omit, resolveUrlKey allowlist hasOwn (clé = domaine du champ url SCELLÉ N7, r5), resolveParams RFC 6570 L1 (types épinglés string/num/decimal-A11 **double gate scale+i128** r2/time, pctEncode épinglé sub-delims-encodés, bijection valeurs⟺décl 2 sens, position query/VALEUR par machine d'états mirror N7 + noms Niveau-1, cap URL **incrémental**) | `net/auth.ts` (+tests) | **SCELLÉ 2/2** (13 rounds, 37 findings payés dont 6 MEDIUM, 44 mutants tués + balayage systématique des 48 gardes ; impl `ad7dc4b8c` ; r1 `a7d40476b` · r2 `2c5fe7c2e` · r3 `7c7f470fc` · **r4 CLEAN** · r5 `f79b328a4` · r6 `9410c84b6` · r7 `d671cc2a6` · r8 `03274bf8d` · r9 `3004e9211` · r10 `bc463b8a1` · r11 `84c7bbccf` = **code seal** · **r12 + r13 CLEAN consécutives**) | **2/2 ✅** |
| N14 | télémétrie (familles comptée/mesurée SÉPARÉES par table SSOT gelée dont les TYPES dérivent + attestation par REGISTRE WeakSet + instantanés GELÉS, budgetUse, dataQuality, anneau LOD, isolation per-app) + catalogue `Govern` clos 25 bras + appliers (quota resserré-seulement/rate/egress default-deny/shape/breaker/schedule/meter/approve) + garde anti-boucle de privilège sur le PROPRIÉTAIRE RÉSOLU + rang d'armement + journal d'audit append-only | `net/telemetry.ts`, `net/govern.ts` | **EN COURS — streak 0/2** (impl `50fa9bab8` ; r1 9 findings `6c18d6fb8` · r2 7 `9439d9f59` · r3 6 `cb286b489` — 22 payés dont 4 MAJEURS, 25 mutants tués, 2 survivants prouvés équivalents) | **0/2** |
| N15 | moteur de composition (réconcilie→sessions→pipelines→livraisons) + drivers navigateur minces (fetch/WS/SSE) + `net.api-check.ts` + glob test package.json | `net/engine.ts`, `net/host-browser.ts`, `net/net.api-check.ts` | — | 0/2 |
| N16 | sceau de campagne : 2 passes CLEAN TOUTE-campagne + doc final + liste BLOQUÉE-TEA à l'owner | — | — | 0/2 |

## Liste BLOQUÉE-TEA (items à demander à l'owner en fin de campagne — jamais différés en silence)

- Surface LANGAGE des verbes (`request`/`subscribe`/`connect`/`datagrams`/`paginate` en .flux,
  catalogue A0, élaboration `codec<κ>` au site, diff `subs(m)`, livraison `Recv` en `msg`).
- Test e2e `codec == codec → [ErrArg]` (infabricable pré-surface ; le mutant « re-duplication
  de liste sans codec/sink » d'infer:2312 reste intuable d'ici là — noté revue N1-r4/r5).
- Bus d'observe + app superviseur ; chaîne `net:rtc`/social ; câblage chart live (`engine.setLive`) ;
  complétions/semantic-tokens éditeur pour la famille net (kindFamily codec → null aujourd'hui).

## Vigilances inter-campagnes (r7)

- `flux-compute-impl` (worktree sœur) modifie AUSSI `src/flux/lang/kinds.ts` (~5 l.) — le merge
  futur N1↔compute se coordonne au GO owner (zones textuelles à re-vérifier au moment venu).
- **2026-07-24 (owner)** : le plan COMPUTE est TERMINÉ et MERGÉ dans wyckoff-game-draft
  (compute-impl `3ed479f89` 07-18 + compute-completion `6b569a912`, tip `f7359784d`). La
  dépendance net→compute se matérialise AU MERGE de flux-net dans game-draft (zones kinds.ts
  N1↔compute + seam `toSource`/`engine.setLive` — TEA-blocked de toute façon), PAS dans les
  étapes host-side N13-N15 restantes. NE PAS rebaser le worktree mid-campagne sans GO ; au
  merge final : fetch + vérifier les zones kinds.ts + re-gates AVANT push.
- Le driver N15 DOIT : avorter sur `err` de framer, coalescer ses lectures (≥ ~4 Ko — jamais
  un push par-octet, amplification tas ×240 mesurée), pousser des COPIES si son transport
  recycle les buffers (contrat écrit en tête de framing.ts).

## Gates (à CHAQUE étape, avant revue)

`npm run test:flux` (baseline verte : 1435/1429/0 fail/6 skip @ base) · `npx tsc --noEmit` (0) ·
`npm run lint:layers` (0 — `src/flux` classé T4, imports descendants libres, DAG tenu).

## Règles de campagne

- **Design d'abord** : chaque étape ouvre par une (re)lecture des §§ de spec concernés + décision
  d'architecture consignée en tête de module (pourquoi, invariants, refs §).
- **Factorisation** ([`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md)) : RÉFÉRENCER les
  propriétaires — `lang/decimal.ts` (A11), `lang/kinds.ts` (sortes), `layout/slotmap.ts` (patron §5b),
  routines temps → foyer `lang/` ; JAMAIS dupliquer une routine déterministe (I7).
- **Déterminisme** : zéro `Date.now()`/`Math.random()` dans les cœurs — horloge virtuelle/PRNG
  INJECTÉS ; codecs = octets identiques or bust (goldens commités).
- **Totalité** : jamais de throw sur entrée invalide (retour normal typé) ; tout cap explicite ;
  débordement = valeur d'erreur + compteur.
- **Revues** : agents SÉQUENTIELS un-à-un (jamais parallèles — morts rate-limit) ; PROSE ; chaque
  finding VÉRIFIÉ en source avant fix ; chaque fix RE-vérifié (les campagnes attrapent des défauts
  dans leurs propres fixes) ; nits fabriqués droppés avec justification ; **OPUS pour les revues
  (directive owner 2026-07-17, N3-r9+)** — fable reste le pilote d'implémentation.
- **Commits** : par étape, pathspec EXPLICITE (jamais `-A`), message `feat(flux-net): N<k> — …` ;
  MAJ scoreboard ici + mémoire à chaque sceau d'étape.
- **Jamais** : merge/push/deploy sans GO owner explicite ; édition de fichiers hors-périmètre
  (kinds.ts N1 = SEUL toucher L0, minimal/additif — la revue flux-analyse-completion tourne sur ces
  fichiers côté game-draft, garder le diff chirurgical).

## REPRISE — session fraîche

**ÉTAT (2026-07-25) : N1…N13 SCELLÉS 2/2 — N13 `net/auth.ts` code seal `84c7bbccf`.
**N14 EN COURS streak 0/2** (`net/telemetry.ts` + `net/govern.ts`, impl `50fa9bab8`) —
**23 rounds livrés, 133 findings payés dont 11 MAJEURS**, 133 mutants tués + DIX veines
fermées par outillage. Dernier commit CODE `b76bdea37` (r21-r23 = tests+commentaires).
Rendement : 9,7,6,9,10,8,3,2,2,1,5,5,1,2,1,1,0,1,1,0,1,3,47,0
⚠ **Le filon N'EST PAS tari** : r18, r19, r21, r22, r23 ont TOUS rendu quelque chose, chacun
sur un ANGLE que les rounds précédents ne pouvaient structurellement pas voir. Angles déjà
minés : appels isolés (r1-r15) · classifications (r16, r17) · séquences/machine à états
(r18) · détectabilité + couture + hôte imparfait (r19) · obligations du SPEC (r20) · audit
des RÉPARATIONS (r21) · revendications du module SUR LUI-MÊME (r22) · balayage de mutation
FRAIS (r23). **Choisir un angle NEUF à chaque round est la seule méthode qui rende encore.**
⚠⚠ **DEUX MAJEURS aux rounds 16 et 18, après huit rounds sans aucun** — et chacun d'une
veine QUE LES QUINZE PREMIERS ROUNDS NE POUVAIENT PAS VOIR, parce qu'ils attaquaient tous
un APPEL à la fois : r16 = une CLASSIFICATION (cellule de table SSOT), r18 = une SÉQUENCE
(machine à états). **NE PAS conclure au tarissement sur la courbe de rendement** : changer
l'ANGLE de la revue rouvre le filon. r17 (CLEAN) portait sur l'angle de r16, déjà miné.
— plus AUCUN majeur depuis r7 ; les derniers rounds ne rendent que des frontières
non épinglées ou des sites frères. Reste : **2 CLEAN FRAÎCHES consécutives**.

**HISTORIQUE N14 (ne pas re-litiger) :** r1 (9) — ForceClose à propriétaire non résolu
ALLOWED (le contournement même que la résolution ferme ; mon propre test gravait la
mauvaise loi) ; porte de consentement à throw différé ; SetQuota fractionnaire audité
« applied » mais écarté par tightenBudget ; rang LOD dans une table par IDENTITÉ ;
anneau acceptant un objet à charge utile ; tables non bornées ; PRESENTATION_ARMS morte ;
catalogue 24→25 ; reqId 0 hors domaine N12. r2 (7) — **KillSwitch superviseur ÉCRASANT le
périmètre d'un kill RACINE** (le verbe le plus restrictif devenu l'échappatoire de la garde)
⇒ intersection + PROVENANCE ; viewFor sans re-projection ; refus d'apply journalisé
« applied » ; collaborateur qui JETTE évaporant la décision ; plafond commun starvant la
racine ; audit sans OBJET ni VOLUMES ; MEASURE_KEYS morte. r3 (6) — **la marque Symbol r2
était RÉCUPÉRABLE** (`getOwnPropertySymbols` ignore `enumerable:false`) ⇒ registre WeakSet
de portée module ; **la réserve protégeait l'ÉCRITURE mais pas l'ÉCRIT** (le superviseur
ré-armait la politique racine ; SetQuota ÉLARGISSAIT le budget effectif) ⇒ rang par entrée ;
instantanés non gelés (alias vivants, retouche en place attestée) ; rawRead jetant ;
facette présentation sans volumes ; FIELD_FAMILY non gelée.
r4 (9) — intersection de périmètre INCONDITIONNELLE (tuait un LM enregistré après le 1ᵉʳ
armement) ; **pausedApps sans cap NI rang** (un ResumeApp superviseur levait la pause de
l'opérateur — reliquat de MON correctif r3 qui n'avait routé que 7 tables sur 8, trouvé en
re-vérifiant mes propres fixes) ; journal borné en COMPTE mais pas en TAILLE (tag non
cappé) ; fenêtres rate/breaker remises à zéro par une horloge qui RECULE ; champs de
sous-record SetShape/SetSceneBudget non re-typés ; double lecture de buildSnapshot.
**Balayage systématique des 61 gardes** — 5 vrais trous (clé de couple testée avec un
ESPACE alors que le séparateur est « | » ; superviseur à appId malformé obtenant la vue
GLOBALE ; charges des bras présentation ; inertie du seau sous recul), 5 équivalentes.
r5 (10) — **Approve/DenyReq était la PORTE DÉROBÉE du LM** (un reqId ne nomme aucune app,
exactement comme ForceClose(connId) avant r1) ⇒ ROUTEUR de consentement {ownerOf, decide},
qui répare aussi la collision de reqId entre portes (N12 numérote par-porte depuis 1 : la
décision destinée à B s'appliquait à A) et l'audit d'une décision IGNORÉE ; fantôme de rang
après la paire Pause/Resume ; périmètre de kill figé à l'armement ; TROIS étages sans peek
(le compteur de coût facturait des octets jamais partis) ⇒ wouldShape/wouldRate/wouldMeter ;
perSec fractionnaire arrondi au SUPÉRIEUR ; `Idle` (6ᵉ SessionState) faisant perdre
l'instantané ENTIER ⇒ `ReportedState` ; **les 7 champs PaneTelemetry absents de la table
d'oracle** alors que §8.3 leur assigne lui-même une famille (le déclencheur canonique
« drawOps > plafond » était rejeté par la porte censée l'autoriser) ⇒ table à DEUX faits
(famille + record porteur) en un seul SSOT ; `Resume` audité avec un périmètre qu'il
n'honore pas.
r6 (8) — **gel SUPERFICIEL** : passer les valeurs de la table SSOT de CHAÎNES à OBJETS en r5
a ROUVERT le trou fermé en r3 (`FIELDS.byteRate.fam='counted'` passait, les deux portes
divergeaient) — et le test r3 ne l'a pas vu parce qu'il vérifiait la vue DÉRIVÉE, pas la
table LUE ; **`isPrivileged` de mauvaise polarité pour l'exemption** (doute ⇒ privilégié =
fail-closed pour la garde mais fail-OPEN pour le périmètre) ⇒ `provablyPrivileged`, et
exemption purement LIVE ; cible RÉSOLUE DEUX FOIS (la garde jugeait la 1ʳᵉ réponse, le
journal imputait à la 2ᵉ) ; `target` d'audit non borné ; `killed()` appelant un
collaborateur sans try AU POINT D'APPLICATION ; chemin compté-mais-non-porté compté comme
une LECTURE ; faute de déploiement confondue avec un reqId inconnu.
r7 (3) — **MAJEUR : r6 n'avait corrigé qu'UN des deux sites** — le PÉRIMÈTRE remis à l'hôte
gardait `isPrivileged`, si bien que la contradiction avait changé de SENS et que la moitié
fail-OPEN était celle que l'hôte EXÉCUTE (un registre à lookup Map faisait exempter TOUTES
les apps du mode avion) ; `RevokeCap` n'émettait pas sa borne `CapRevoked` (§8.4 l'impose
« exactement comme » Pause/Resume — sans elle un re-fold recrée la membrane au scope non
révoqué) ; les 3 peeks, POSTÉRIEURS au balayage, n'avaient aucune frontière épinglée.
r8 (2) — le journal gravait le périmètre DEMANDÉ et non l'APPLIQUÉ (sur le chemin
d'intersection, un auditeur lisait que le LM avait survécu au mode avion quand `killed()`
dit le contraire) ; la garde PUBLIQUE ne vérifiait pas le routeur que le constructeur, lui,
vérifie. r9 (2, test-only) — « QUELS VOLUMES » n'était épinglé que sur 5 bras sur 18 (dont
`SetSceneBudget` nu quand sa jumelle `SetTickQuota` était pinnée : le patron, dans le
TEST) ; `target` non épinglé sur le chemin de refus d'`apply`, seul endroit où le detail
ne porte pas l'identifiant.
**Trois VEINES fermées par outillage plutôt que round par round :** (1) balayage
systématique des 61 gardes ; (2) **propriété PERMANENTE** peek≡commit (400 configs, reculs
d'horloge) et périmètre≡killed (200 registres, réponses hors contrat) — vérifiée en
ré-introduisant les QUATRE instances historiques de la classe, toutes tuées ; (3) oracle
EXHAUSTIF des volumes d'audit sur les 23 formes + cible sur les trois verdicts.
r10 (1) — le DOMAINE n'était pas vérifié EXISTANT alors que §8.4 nomme les trois
identifiants : une COQUILLE armait la politique sur un domaine fantôme, auditée « applied »,
l'app restant NON gouvernée sur son vrai domaine (fail-OPEN pour 5 des 6 bras) ⇒ `isDomain`
au registre + `domaineOf` SSOT. r11 (5) — les chemins PaneTelemetry étaient CLASSÉS mais
insatisfiables ⇒ `triggerFieldRecord` dit QUEL record les sert ; `domaineOf` rendait la
valeur brute, donc `null` était à la fois sentinelle et valeur (bypass à l'entrée
publique) ⇒ retour DISCRIMINÉ ; + 3 frontières (borne du detail, stricte du routeur,
préfixe de table de rankKey). r12 (5) — la raison de la garde PUBLIQUE n'était bornée que
pour `domaine` (r11), pas pour ses 3 frères ; + 4 polarités/bornes non épinglées (isApp
`!== true`, cap sur `ownerOf`, moitié `isStr` du domaine, borne HAUTE d'`isCount` — au-delà
de MAX_SAFE_INTEGER un compteur et son successeur sont le MÊME double, donc la garde EST ce
qui rend la Series byte-identique). r13 (1+2 frères) — `et()` coerçait par `String(v)`, qui
JETTE sur un objet plat sans `toString` (`Object.create(null)`, `{"toString":null}` d'un
JSON.parse) : la garde publique renvoyait une EXCEPTION au lieu d'un refus, sur le point
d'entrée même de l'anti-escalade ; en corrigeant, deux sites frères fermés dans la foulée
(cible `app` non re-typée ; `connId`/`reqId` remis BRUTS au collaborateur, lui faisant
porter la totalité que ce module promet).
r14 (2) — [MEDIUM] **TROISIÈME site de la classe r2-F4** : `submit` (r2-F4) puis `killed()`
(r6-F7) absorbaient chacun un collaborateur qui JETTE ; la garde PUBLIQUE laissait
l'exception traverser ses SEPT points d'appel (6 méthodes du registre + `ownerOf`), là où
§8.4 exige un refus TYPÉ — un throw ne RÉFUTE aucun privilège. 7/7 traversaient `roleGuard`
quand 7/7 étaient absorbés par `submit` (vérifié). **SEPTIÈME veine fermée par outillage** :
balayage de TOUTE la surface publique (7 collaborateurs × 3 émetteurs × 7 sortes de cible +
les 19 interrogations du point d'application sous registre entièrement défaillant), et non
l'épinglage du seul site. [MINOR] classe r1-F3 sur le champ FRÈRE : r1 avait fait coïncider
la FORME des 4 champs de SetQuota (entier), pas leur DOMAINE — `maxConns` borné à RATE_CAP
(1e6) quand `tightenBudget` n'honore un resserrement que dans 0..MAX_CONNS_CAP (4096) et
ÉCARTE le reste EN SILENCE (audité « applied … maxConns=1000000 », effet nul) ⇒ bornes
IMPORTÉES de grant.ts, et oracle = la PROPRIÉTÉ « tout ce que validateGovern ACCEPTE,
tightenBudget l'HONORE », jamais une comparaison de constantes.
r15 (1) — [MEDIUM] la MÊME règle sur le champ que personne n'avait vu sous cet angle :
§8.3 définit `openedAt: **time**`, son producteur `ConnView.openedAtMs` est posé par la
membrane N12 SCELLÉE depuis un `now` gardé par `isFin` SEUL, et la télémétrie le jugeait
par `isCount`. Vérifié sur la VRAIE chaîne : `open(now=1234.5|-5|1e300)` rend `ok` et
stocke VERBATIM, `buildSnapshot` REFUSAIT — et la famille comptée étant TOUT-OU-RIEN,
c'est l'instantané ENTIER qui disparaissait, sur une connexion à 99 % de son budget
(déclencheur §8.5 muet, anneau vide, connexion absente de la vue du superviseur). Le
module échouait CLOS, la gouvernance qu'il nourrit échouait OUVERT. Déclenché par une
horloge hôte sous-milliseconde (forme `performance.now`), que tout le moteur accepte par
ailleurs. ⇒ `isStamp` = `isFin`, EXACTEMENT le domaine amont — ni `≥ 0` ni
`≤ MAX_SAFE_INTEGER`, qui n'y sont pas et ne fermeraient que la MOITIÉ de la divergence.
**HUITIÈME veine fermée par outillage** : le test confronte CHAQUE champ de la famille
comptée à son producteur réel (membrane/session/source pour les 5 compteurs, `usage()`
pour les 3 ratios), sur la chaîne exécutée et non sur des constantes.
r16 (1) — [**MAJEUR**, le 1ᵉʳ depuis r7] `openedAtMs` était classé COMPTÉ, donc servi à
l'ORACLE et promu en `net:source`. §8.3 pose pourtant la loi en ÉNUMÉRATION FERMÉE (« ne
lit qu'un COMPTE ou un RATIO-de-budget server-reproductible ») et une ESTAMPILLE n'est ni
l'un ni l'autre : le record du design l'écrit `openedAt: **time**` quand tout compté y est
`num`, et n'annote « byte-identiques → net:source » que sur bytesIn/bytesOut (l.444) et
dataQuality.* (l.448), jamais sur « errors, reconnects, openedAt // santé » (l.446).
L'incohérence vivait dans la table même : la DÉRIVÉE `stalenessBars` était refusée, la
lecture BRUTE dont elle dérive était servie. Vérifié : deux hôtes, MÊME suite logique,
seule l'origine d'horloge différant ⇒ 13/14 chemins comptés byte-identiques, celui-ci SEUL
divergent, et « openedAtMs > 1e9 ⇒ ForceClose » tirait chez l'un pas chez l'autre.
⇒ `fam: 'measured'` (reste REQUIS, au SOMMET, lisible par presentationRead, refus COMPTÉ),
+ **TROISIÈME fait dans la SSOT `loc: 'top'|'measured'`** — la projection du sous-record
optionnel dérivait de la FAMILLE, donc le basculement y aurait fabriqué un
`measured.openedAtMs` inexistant : **la FORME d'un record ne se déduit pas d'une décision
d'ORACLE**. Deux trous de test fermés au passage : le test I7 appelait `seriesPoint` DEUX
FOIS sur le MÊME instantané (circulaire — il relisait la table qu'il devait contrôler), et
`openedAtMs` n'était épinglé dans AUCUN sens côté `triggerFieldOk`.
**Leçon r16 :** r15 avait touché le DOMAINE DE GARDE du même champ sans jamais demander
s'il avait sa place dans l'oracle. Après huit rounds passés sur les GARDES, la veine
ouverte est celle des CLASSIFICATIONS : chaque cellule `fam`/`rec`/`loc`, chaque
appartenance à un set clos, chaque bras rangé en présentation vs réseau, chaque effet
présent ou absent — à confronter au SPEC, pas au commentaire.
r17 — **CLEAN** (audit exhaustif des classifications contre le spec : 24 lignes de record
§8.3 vs 25 lignes de table, les 3 cellules de chacune ; le catalogue 25 bras et leurs
charges ; PRESENTATION_ARMS vs display §6.4 ; PRIVILEGED_CAPS/EMITTERS/EGRESS_MODES/
PROFILES/STATES/ReportedState ; les effets par bras ; emitterRank ; les 23 « §8.x dit… »
des commentaires vérifiés verbatim). Deux comptes périmés en PROSE corrigés hors finding
(24→25 bras, 5→6 méthodes) — diff COMMENTAIRE SEUL, vérifié, pour que les deux CLEAN
portent sur un état identique en comportement.
r18 (1) — [**MAJEUR**] le **JOURNAL** était la **9ᵉ ressource bornée partagée et la SEULE
sans réserve racine** : r2-F5 n'avait couvert que les 8 tables (`mayWrite`), `log` gardait
un plafond NU. Vérifié : le superviseur émet AUDIT_CAP `ForceQuit(lm)` — 4096 tentatives
d'escalade REFUSÉES, légitimement journalisées — puis l'opérateur répond (KillSwitch,
RevokeCap sur le superviseur LUI-MÊME, ForceClose, PauseApp, SetEgress Deny) : **les cinq
s'appliquent pour de vrai** et **pas une ligne** n'atteint l'auditeur. L'ORDRE SEUL
décidait (contrôle racine-d'abord : ses lignes survivent). Et la version PROPRE n'a rien de
suspect — 4096 SetEgress APPLIQUÉS sur UNE SEULE clé (ré-armer une clé présente est
toujours permis) remplissent le journal sans saturer une table ni émettre une action
malformée. Celui qui SUBIT l'escalade ne pouvait plus prouver sa propre réponse.
⇒ `AUDIT_ROOT_RESERVE = 1024`, rang lu par `emitterRank` (la SSOT d'autorité de `mayWrite`,
jamais un 2ᵉ test « est-ce la racine ? »). Drop-NEWEST conservé : jeter le plus ancien
casserait l'append-only et ferait RÉGRESSER seq (N12-r1) — c'est la BORNE qui devient
rangée, pas l'ordre. **NEUVIÈME veine fermée par outillage** : le test ÉNUMÈRE les neuf
ressources bornées et exige de chacune « superviseur PILE au plafond, racine sa réserve
ENTIÈRE par-dessus », + le scénario d'escalade de bout en bout + l'indépendance à l'ORDRE
+ le rang `invalide` qui n'entame pas la réserve.
r19 (1) — [MEDIUM] des QUATRE instants hôte STOCKÉS (`shapes.lastMs`, `rates.win`,
`breakers.win`, `breakers.openedAtMs`), trois étaient clampés monotones (r4/r5) ; le
quatrième était le `nowMs` BRUT, et le seul dont la régression relâchait la garde. Défaut
RÉEL mais ÉTROIT : la non-monotonie relative à ce que CE disjoncteur a déjà OBSERVÉ — un
transit passe à T, l'horloge recule, la tempête est estampillée T−reopenAfter ⇒ le
disjoncteur s'ouvrait, s'auditait armé, et ne refusait PAS UN transit, même à T+1.
⇒ `breakers.lastMs` (idiome du lisseur), ouverture posée à `b.lastMs` ; le test de
RÉOUVERTURE reste sur le `nowMs` BRUT (comparer au MAX ré-ouvrirait PLUS TÔT).
⚠ **La revue avait cadré ce finding en MAJEUR sur une sonde qui ne démontrait PAS un
défaut** — une tempête vieille de `reopenAfter` a LÉGITIMEMENT expiré. Séparer les cas
(bénin / non-monotone / recul véritable) a ramené la sévérité à MEDIUM et a évité une
sur-correction qui aurait transformé toute erreur ancienne en coupure perpétuelle.
**Doctrine confirmée : reproduire les chiffres d'une revue ne vaut pas valider son
INTERPRÉTATION — re-dériver ce que la sonde démontre AVANT de corriger.**
r20 — **CLEAN** (audit de COMPLÉTUDE des obligations : 46 énoncés normatifs de §8.3/§8.4
extraits un par un — 27 implémentés ici, 19 possédés ailleurs avec la passation vérifiée,
0 manquant ; les 2 « assumé, pas oublié » du module confrontés au SPEC et confirmés).
r21 (1, test-only) — [MINOR] **ma propre preuve d'équivalence r19 était FAUSSE.** L'argument
« `lastMs` ne peut jamais DÉPASSER `openedAt + reopenAfter` en restant ouvert » tombe à
`reopenAfterMs = 0` : r19 pose `openedAtMs = b.lastMs`, le seuil ÉGALE donc `lastMs`, et la
comparaison est `>=`. Le mutant RÉ-OUVRE sous horloge reculée (fail-ouvert) ; le code est
correct, mais la garde restait NON TESTÉE. Ma recherche de contre-exemple balayait 200 000
séquences en CODANT EN DUR `reopenAfterMs = 60 000` — le seul paramètre dont la propriété
dépend. **Une recherche de contre-exemple ne vaut que sur l'espace qu'elle PARAMÈTRE :
énumérer les valeurs FRONTIÈRES du paramètre fait partie de la preuve.**
r22 (3, test+commentaires — AUCUN changement de comportement) — les énoncés que les modules
font SUR EUX-MÊMES. [F1] « CHAQUE champ mesuré a son COMPTABLE » : UNIVERSELLE FAUSSE,
vraie pour 2 des 9 (dérivée sous r11 qui a ajouté les 4 mesures de pane, et sous r16 qui a
fait passer `openedAtMs` dans la famille — 20 lignes de justification, la phrase intacte).
Elle est la justification AFFICHÉE du fait que refuser les mesurés à la porte classée est
inoffensif ; l'inférence dangereuse est l'inverse (« un mesuré a forcément une route
rejouable »), qui fait paraître SÛR un reclassement de `queueDepth` — **l'erreur r16 à
l'envers**. Le test répétait l'universelle puis énumérait ses 2 instances satisfaisantes
(classe r21) ; il ÉNUMÈRE désormais TOUS les mesurés, orphelins DÉCLARÉS, et le
reclassement de `queueDepth` est TUÉ. [F2] un bloc de doc « hors-contrat vaut PRIVILÉGIÉ »
empilé au-dessus de `provablyPrivileged`, dont la polarité est l'INVERSE — sur LA polarité
qui a coûté r6 PUIS r7 ; le croire fait conclure qu'une app inclassable est EXEMPTÉE d'un
KillSwitch (fail-ouvert) et invite au « nettoyage » qui rouvre r7 verbatim. [F3] « 56 tuées,
LA SEULE survivante » : phrase restée au singulier pendant que la liste grossissait, et un
balayage frais trouve TROIS gardes de finitude survivantes là où une était inscrite.
**Doctrine : une revendication fausse coûte cher MÊME quand le code est juste — c'est
ainsi que r16 a survécu quinze rounds. Les superlatifs (« le SEUL », « jamais », « aucun
chemin », « exhaustif », « équivalent ») dérivent sous les correctifs suivants.**
r23 (47, tests seuls) — **BALAYAGE DE MUTATION FRAIS.** Le précédent datait de **r4** et
comptait 61 gardes ; dix-huit rounds et une douzaine de correctifs plus tard, aucune des
gardes ajoutées depuis n'avait été balayée COMME CLASSE. Frais : **257 gardes sur 197
sites, 265 mutants — 191 tuées, 74 survivantes** → 23 prouvées équivalentes et **51 mutants
sur 47 gardes = de purs TROUS DE TEST**. Score réel 72 %, l'en-tête laissait entendre 92 %.
Le CODE était correct sur les 47 (vérifié par exécution avant d'écrire une ligne) : ce sont
des trous de TEST — et un trou de test est ce PAR QUOI un défaut revient. Les 47 comblés en
7 tests groupés ; échantillon de 13 mutants couvrant chaque classe, **13/13 tués**.
À noter : le `connId` non-string remis à un collaborateur COERCITIF montrait que **le
try/catch de r14 MASQUAIT la garde de r13** (les hostiles de r13 se résolvaient tous à null
ou jetaient) — la forme r21 encore. Et mon premier jet laissait un mutant vivant parce que
mon test visait une cible PRIVILÉGIÉE : l'anti-boucle refusait de toute façon, la garde de
forme n'était jamais exercée. **Un test doit ISOLER la garde qu'il prétend tuer.**
**DIXIÈME veine fermée par outillage** : le balayage de mutation est désormais REFAIT sur
le code courant, et son décompte gravé en tête des DEUX suites.
r24 — **CLEAN**, sur un angle NEUF : le test **MÉTAMORPHIQUE** (paires de runs reliées par
une transformation que le spec dit sans signification, + lois de CONSERVATION sur des runs
entiers). Les huit angles précédents évaluent tous UNE exécution contre une valeur attendue
qu'il fallait connaître d'avance ; une relation métamorphique n'exige d'oracle NI POUR L'UN
NI POUR L'AUTRE run — elle couvre donc exactement la région où « la bonne réponse » n'a
jamais été écrite. 19 relations exercées : décalage d'origine d'horloge, renommage bijectif
des identifiants, pureté des peeks, découpe/fusion d'un transit, `user ≡ host`,
indépendance à l'ordre, idempotence de `buildSnapshot`, **un refus est un no-op** (15 causes),
cycles de réversibilité (9 000), **le plan de DONNÉES ne peut pas bouger le plan de
CONTRÔLE**, invariance d'échelle, conservation (200 000 runs, 23 M octets accordés, 0
création), fermeture comptable de l'anneau, liste blanche comme relation, accord des 12
portes sur les 25 chemins. Sensibilité PROUVÉE : 11 mutants réintroduisant les défauts
historiques (r4, r16, r19, r21), tous tués — la loi de conservation tue le mutant de
throttle 26 833 fois.
⚠ Le relecteur a détecté et corrigé TROIS de ses propres sondes défectueuses (une relation
qui ne détectait rien faute de matière ; une comparaison ponctuelle de deux runs
CONSOMMATEURS, confondue parce que l'horodatage d'un commit est lui-même de l'état ; une
cadence de rebut qui réalignait par hasard le treillis de décimation). **Une sonde qui ne
tue rien ne prouve rien.**
**Leçon N14 :** SEPT de mes propres corrections se sont révélées des demi-mesures au
round suivant (marque Symbol r2 récupérable par réflexion ; réserve r2 protégeant l'écriture
mais pas l'écrit ; routage r3 de 7 tables sur 8 ; intersection r4 corrigeant le 2ᵉ armement
mais pas le 1ᵉʳ). Vérifier une garde par EXÉCUTION, jamais par la plausibilité de son
commentaire — et, après CHAQUE correctif, re-jouer la sonde qui démontrait le défaut ET
chercher les SIBLINGS du site corrigé (reliquat pausedApps r4, et surtout r7 : j'avais
changé `killed()` sans changer le calcul du PÉRIMÈTRE, donc simplement inversé le sens de
la contradiction). Corollaire méthodologique gagné en r6 : **avant tout balayage de
mutation, VÉRIFIER QUE LA BASE EST VERTE** — un test rouge fait passer chaque mutant pour
tué et rend le balayage entier sans valeur.
⚠ MERGE game-draft : le GO du 07-18 a été INTERROMPU par l'owner AVANT toute exécution —
RIEN mergé/poussé ; AUCUN merge/push sans NOUVEAU GO ; JAMAIS npm run deploy.
Invariant de reprise : gates = `npm run test:flux` 1912/1906/0 fail/6 skip · tsc 0 ·
layers 627 DAG.**

**HISTORIQUE N13 (r1→r13 — SCELLÉ ; NE PAS re-litiger) :**
- **r1** `a7d40476b` (5) : [MEDIUM] strip de redirection DOMAINE→**ORIGINE** (un downgrade
  https→http ou un saut de port sur le même hôte gardait le porteur) + garde de forme
  `isOrigin` (un domaine nu échoue BRUYAMMENT) ; position `{var}` re-gardée par **machine
  d'états** mirror N7 (clé de query et fragment passaient) + noms **Niveau-1** stricts ;
  cap URL **incrémental** (var répétée ⇒ ~1,4 Mo transitoire) ; **amendement post-sceau
  N12** `grant.coverage` : garde `isStr` sur la réf de désignation AVANT le `!==` (un forgé
  sans réf « couvrait » par `undefined===undefined`) ; trous de test TierB/dup-vars/scale.
- **r2** `2c5fe7c2e` (1) : gate A11 de **VALEUR** `|unscaled| ≤ i128` avant `toStringDec`
  (un Dec forgé à scale valide mais bigint à N chiffres était stringifié = transitoire non
  borné ; le string, lui, était cappé AVANT encodage). Mirror de `guard` (decimal.ts).
- **r3** `7c7f470fc` (3, test-only) : `toOrigin` seul malformé ; garde `isStr` TierB de
  `resolveAuth` (le twin du trou F4) ; **bornes exactes-au-cap côté SUCCÈS** (le cap A12
  est deux-faces).
- **r4 CLEAN** (380-row coverage⟺resolveAuth, 30k-template differential vs N7, 4,7k noms,
  20k pctEncode, totalité 24k). Auto-réfutés : champ `precision`, cap `FollowAll.max`,
  `String(num)` -0/1e21, champ décl forgé inutilisé.
- **r5** `f79b328a4` (3) : [MEDIUM] `URL_KEY_LEN` 256→**CAPS.URL_LEN** — N7 exige que le
  champ `url` soit le TEMPLATE ABSOLU (toute clé symbolique échoue « url non absolue ») et
  le scelle en 1..4096 : une spec sceau-légale de 280 chars était IRRÉSOLVABLE ⇒ N15 aurait
  dû inventer une politique ; + bornes `time=0` et `VARNAME_LEN=128` épinglées.
- **r6** `9410c84b6` (3) : [MEDIUM] le strip est **MONOTONE sur la chaîne** — `keepInjection`
  se décidait par hop sans mémoire : trusted→evil (strip) puis evil→evil **ré-attachait** le
  porteur sur l'origine intruse. 5ᵉ paramètre `injectionLive` (état de chaîne explicite
  comme `hops` ; non-booléen ⇒ fail-closed), loi = `injectionLive ∧ follow ∧ même-origine` ;
  + 2 transitions du mirror et la face exacte du cap incrémental épinglées.
- **r7** `d671cc2a6` (5) : [MEDIUM] la loi PHARE « même MODE, même RÉF » n'avait **aucune
  couverture indépendante** (toute réf divergente était AUSSI hors coffre ⇒ la garde du
  coffre masquait celle du plafond ; supprimer les 2 gardes laissait la suite verte) —
  épinglée avec un coffre d'appareil à DEUX clés attestées ; [MEDIUM] **plafond DUR
  `REDIRECT_HOPS_MAX=32`** toutes-politiques (FollowSameOrigin, le DÉFAUT §6.2, ignorait
  `hops` : « 302 → lui-même » bouclait à l'infini) ; `FollowAll.max` re-garde les DEUX
  moitiés du domaine scellé N7 (1e9 était suivi) ; **`Poll` → 'request'** (GET conditionnel
  ré-émis par tick : 'handshake' laissait les cycles 2..N nus) ; oracle `hasOwn` lisant la
  RAISON sur un prototype PORTEUR (le mutant `hasOwn→in` survivait).
- **r8** `03274bf8d` (3, test-only) : pctEncode n'était épinglé que par ÉCHANTILLONS — 20
  octets imprimables non classés dont « # » et « ? » (un mutant les laissant nus faisait
  passer la fin de l'url en FRAGMENT) ⇒ classification EXHAUSTIVE des 128 octets ; la moitié
  `seen` de la bijection ; le succès de `num` (trunc/abs survivaient sur l'unique entier 500).
- **r9** `3004e9211` (5) : [MEDIUM] deux commentaires déclaraient la bijection « les deux
  sens » alors que le sens DÉCLARATION→template n'existait pas — un champ déclaré sans site
  `{var}` était escamoté EN SILENCE (et le template vient de l'ALLOWLIST hôte, pas de la
  spec scellée) ; le disjoint `!hasOwn(d,k)` était PROUVÉ mort ⇒ retiré, deux boucles UNE
  PAR SENS ; + doctrine N4 hasOwn sur `d`/`v`, face vide d'isStr, gate `isDec`.
- **r10** `bc463b8a1` (3, test-only) : 3e site hasOwn (la boucle valeurs→déclaration décide
  SEULE quand le template n'a pas de site) ; transition QueryKey→QueryKey ; face `hops < 0`.
- **r11** `84c7bbccf` (3 + BALAYAGE) : 4e classe varchar (le SOULIGNÉ — `{api_key}` scellé
  légal devenait irrésolvable) ; face isInteger du scale (un NaN sortait « .42 » sur le fil)
  et de `FollowAll.max` (un NaN rendait le plafond de politique inerte). Puis **balayage
  systématique des 48 gardes** : 14 survivantes ⇒ 10 vrais trous (dont DEUX ruptures de
  TOTALITÉ : coffre absent et origine non-string JETAIENT sous mutant ; décl/valeurs
  scalaires ACCEPTÉES sur un template sans `{var}` ; « { » non fermé = boucle infinie ;
  valeur `string` TABLEAU coercée par TextEncoder), 4 survivantes PROUVÉES équivalentes
  (preuves gravées en tête de auth.test.mjs — ne pas les re-reporter).
- **r12 + r13 CLEAN** consécutives ⇒ **SCEAU**. r13 (vérification indépendante) : 383 272
  templates en différentiel vs N7 ⇒ 0 divergence ; produit complet trust×désignation scellés
  ⇒ 0 cas où `grant.coverage` couvre là où `resolveAuth` refuse (le sens DANGEREUX) ; tous
  les oracles littéraux recalculés ; pctEncode vs référence sur 60 000 chaînes ⇒ 0 écart ;
  80 000 expansions ⇒ le squelette de délimiteurs de la sortie = celui du template ; ~10⁴
  appels hostiles ⇒ 0 throw.
- **Doctrine N13 acquise** : (a) un oracle `assert.ok('err' in r)` est FAIBLE dès que deux
  lois peuvent produire l'err — lire la raison, ou construire le cas où UNE SEULE s'applique
  (le trou r7-MEDIUM-1 a survécu 6 rounds pour ça) ; (b) tout cap repris d'un module scellé
  doit l'être des DEUX bords (r5/r7) ; (c) une décision par-hop sur une CHAÎNE doit porter
  son état explicitement — sinon le driver a le droit d'être correct ET de fuir (r6) ; (d) un
  commentaire qui énonce une LOI est du code : r9 a trouvé un MEDIUM en vérifiant chaque
  phrase d'en-tête contre le code ; (e) **quand une veine de trous de test s'égoutte round
  après round, la FERMER par un balayage systématique** (muter chaque garde, trier
  survivants réels vs équivalents, GRAVER les preuves d'équivalence) plutôt que d'attendre
  qu'un round la retrouve — r11 a converti 4 rounds probables en un seul.

**REPRENDRE (session fraîche) :**
1. Relire ce doc EN ENTIER + la ligne N10 SCELLÉE du scoreboard (historique r1-r15).
2. `cd <worktree>/m0trading-flux-net` (node_modules local — NE PAS re-symlinker).
3. Gates baseline : `npm run test:flux` **1846/1840/0 fail/6 skip** · tsc **0** · layers
   **625 DAG**.
4. **N14** (`net/telemetry.ts` + `net/govern.ts`) : ultrathink le design en tête de module,
   implémenter host-side, tests d'arêtes/coins/matrice, puis 2 CLEAN FRAÎCHES consécutives.
   Chaque revue liste les rounds payés en « ne pas re-reporter » et exige un ANGLE neuf ;
   tout finding ⇒ appliquer + mutation-tuer + re-gates + commit + MAJ handoff, streak à 0.
   Le harnais de balayage de mutation (doctrine (e)) est à re-monter dès que la veine des
   trous de test s'égoutte. Puis N15, N16.
5. Revues OPUS séquentielles (jamais parallèles), fable pilote ; mutation-vérifier chaque
   fix ; jamais re-litiger un sceau (sauf finding aval prouvé) ; commits pathspec explicite ;
   PLUS de merge/push sans NOUVEAU GO owner ; JAMAIS deploy.

### DESIGN N7 (SCELLÉ — implémenté) — pour référence
`net/spec.ts` : miroir HOST-FORM INERTE du `record NetSpec` (§2.3). 3 livrables purs/totaux/
déterministes : (1) `buildNetSpec(input) → {ok:NetSpecDesc}|{err:[raisons]}` TOTAL — caps
assainis fail-closed, tout discriminant clos vérifié, atteste codec↔schema via `validateWireSchema`
SCELLÉ N3 (bord gardé : kind présent + complexité bornée AVANT l'appel), scanner de template
d'url A12 no-regex confinant les `{var}` RFC 6570 L1 aux positions QUERY/VALEUR (⇒ autorité
littérale ⇒ pas de forge) + bijection {var}⟺params ; (2) `reconcileSpec(old,new)` diff Elm à
connKey constant (SSOT `LEAF_TABLE` + walk transport, asymétrie Ws.subscribe AJOUT=hot/RETRAIT=
reopen, précédence Reopen>Hot) ; (3) `reconcileSet` diff d'abonnements keyé (start/stop/update,
clés triées I7). Totalité INCONDITIONNELLE sur objet-plat via DOUBLE budget profondeur+VISITES
(`schemaTooComplex` au build, `deepEq` au reconcile — un DAG partagé « diamant » 2^d chemins est
borné) ; `show()` total.

**Amendement post-sceau a1 (owner-délégué 2026-07-17, « ultrathink SOTA » — vérif adverse
pliée dans N8-r1) : les 2 items ⚠ RÉSOLUS.**
(1) **Feuilles spec-silencieuses** — principe raffiné : *Hot = politique host-side d'actions
FUTURES sans état accumulé ; Reopen = identité de connexion (transport/décodeur/destination/
charge de requête/négocié-au-handshake)*. `reconnect`/`maxBarsPerRequest`→Hot (confirmés) ;
`Poll.dedupBy` (anneau de dédup host re-clé = état accumulé périmé)/`Poll.kind` (décodeur)
→Reopen (confirmés) ; **`idempotencyKey` CORRIGÉ Reopen→Hot** : en-tête de retry-dedup
PAR-REQUÊTE (§2.3, one-shot/mutation), INERTE sur tout type réconcilié persistant (un stream
ne porte aucun Idempotency-Key) ; sous paginate il ne régit que les requêtes FUTURES (contrat :
N11 LATCHE la clé par requête EN VOL, comme l'URL) ; Reopen = drop OBSERVABLE d'une connexion
vive pour un champ à effet live nul (jumeau de retry/pace, PAS de Http.* — l'identité de charge
est range/method/body, pas l'en-tête de dédup). LEAF_TABLE 9 reopen / 9 hot, mutation-vérifié.
(2) **Kinds à partage de références** — RÉSOLU PAR PREUVE SOURCE : l'élaborateur partage DÉJÀ
par référence (infer.ts:791 `expandNamed` renvoie le Kind CACHÉ pour un record nommé ; variants
idem :782 ; singletons de feuille NUM/STRING/…) — PAS de hash-consing, donc tout partage réel
est MÊME-RÉFÉRENCE. Marges mesurées : schéma nommé réaliste (prof. 6, doublement partagé)
scelle en 0,3 ms ; diamants binaires pleins scellent jusqu'à prof. 13, rejetés ≥ 14 (≈ 64× la
marge au-dessus de tout schéma de fil réel ; Csv/Tsv/Url/XmlFeed sont PLATS par gate). La
borne N7 reste TELLE QUELLE (elle protège les consommateurs SCELLÉS validateWireSchema N3 +
kindEq N1, qui marchent sans mémo — la relâcher rouvrirait le hang chez eux). Fix futur lang
identifié : `if (a === b) return true` (réflexivité, 1 ligne prouvable) dans kindEq collapse
TOUT cas réel en O(nœuds distincts) — à faire dans kinds.ts SEULEMENT sur trigger prouvé
(N1 scellé + churn flux-compute concurrent l'interdisent aujourd'hui).

**Doctrine (N3 : 30 findings/10 rounds ; N4 : 10 findings/8 rounds — à REPRENDRE en N5+) :**
contenu DÉLIMITÉ pourri → na + diag (la trame survit) ; STRUCTUREL/câblage/required →
DecodeError ; TOUT paramètre de kind consommé comme borne de fil ASSAINI (hash
`validateWireSchema` + compile mort-sûr) ; symétrie encode/décode r5-F2 GÉNÉRALISÉE PAR N4 :
l'encode n'émet JAMAIS des octets que le même schéma re-décode en MOINS/AUTRE silencieusement
— chasser la classe « émission zéro-octet » (N4 l'a fermée 4 fois : paire query vide, ligne
mono-colonne vide, table positionnelle vide, record 0-colonne) et l'inexprimable → encErr
fail-loud ; identités NON-TRONQUABLES (une borne de taille ne change JAMAIS une sémantique :
dot-removal AVANT caps — na fail-closed, jamais tronqué ; les DONNÉES suivent la troncature
A12) ; diags en position de FIL ; vues = marque Symbol `VIEW_BRAND` ; jamais l'accesseur
prototype (`__proto__` hash + defineProperty/hasOwn) ; decimal via parseDec+rescale (A11,
JAMAIS f64 — fast path ⇒ preuve DIFFÉRENTIELLE contre la routine épinglée ; pour N5 binaire :
les floats du fil sont des f64/f32 IEEE — un decimal cible passe par la ROUTE TEXTE du
littéral, jamais par le f64) ; totalité (0 throw) ; déterminisme (octets I7, sha256
cross-process) ; O(len) prouvé sur trames pathologiques.
**Un `const enum` TS ne passe pas `--experimental-strip-types` : objet `const … as const` + `type`.**

**Doctrine N7 (validateur/classifieur INERTE — à REPRENDRE en N8+ pour les modules host-form
non-codec) :** un validateur host-form (input dé-sérialisé/corrompu) est TOTAL des DEUX côtés —
jamais un throw ET jamais un scellage-malformé : (a) `isObj/isStr/isArr/tagOk` gardent CHAQUE
accès (input top-level compris) ; (b) CHAQUE discriminant clos (variant tag, enum-string) est
confronté à son set — fail-CLOSED, pas seulement les tags de tête ; (c) le bord d'une porte
SCELLÉE (validateWireSchema N3, kindEq N1) présuppose une structure COMPLÈTE — l'enrober
(try/catch) SANS dupliquer sa grammaire (anti-dérive), et BORNER sa complexité en amont ; (d)
totalité INCONDITIONNELLE sur objet-plat = DOUBLE budget PROFONDEUR (pile) + VISITES (temps —
un DAG « diamant » à partage de refs a 2^d chemins sans mémo) ; au-delà = fail-SAFE (« différent »
⇒ reopen, jamais un changement manqué) ; (e) messages via un stringifieur TOTAL (`String()`
throw sur prototype-nul) ; (f) SEUL hors-modèle : objet JS vivant à getter/Proxy piégé
(indéfendable sans envelopper chaque déréférence — documenté). Classifieur = UNE table SSOT
(pas de prédicat de feuille recalculé qui dérive). Réconciliation déterministe = clés TRIÉES.
