// src/flux/net/framing.ts — N2 flux-net : le CADRAGE, couche séparée composable (§4.3/§4.4).
//
// Un frame-codec transforme un flux d'octets (chunks du transport) en flux de TRAMES —
// des vues zéro-copie générationnées (bytes.ts) — que le value-codec (N3+) décodera.
// Périmètre v1 EXACT de la spec : `Whole` (une trame = tout le corps, HTTP one-shot),
// `Lines` (NDJSON / SSE `data:`), `WsFrames` (trames WebSocket natives, défragmentées par
// l'hôte). `LenPrefixed`/`Chunked` suivent leurs protocoles (spec §4.4 : later, PAS v1).
//
// Contrats load-bearing (§4.2 « décodage à cheval », amendement 16, §5.3) :
//  • CARRY BORNÉ — le préfixe incomplet est l'état d'un scan sur un tampon de cap DÉCLARÉ ;
//    une trame qui dépasse le cap = erreur DE TRAME (comptée, la connexion continue) +
//    RESYNC à la frontière suivante — jamais un tampon qui enfle, jamais un throw.
//  • UNE COPIE SEULEMENT POUR LES À-CHEVAL — une trame entièrement contenue dans le chunk
//    courant est émise comme vue DANS le chunk (zéro copie) ; seule une trame à cheval
//    transite par le carry (une copie, bornée).
//  • DÉTERMINISME DE DÉCOUPE — la suite de TRAMES émise est IDENTIQUE quel que soit le
//    découpage en chunks (matrice exhaustive de points de coupe). Portée par framer
//    (N2-r1 F1) : Lines la tient TRAMES + ERREURS + comptes ; Whole la tient sur les
//    trames et la PRÉSENCE d'erreur, mais le compte `dropped` d'un overflow Whole est la
//    borne inférieure CONNUE À LA DÉTECTION (split-dépendante par nature : on signale TÔT
//    pour que le driver AVORTE le transfert — attendre le flush pour un compte exact
//    laisserait un corps non borné continuer à streamer).
//  • GÉNÉRATIONS — chaque push() OU flush() actif ouvre un tick : les vues du tick
//    précédent MEURENT (bytes.ts isFresh) ; le consommateur promeut ce qui doit survivre
//    avant le push/flush suivant. C'est « l'arène est réinitialisée » §4.2, vérifiable.
//
// Erreurs par-trame, jamais fatales (§2.2 « DecodeError est par-frame » — ici sa sœur de
// cadrage) : { code: 'FrameOverflow', dropped } — la trame fautive est sautée et comptée,
// le flux continue (une erreur de DONNÉE n'abat jamais la connexion).

import { type ByteView, type GenSource, emitView } from './bytes.ts';

export type FrameEvent =
  | { t: 'frame'; view: ByteView }
  // `dropped` (octets de la trame fautive, hors séparateurs) — sémantique PAR FRAMER :
  //   Lines    = longueur RAW totale de la ligne jetée (\r inclus, \n exclu) — split-invariant.
  //   WsFrames = longueur exacte de la trame refusée — split-invariant (trames atomiques).
  //   Whole    = octets reçus AU MOMENT du dépassement (borne inférieure, split-dépendante) ;
  //              le contrat driver (N15) est d'AVORTER sur err — les push suivants sont
  //              avalés sans compte (le corps est déjà condamné, la mémoire reste bornée).
  | { t: 'err'; code: 'FrameOverflow'; dropped: number };

export interface Framer extends GenSource {
  /** Un chunk du transport = un tick : les vues émises au push PRÉCÉDENT meurent ici. */
  push(chunk: Uint8Array): FrameEvent[];
  /** Fin de flux (corps HTTP complet, socket close propre). Idempotent. */
  flush(): FrameEvent[];
}

/** Plafond dur anti-DoS du moteur (indépendant des budgets §7.1 — le plancher de sûreté
 * même sans gouvernance) : aucun cap de trame déclaré ne peut le dépasser. */
export const HARD_FRAME_CAP = 64 * 1024 * 1024; // 64 MiB

const clampCap = (cap: number): number =>
  Number.isNaN(cap) || cap < 1 ? 1 // fail-closed sur l'insensé
    : cap > HARD_FRAME_CAP ? HARD_FRAME_CAP // +∞ et tout excès → plafond dur
      : Math.floor(cap);

// ── Lines — séparateur \n, un \r terminal retiré (NDJSON ; SSE praticable) ──────────────
//
// Le cap se mesure sur la ligne RAW (\r final INCLUS, \n exclu) — uniforme in-chunk et
// à-cheval (déterminisme de découpe) ; en CRLF la charge utile max est donc cap−1.
// Émet TOUTES les lignes, y compris vides (une ligne vide est SIGNIFIANTE en SSE — le
// délimiteur d'événement ; NDJSON les ignore en aval, au stage decode). La ligne finale
// non terminée est émise à flush() (sémantique tail : un producteur qui ferme sans \n
// final a bien émis sa dernière ligne). Oversize : la ligne fautive est jetée EN ENTIER
// (drop-mode jusqu'au \n suivant), UNE erreur émise, resync à la frontière — le carry ne
// dépasse jamais cap octets.

class LinesFramer implements Framer {
  gen = 0;
  private readonly cap: number;
  private carry: Uint8Array;
  private carryLen = 0;
  private carryLoaned = false; // une trame de CE tick pointe dans carry — ne pas le réécrire avant le tick suivant
  private dropping = 0; // >0 : octets jetés de la ligne oversized courante (jusqu'au \n)
  private done = false;
  constructor(cap: number) {
    this.cap = clampCap(cap);
    this.carry = new Uint8Array(Math.min(this.cap, 64 * 1024)); // croît à la demande, ≤ cap
  }
  private ensure(n: number): void {
    // ALIASING (attrapé par la matrice de coupes N2) : si une trame émise CE push vit dans
    // carry, écrire la nouvelle queue dedans corromprait sa vue AVANT la fin du tick — on
    // prend alors un tampon FRAIS (l'ancien reste possédé par les vues du tick ; il meurt
    // avec elles au push suivant). Une alloc par push-à-straddler au pire — le fast path
    // (aucun à-cheval) reste zéro-alloc.
    if (this.carryLoaned) {
      const next = new Uint8Array(Math.min(this.cap, Math.max(n, 64 * 1024)));
      next.set(this.carry.subarray(0, this.carryLen)); // carryLen==0 après un prêt (assemblage l'a vidé)
      this.carry = next;
      this.carryLoaned = false;
      return;
    }
    if (n <= this.carry.length) return;
    const next = new Uint8Array(Math.min(this.cap, Math.max(n, this.carry.length * 2)));
    next.set(this.carry.subarray(0, this.carryLen));
    this.carry = next;
  }
  push(chunk: Uint8Array): FrameEvent[] {
    if (this.done) return [];
    this.gen++;
    this.carryLoaned = false; // les vues du tick précédent sont mortes — le prêt expire
    const out: FrameEvent[] = [];
    let from = 0; // début de la ligne courante DANS le chunk
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] !== 0x0a) continue;
      if (this.dropping > 0) {
        // fin de la ligne oversized : compte [from, i) + le \n absorbé, émet L'erreur, resync
        out.push({ t: 'err', code: 'FrameOverflow', dropped: this.dropping + (i - from) });
        this.dropping = 0;
      } else if (this.carryLen > 0) {
        // ligne à cheval : assemble carry + [from, i) — la SEULE copie du chemin
        const tail = i - from;
        if (this.carryLen + tail > this.cap) {
          out.push({ t: 'err', code: 'FrameOverflow', dropped: this.carryLen + tail });
        } else {
          this.ensure(this.carryLen + tail);
          this.carry.set(chunk.subarray(from, i), this.carryLen);
          out.push({ t: 'frame', view: this.trimCr(emitView(this, this.carry, 0, this.carryLen + tail)) });
          this.carryLoaned = true; // la vue émise VIT dans carry jusqu'à la fin du tick
        }
        this.carryLen = 0;
      } else if (i - from > this.cap) {
        // ligne oversized ENTIÈREMENT dans le chunk — le cap se contrôle ici aussi (pas
        // seulement sur les à-cheval) : sans cette branche, une ligne > cap arrivée d'un
        // bloc passait sans erreur — le tampon borné ne bornait que les à-cheval.
        out.push({ t: 'err', code: 'FrameOverflow', dropped: i - from });
      } else {
        out.push({ t: 'frame', view: this.trimCr(emitView(this, chunk, from, i - from)) }); // zéro-copie
      }
      from = i + 1;
    }
    // queue du chunk sans \n : rejoint le carry (borné) ou le drop-mode
    const tail = chunk.length - from;
    if (this.dropping > 0) {
      this.dropping += tail;
    } else if (tail > 0) {
      if (this.carryLen + tail > this.cap) {
        this.dropping = this.carryLen + tail; // la ligne courante ne PEUT plus tenir : drop jusqu'au \n
        this.carryLen = 0;
      } else {
        this.ensure(this.carryLen + tail);
        this.carry.set(chunk.subarray(from), this.carryLen);
        this.carryLen += tail;
      }
    }
    return out;
  }
  flush(): FrameEvent[] {
    if (this.done) return [];
    this.done = true;
    this.gen++;
    if (this.dropping > 0) {
      const d = this.dropping;
      this.dropping = 0;
      this.carryLen = 0;
      return [{ t: 'err', code: 'FrameOverflow', dropped: d }];
    }
    if (this.carryLen === 0) return [];
    const n = this.carryLen;
    this.carryLen = 0;
    // queue non terminée : émise, \r final trimé comme toute ligne (précédent Go ScanLines) —
    // split-invariant (la queue est la même quelle que soit la découpe).
    return [{ t: 'frame', view: this.trimCr(emitView(this, this.carry, 0, n)) }];
  }
  private trimCr(v: ByteView): ByteView {
    return v.len > 0 && v.buf[v.off + v.len - 1] === 0x0d ? { ...v, len: v.len - 1 } : v;
  }
}

// ── Whole — une trame = tout le corps (HTTP one-shot, §4.3 « cas dégénéré unifiant ») ────
//
// Accumule borné ; flush() émet LA trame (possiblement vide — un 204 est un corps vide
// légal, le codec aval en décide). Fast-path : corps arrivé en UN chunk ⇒ vue zéro-copie
// dans ce chunk (le cas REST petit-corps dominant). Overflow : UNE erreur à l'instant du
// dépassement (octets comptés = corps entier reçu), flush() n'émet rien.

class WholeFramer implements Framer {
  gen = 0;
  private readonly cap: number;
  private parts: Uint8Array[] = []; // chunks retenus jusqu'au flush (≤ cap octets au total)
  private total = 0;
  private overflowed = false;
  private done = false;
  constructor(cap: number) { this.cap = clampCap(cap); }
  push(chunk: Uint8Array): FrameEvent[] {
    if (this.done) return [];
    this.gen++;
    this.total += chunk.length;
    if (this.overflowed) return [];
    if (this.total > this.cap) {
      this.overflowed = true; // l'erreur s'émet ICI, une fois — flush() restera muet
      this.parts = [];
      return [{ t: 'err', code: 'FrameOverflow', dropped: this.total }];
    }
    if (chunk.length > 0) this.parts.push(chunk); // Whole retient : le corps N'EST complet qu'au flush
    return [];
  }
  flush(): FrameEvent[] {
    if (this.done) return [];
    this.done = true;
    this.gen++;
    if (this.overflowed) return []; // déjà signalé au push du dépassement
    if (this.parts.length === 1) {
      const only = this.parts[0]; // fast-path zéro-copie : un seul chunk = le corps
      this.parts = [];
      return [{ t: 'frame', view: emitView(this, only, 0, only.length) }];
    }
    const body = new Uint8Array(this.total > 0 ? this.total : 0);
    let o = 0;
    for (const p of this.parts) { body.set(p, o); o += p.length; }
    this.parts = [];
    return [{ t: 'frame', view: emitView(this, body, 0, body.length) }];
  }
}

// NOTE Whole/gen : les chunks retenus appartiennent au TRANSPORT ; la vue finale (flush)
// est du tick de flush. Un transport qui recycle ses buffers doit pousser des copies —
// c'est le contrat driver (N15), documenté ici car invisible au type. Rétention par-
// référence (r2, mesuré) : « ≤ cap » compte les OCTETS, pas le tas — 200k chunks d'1 octet
// coûtent ~×240 en en-têtes d'objets ; le driver N15 doit coalescer ses lectures (chunks
// ≥ ~4 Ko) — jamais un push par-octet sous trickle adversarial.

// ── WsFrames — trames natives WebSocket, défragmentées par la plateforme (§4.4) ─────────
//
// push(chunk) = UNE trame complète (l'API WS livre message-par-message) : pass-through
// zéro-copie + contrôle de cap (« trame ≤ cap WS host-imposé »). Une trame vide est légale
// (message WS vide). flush() : rien — les trames sont atomiques.

class WsFramesFramer implements Framer {
  gen = 0;
  private readonly cap: number;
  private done = false;
  constructor(cap: number) { this.cap = clampCap(cap); }
  push(chunk: Uint8Array): FrameEvent[] {
    if (this.done) return [];
    this.gen++;
    if (chunk.length > this.cap) return [{ t: 'err', code: 'FrameOverflow', dropped: chunk.length }];
    return [{ t: 'frame', view: emitView(this, chunk, 0, chunk.length) }];
  }
  flush(): FrameEvent[] {
    if (this.done) return [];
    this.done = true;
    this.gen++;
    return [];
  }
}

// ── catalogue v1 (set CLOS — l'élargir = une entrée nommée + golden, jamais un moteur) ──

export type FramingKind = 'Whole' | 'Lines' | 'WsFrames';

export function makeFramer(kind: FramingKind, cap: number): Framer {
  switch (kind) {
    case 'Whole': return new WholeFramer(cap);
    case 'Lines': return new LinesFramer(cap);
    case 'WsFrames': return new WsFramesFramer(cap);
  }
}
