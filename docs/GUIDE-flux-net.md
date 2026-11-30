# GUIDE — utiliser l'API réseau de Flux

> **Guide d'auteur** (apps du plan APP). La **spécification de conception** est dans [`DESIGN-flux-net.md`](DESIGN-flux-net.md) ; ce guide montre **comment s'en servir, comment ça marche, comment ça se configure**. Tout est **post-v1, additif** ; les exemples suivent la grammaire gelée (une seule flèche `->`, `match`, `record`/`variant`, `Cmd`/`Sub`).

## 1. Le modèle mental — DÉCLARER, l'hôte PILOTE, RECEVOIR

Tu ne manipules **jamais** une socket, un `await` ni un callback. Tu **déclares** une connexion (une valeur `NetSpec`, le plus souvent via un preset), l'**hôte** la pilote (ouvre le fd, pompe la socket, décode en arène, reconnecte, contre-presse), et chaque résultat te revient comme un **`msg`** typé que tu traites par `match` dans `update`.

```
  DÉCLARER ───────────────▶  l'HÔTE PILOTE ───────────────▶  RECEVOIR
  un NetSpec / un preset      ouvre · pompe · décode           chaque frame = un msg
  dans subs(m) ou un Cmd      reconnecte · contre-presse       → match dans update (pur)
```

Trois conséquences :
- **`update` reste pur, total, rejouable** — le non-déterminisme du réseau entre **journalisé en `msg`** ; rejouer la trace `[msg]` reconstruit le Model bit-à-bit.
- **Tout est borné** — chaque tampon/fenêtre a un cardinal const ; pas de fuite mémoire possible.
- **Un flux réseau EST un flux** — il se compose avec les mêmes combinateurs que tout flux Flux (`map`/`scan`/`window`/`dedup`/`bars`), et peut même devenir une **série de chart** (§3e, §5).

## 2. Les cinq verbes — quand utiliser quoi

| Verbe | Pour | Rend |
|---|---|---|
| `request(spec, On)` | une requête **one-shot** (REST, RPC) | `Cmd` |
| `subscribe(spec, On)` | un **flux entrant** (SSE, WS-sub, RSS, feed) | `Sub` |
| `connect(spec, On)` | un **canal bidirectionnel** (WS, WebTransport) + un `sink` | `Sub` |
| `datagrams(spec, On)` | des **datagrammes** WebTransport | `Sub` |
| `paginate(spec, On, next, maxPages)` | **tout récupérer**, page par page, borné | `Sub` |

Règle de poche : **fini → `request`** · **canal/flux → `subscribe`/`connect`** · **historique → `paginate`** · **devient un actif de chart → `.toSource`**. `On` est toujours le **constructeur de `msg`** par lequel le résultat te revient.

## 3. Recettes

### (a) Une requête — `request` (un `Cmd`)
La réponse revient comme `msg`, jamais une valeur de retour bloquante :
```
update(m, LoadPrice)   = { model: m, cmds: [ request(rest("api/price/btc") with { schema: Price }, GotPrice) ] }
update(m, GotPrice(r)) = match r {
  Data(p)   -> { model: m with { price: p.last }, cmds: [] }
  NetErr(_, reason) -> { model: m with { err: reason }, cmds: [] }
  _         -> { model: m, cmds: [] } }
```

### (b) Un flux live — `subscribe` (un `Sub`)
Un `Sub` présent dans `subs(m)` = « je veux cette connexion » ; retiré = **fermée** (l'hôte diffe par `connKey`). Chaque frame = un `msg` :
```
subs(m) = [ subscribe(ws("ex/trades") with { schema: Trade }, OnTrade) ]
update(m, OnTrade(f)) = match f {
  Data(t)   -> { model: m with { last: ringPush(m.last, t) }, cmds: [] }   // anneau borné (slotmap)
  NetErr(_, _) -> { model: m with { conn: Resuming }, cmds: [] }
  _         -> { model: m, cmds: [] } }
```
Reconnexion, heartbeat, contre-pression sont **dans le preset/`with`**, pas dans ton code.

### (c) Bidirectionnel — `connect` + `sink`
L'entrant est le `Sub` ; le sortant passe par `sink(connKey).send(...)` (un `Cmd` inerte, encodé par le même codec) :
```
subs(m) = [ connect(ws("chat") with { schema: ChatMsg }, OnMsg) ]
update(m, Send(txt)) = { model: m, cmds: [ sink("chat").send(Outgoing(txt)) ] }
update(m, OnMsg(f))   = match f { Data(c) -> { model: m with { log: ringPush(m.log, c) }, cmds: [] }
                                ; _        -> { model: m, cmds: [] } }
```
Le `sink` n'est valide que tant que le `connect` est dans `subs(m)` ; le retirer ferme le fd et invalide le handle (un `send` tardif surface `[ErrCapRevoked]` comme `msg`, jamais un crash).

### (d) Pagination — `paginate`
`next` décide s'il faut une page de plus ; `maxPages` est un **plafond dur** (jamais une boucle infinie, même si l'API renvoie un curseur à l'infini) :
```
subs(m) = [ paginate(rest("gh/issues") with { schema: Issue }, GotPage,
                     next: (p) -> if is_na(p.links.next) then Done else More(p.links.next),
                     maxPages: 20) ]
update(m, GotPage(f)) = match f { Data(pg) -> { model: m with { issues: insertAll(m.issues, pg.items) }, cmds: [] }
                                ; _        -> { model: m, cmds: [] } }
```
`next` rend toujours un `variant{ More(Cursor) | Done }` — il couvre cursor, offset, Link-header, token, `since`-token Matrix, etc.

### (e) Promouvoir un feed en actif de chart — `bars` + `toSource`
Le maillon qui fait d'un flux réseau **une série que les indicateurs consomment** (sans repaint), via la chaîne UFCS (`.`, jamais un opérateur pipe) :
```
subscribe(ws("binance:btcusdt") with { codec: Cbor, schema: Trade, back: Block }, OnTrade)
  .dedup(byId)            // coalescing borné
  .bars(tf("1m"))         // replie en barres 1 min (causal, n'émet qu'une barre CLÔTURÉE)
  .toSource("BTC")        // FRANCHIT le pare-feu → un actif d'ANALYSE
// ensuite, côté ANALYSE : ema(series("BTC").close, 20)  — byte-identique à un actif natif
```

## 4. Configurer

### Le cas commun = un preset, une ligne
Les presets encodent les choix sûrs (borné, reconnectant, garbage-less) :
```
rest("api/x")                  // GET JSON, retry sur 502/503/504, timeout 10s
post("api/x", body)            // POST JSON
ws("ex/feed")                  // WebSocket : backoff exponentiel + jitter, heartbeat 20s, back Latest(256)
sse("ex/events")               // Server-Sent Events
rss("blog/feed", interval: 300s)  // poll + dédup par id
rpc("eth-node")                // JSON-RPC (enveloppe au-dessus de POST)
wt("ex/book")                  // WebTransport (poolMax de sous-flux)
```
*Beauté :* `subscribe(rss("hn/frontpage", interval: 300s), OnItem)` est un agrégateur RSS borné complet.

### Surcharger : `with { … }` — le `NetSpec` complet
Tout champ se surcharge ; voici un flux entièrement configuré :
```
subscribe(ws("ex/trades") with {
  codec: Cbor, schema: Trade, framing: WsFrames,        // décodage : format + kind cible + cadrage
  auth: TierA("ex-key"),                                // clé non-custodiale, injectée par l'hôte
  reconnect: Backoff({ base: 500ms, max: 30s, factor: 2, jitter: 1, maxRetries: 8 }),
  heartbeat: 20s,                                        // résilience, déclarée
  back: Latest(500),                                     // contre-pression bornée
  accepts: (3..4)                                        // plage de versions const (métadonnée host-form, épinglée au hash)
}, OnTrade)
```
| Champ | Rôle |
|---|---|
| `codec` / `schema` | comment décoder (`Json`/`Cbor`/`XmlFeed`/`Protobuf`/…) et dans quel kind |
| `framing` | découpe du flux en messages (`Whole`/`Lines`/`WsFrames`/`LenPrefixed`/`Chunked`) |
| `auth` | `TierA(keyRef)` (clé non-custodiale) ou `TierB(oauthScope)` (handle OAuth) — l'hôte injecte, le script ne voit jamais le secret |
| `reconnect` / `heartbeat` / `timeout` / `retry` | la résilience, déclarée |
| `back` | la contre-pression (voir ci-dessous) |
| `accepts` | la fenêtre de versions de schéma tolérées |

### La contre-pression — obligatoire sur un flux chaud, toujours bornée
```
back: Latest(256)        // anneau : garde les 256 dernières (défaut feeds de prix)
back: DropOldest(1000)   // file bornée ; au plein, évince la plus ancienne
back: DropNewest(1000)   // file bornée ; au plein, refuse la nouvelle
back: Sample(tf("1m"))   // garde-le-dernier par tic tf (coalescing / barres déjà pré-agrégées)
back: Block              // pause-socket sous surcharge, JAMAIS de drop (requis pour un fold tick→OHLCV avant toSource)
```
Sans `back` explicite, un flux chaud prend `Latest` par défaut — **jamais** une fuite.

### L'auth — l'hôte injecte au point de sortie
- **Tier A** (`TierA("ex-key")`) — app first-party : une **clé non-custodiale** côté appareil, l'hôte la lit et signe/attache l'en-tête. Le script ne voit ni la clé ni l'en-tête. *(Multi-appareil : re-saisie par appareil en v1.)*
- **Tier B** (`TierB("read:trades")`) — app UGC/marché : flot **OAuth** mené par l'hôte, l'app n'obtient qu'un **handle de session opaque** ; jamais le jeton brut.

### Scope / profil / budget se configurent au MANIFESTE (pas dans le `NetSpec`)
Le `capabilities:` ne porte que des **CAPREF nus** (`namespace:verb`) ; le scope, le profil et le budget vivent dans le **`GrantNet` scellé au manifeste** (host-dérivé des `emit Cap`, inspectable avant install, §7.1) — le champ `auth` du `NetSpec`, lui, ne fait que **désigner** une clé/handle déjà allowlistée par le `trust` scellé (jamais le secret, jamais une autorité neuve, §7.2) :
```
capabilities: [ net:stream ]            // CAPREF nu — profil CANAL
// + GrantNet scellé au manifeste (host-dérivé) :
//   { scope: ["api.exchange.com"], profil: Stream, budget: { maxConns: 4, bytesPerSec: 1e6, msgPerSec: 5000 } }
```
Domaine **consenti** (allowlist CSP `connect-src`), **profil** (`net:fetch`/`net:stream`/`net:source`), **budget borné**. Une connexion hors-scope = `[ErrCapDenied]` **à la compilation** ; un dépassement de budget = `[ErrQuota]` livré comme `msg`.

## 5. Exemple complet — ajouter un actif de chart en Flux

Une app `net:source` qui transforme un flux d'exchange en **actif de chart** (backfill au scroll + live), via le **producteur** (un record de recettes pures) :

```
app btcFeed {
  capabilities: [ net:source ]                 // CAPREF nu ; scope+budget dans le GrantNet scellé au manifeste (§7.1) : { scope: ["api.binance.com"], profil: Source, budget: { maxConns: 2, bytesPerSec: 2e6 } }

  // — enregistrer le producteur d'actif via `contributes` (contribution de kind `source`) —
  contributes() = { source: {                  // un record literal type-checké contre le type AssetProducer (§7.3)
    meta:    { base: "BTC", quote: "USDT", venue: "binance", kind: Venue, id: "BTC", pinVenue: false, tickSize: 0.01d, priceDecimals: 2, calendar: Crypto247, resolutions: [tf("1m"), tf("1h")] },   // base/quote = le tag (BTC,USDT) — l'URL BTCUSDT@binance matche enfin ; id = clé de résolution ≠ tag
    history: (range) -> rest("klines?symbol=BTCUSDT&interval=1m") with { schema: Bar, maxBarsPerRequest: 1000 },
    live:    () -> subscribe(ws("ws/btcusdt@trade") with { schema: Trade, back: Block }, OnTrade),
    aggregate: na              // na ⇒ OHLCV standard ; une fonction = agrégation à seed (volume-bars…) — les TYPES Renko/range/P&F = un clock, pas l'aggregate
  } }
}
// dès lors, n'importe quel chart/indicateur consomme l'actif "BTC" — byte-identique au natif :
//   chartView("main", asset: "BTC")   ·   ema(series("BTC").close, 20)
```

Ce qui se passe, et **qui tient quoi** :
- **Scroll** → l'hôte voit le viewport, appelle `history(range_manquant)` (une `paginate` arrière), **cache-first**, décode via `codec`, préfixe les barres. Le warm-up des indicateurs se remplit déterministiquement (≠ repaint).
- **Live** → le `subscribe` livre des trades (`schema: Trade`) ; comme `aggregate: na`, l'hôte agrège les ticks en barres OHLCV (`bars(tf("1m"))`) ; les **barres à clock** (Renko/range/P&F) passent par `bars(renko(box))`… (lang §3.2.4), les **barres à seuil** (volume…) par le `aggregate` à seed (clôture au seuil) — il n'existe pas de ctor d'horloge `volume`. *(Si le `live` livre déjà des barres — `schema: Bar` —, l'hôte décode et remplace la barre courante, sans agrégation.)*
- **Chunks** → tu produis des **barres** ; l'hôte les range columnar et **chunk/décime au renderer** (LOD). Tu ne construis jamais un render-chunk.
- **Cache** → côté hôte (IndexedDB), cache-first ; une barre close étant immuable, l'historique caché est valide pour toujours.

## 6. Aide-mémoire

```
VERBES   request(Cmd) · subscribe/connect/datagrams/paginate(Sub)
PRESETS  rest · post · ws · sse · rss · jsonfeed · rpc · wt   (+ with { … } pour surcharger)
NETSPEC  url · protocol · codec · schema · framing · auth · reconnect · heartbeat · timeout · retry · back · accepts · maxBarsPerRequest
BACK     Latest(n) · DropOldest(n) · DropNewest(n) · Sample(clk) · Block
CODECS   Json · Cbor/MsgPack · XmlFeed · Protobuf · Form · Utf8 · Raw   (framings: Whole · Lines · WsFrames · LenPrefixed · Chunked)
AUTH     TierA(keyRef)  ·  TierB(oauthScope)            (l'hôte injecte, jamais le script)
CHART    .dedup(...).bars(tf("...")).toSource("KEY")  →  series("KEY").close
SÉCU     capabilities: [ net:fetch ] / [ net:stream ] / [ net:source ]   (CAPREF nu ; scope+budget = record GrantNet scellé au manifeste)
```

## 7. Pièges courants

- **Le réseau est APP, pas ANALYSE.** Un *pane* lit un feed ; un *indicateur* ne le peut **jamais** directement — il passe par `bars` + `toSource` (le seul franchissement du pare-feu, causal append-only).
- **Toujours `maxPages` sur `paginate`** (sinon `[ErrState]`) ; toujours un `back` sur un flux chaud (sinon `Latest` par défaut, jamais une fuite).
- **Pas de socket, pas d'`await`, pas de callback.** Tout entre/sort par `msg`/`Cmd` ; l'état de connexion est un `variant{…}` du Model piloté par `match` (pas des closures).
- **L'`url` est une clé allowlistée**, pas une URL libre — l'hôte la résout vers le domaine consenti ; tu ne forges aucune destination.
- **Navigateur pur (v1)** — joignable ssi le transport ∈ {http, ws, wt, sse} ; ce qui exige du TCP/UDP brut (FIX-classique, MQTT-over-TCP, webhooks entrants) est hors-périmètre tant qu'il n'y a pas de relais/hôte natif. Préfère systématiquement la **variante WS** (elle esquive CORS et donne le push client-initié).
