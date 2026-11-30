// usefulness.ts — le moteur d'UTILITÉ de motifs (Maranget, « Warnings for pattern matching »,
// JFP 2007) : l'autorité UNIQUE d'exhaustivité de `match` après la bascule F (tranche
// DESIGN-flux-syntax-refinements.md §3, ruling §3 du HANDOFF).
//
// Une seule question, totale : `usefulness(tys, rows, q)` — existe-t-il un vecteur de valeurs
// qui matche q et qu'AUCUNE ligne ne matche ? `null` = non (q est couvert) ; sinon un TÉMOIN.
// L'exhaustivité en découle : `usefulness(tys, rows, wilds(n)) === null`.
//
// L'ABSTRACTION EST FINIE, et c'est ce qui rend l'oracle énumératif possible (test-side) :
//   • variant  → ses constructeurs (monde CLOS, F1) ∪ {NA si maybe-na}
//   • scalaire → le pseudo-ctor PLAIN (« une valeur ordinaire ») ∪ {NA si maybe-na} — les
//     motifs ne discriminent PAS les scalaires entre eux tant que les littéraux sont différés
//     (Q5) ; PLAIN est donc TOUT l'espace plat, et l'abstraction est close. Q5 l'ouvrirait.
//   • record   → UN constructeur implicite (produit de champs). PAS de maybe-na propre : le
//     na ride PAR CHAMP dans le modèle bundle (D4), jamais sur le record entier.
//   • open     → bot/top : rien d'énumérable — signature JAMAIS complète ({NA si maybe-na}
//     y reste interrogeable : c'est la seule émission que l'inférence fait sur bot/top).
//
// Doctrines gravées (ruling §3) :
//   • NA est un pseudo-constructeur ORDINAIRE de Σ : `_`/liaison le matche (« na est une
//     valeur »), seul le motif `na` le discrimine. Aucune primitive « wild-sauf-na ».
//   • Une ligne de tag ÉTRANGER (nom hors Σ) ne couvre RIEN et n'apporte rien à la
//     complétude — l'équivalent matriciel du `covered.add(nom-étranger)` sans effet.
//   • Le témoin est DÉTERMINISTE : Σ s'itère en ordre de déclaration, NA en DERNIER (le
//     témoin « na » n'apparaît que si tout le reste est couvert) — corpus-stable.
//   • La vérité est celle de l'ESPACE DE VALEURS, jamais de l'algèbre libre : une question
//     dont une tête n'habite pas Σ (na sur non-maybe-na, tag étranger…) dénote l'ensemble
//     vide — couverte par VACUITÉ (`headInSig`). C'est ce qui rendra les questions de
//     redondance (WarnDeadArm, différé) vraies sans retouche.
//
// Les OR-motifs n'existent pas ici : l'appelant les déplie en lignes à la construction
// (une alternance = l'union de ses lignes, loi E). Les liaisons non plus : une liaison est
// un wild pour l'utilité (elle ne réfute rien).
//
// Posture perf : passage COMPILE-TIME (jamais un hot path de rendu) — allocation-conscious
// sans contorsion : atomes internés (WILD/NA/PLAIN, lignes 1-wild), vecteurs de wilds en
// cache, zéro closure dans la récursion, scan de têtes en une passe. La clarté et le
// déterminisme priment : [ErrTotalMatch] est un gate de TOTALITÉ (I7 / no-repaint / sandbox).

/** Descripteur d'espace de valeurs d'une COLONNE. L'appelant le construit (α : trivial depuis
 * le kind du scrutinee, charges en `open` jamais consultées ; β : Kind→ColTy récursif). */
export type ColTy =
  | { readonly k: 'variant'; readonly ctors: readonly CtorSig[]; readonly maybeNa: boolean }
  | { readonly k: 'scalar'; readonly maybeNa: boolean }
  | { readonly k: 'record'; readonly fields: readonly ColTy[] }
  | { readonly k: 'open'; readonly maybeNa: boolean };
export interface CtorSig { readonly name: string; readonly args: readonly ColTy[] }

/** Forme normale de motif — découplée de l'AST : liaisons effacées, or dépliés, champs de
 * record POSITIONNELS (alignés sur ColTy.fields, ordre de déclaration — la résolution de
 * noms est le métier de l'appelant). */
export type Pat =
  | { readonly p: 'wild' }
  | { readonly p: 'na' }
  | { readonly p: 'plain' }
  | { readonly p: 'ctor'; readonly name: string; readonly args: readonly Pat[] }
  | { readonly p: 'rec'; readonly fields: readonly Pat[] };

export const WILD: Pat = Object.freeze({ p: 'wild' });
export const NA_P: Pat = Object.freeze({ p: 'na' });
export const PLAIN_P: Pat = Object.freeze({ p: 'plain' });
/** Lignes 1-colonne internées — les deux lignes les plus communes du fragment plat. */
export const WILD_ROW: readonly Pat[] = Object.freeze([WILD]);
export const NA_ROW: readonly Pat[] = Object.freeze([NA_P]);
export const ctorP = (name: string, args: readonly Pat[]): Pat => ({ p: 'ctor', name, args });
export const recP = (fields: readonly Pat[]): Pat => ({ p: 'rec', fields });

const EMPTY_PATS: readonly Pat[] = Object.freeze([]);
const EMPTY_TYS: readonly ColTy[] = Object.freeze([]);
const OPEN_TY: ColTy = Object.freeze({ k: 'open', maybeNa: false });
/** Cache des vecteurs tout-wild (arités réelles ≤ une poignée ; au-delà, alloc froide). */
const WILDS_CACHE: (readonly Pat[])[] = [EMPTY_PATS];
export function wilds(n: number): readonly Pat[] {
  for (let i = WILDS_CACHE.length; i <= n && i <= 16; i++) {
    WILDS_CACHE.push(Object.freeze(new Array<Pat>(i).fill(WILD)));
  }
  if (n <= 16) return WILDS_CACHE[n];
  return new Array<Pat>(n).fill(WILD);
}
/** ColTys `open` pour des charges jamais consultées (appelant α — cf. en-tête). */
export function openArgs(n: number): readonly ColTy[] {
  const a = new Array<ColTy>(n).fill(OPEN_TY);
  return a;
}

// ── Têtes de spécialisation ─────────────────────────────────────────────────────────────
// Une tête = un point de Σ. `arity`/`argTys` viennent de la SIGNATURE, jamais du motif
// (l'appelant normalise les lignes ctor à l'arité de Σ ; assert défensif plus bas).
interface Head { readonly h: 'ctor' | 'na' | 'plain' | 'rec'; readonly name: string; readonly argTys: readonly ColTy[] }
const NA_HEAD: Head = Object.freeze({ h: 'na', name: 'na', argTys: EMPTY_TYS });
const PLAIN_HEAD: Head = Object.freeze({ h: 'plain', name: '•', argTys: EMPTY_TYS });

/** Σ(ty) en ordre de déclaration, NA DERNIER ; `complete` = le monde est clos (jamais pour
 * `open` : au-delà de {NA?} vivent des valeurs innommables — seul un wild les couvre). */
function sigOf(ty: ColTy): { heads: Head[]; complete: boolean } {
  switch (ty.k) {
    case 'variant': {
      const heads: Head[] = ty.ctors.map((c) => ({ h: 'ctor', name: c.name, argTys: c.args }));
      if (ty.maybeNa) heads.push(NA_HEAD);
      return { heads, complete: true };
    }
    case 'scalar': {
      const heads: Head[] = [PLAIN_HEAD];
      if (ty.maybeNa) heads.push(NA_HEAD);
      return { heads, complete: true };
    }
    case 'record':
      return { heads: [{ h: 'rec', name: '{…}', argTys: ty.fields }], complete: true };
    case 'open':
      return { heads: ty.maybeNa ? [NA_HEAD] : [], complete: false };
  }
}

/** Le motif de tête d'une ligne matche-t-il cette tête de Σ ? (wild matche TOUT, na compris.) */
function headMatches(p: Pat, head: Head): boolean {
  switch (p.p) {
    case 'wild': return true;
    case 'na': return head.h === 'na';
    case 'plain': return head.h === 'plain';
    case 'ctor': return head.h === 'ctor' && p.name === head.name;
    case 'rec': return head.h === 'rec';
  }
}

/** Sous-motifs qu'une ligne apporte sous cette tête (arité = |head.argTys|). */
function headArgsOf(p: Pat, head: Head): readonly Pat[] {
  if (p.p === 'wild') return wilds(head.argTys.length);
  if (p.p === 'ctor') {
    if (p.args.length !== head.argTys.length) {
      throw new Error(`usefulness: motif « ${p.name}/${p.args.length} » contre Σ « ${head.name}/${head.argTys.length} » — l'appelant doit normaliser à l'arité de la signature`);
    }
    return p.args;
  }
  if (p.p === 'rec') {
    if (p.fields.length !== head.argTys.length) {
      throw new Error(`usefulness: record/${p.fields.length} contre Σ record/${head.argTys.length} — champs positionnels non alignés`);
    }
    return p.fields;
  }
  return EMPTY_PATS; // na / plain : arité 0
}

/** rows ⇒ S(head, rows) : les lignes qui survivent à la tête, dépliées sur ses colonnes. */
function specializeRows(head: Head, rows: readonly (readonly Pat[])[]): (readonly Pat[])[] {
  const out: (readonly Pat[])[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!headMatches(r[0], head)) continue;
    const args = headArgsOf(r[0], head);
    if (args.length === 0 && r.length === 1) { out.push(EMPTY_PATS); continue; }
    const nr = new Array<Pat>(args.length + r.length - 1);
    for (let j = 0; j < args.length; j++) nr[j] = args[j];
    for (let j = 1; j < r.length; j++) nr[args.length + j - 1] = r[j];
    out.push(nr);
  }
  return out;
}

function specializeTys(head: Head, tys: readonly ColTy[]): readonly ColTy[] {
  if (head.argTys.length === 0 && tys.length === 1) return EMPTY_TYS;
  const out = new Array<ColTy>(head.argTys.length + tys.length - 1);
  for (let j = 0; j < head.argTys.length; j++) out[j] = head.argTys[j];
  for (let j = 1; j < tys.length; j++) out[head.argTys.length + j - 1] = tys[j];
  return out;
}

function specializeQ(head: Head, q: readonly Pat[]): readonly Pat[] {
  const args = headArgsOf(q[0], head);
  if (args.length === 0 && q.length === 1) return EMPTY_PATS;
  const out = new Array<Pat>(args.length + q.length - 1);
  for (let j = 0; j < args.length; j++) out[j] = args[j];
  for (let j = 1; j < q.length; j++) out[args.length + j - 1] = q[j];
  return out;
}

/** rows ⇒ D(rows) : les restes des lignes à tête wild (na/plain/ctor/rec tombent). */
function defaultRows(rows: readonly (readonly Pat[])[]): (readonly Pat[])[] {
  const out: (readonly Pat[])[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0].p === 'wild') out.push(rows[i].length === 1 ? EMPTY_PATS : rows[i].slice(1));
  }
  return out;
}

/** Reconstruit le témoin [head(args…), reste…] depuis le témoin du problème spécialisé. */
function rebuildWitness(head: Head, w: readonly Pat[]): Pat[] {
  const n = head.argTys.length;
  const headPat: Pat = head.h === 'na' ? NA_P
    : head.h === 'plain' ? PLAIN_P
    : head.h === 'rec' ? recP(w.slice(0, n))
    : ctorP(head.name, n === 0 ? EMPTY_PATS : w.slice(0, n));
  const out = new Array<Pat>(w.length - n + 1);
  out[0] = headPat;
  for (let j = n; j < w.length; j++) out[j - n + 1] = w[j];
  return out;
}

// ── Le cœur : U(P, q⃗) avec témoin ──────────────────────────────────────────────────────
/** Existe-t-il v⃗ matchant q⃗ et échappant à TOUTES les lignes ? `null` = non (couvert) ;
 * sinon un témoin v⃗ (des motifs : wild = « n'importe quoi », plain = « une valeur
 * ordinaire »). Récursion de Maranget, dirigée par la tête de q⃗ :
 *   • tête CONCRÈTE → spécialiser par elle, seule cette part de l'espace compte ;
 *   • tête WILD, têtes utiles ⊇ Σ complète → un cas par tête de Σ (ordre de déclaration,
 *     NA dernier — premier témoin trouvé = déterministe) ;
 *   • sinon → matrice par défaut ; le témoin prend la PREMIÈRE tête de Σ absente des
 *     lignes, ou wild si l'espace est innommable (`open`). */
export function usefulness(tys: readonly ColTy[], rows: readonly (readonly Pat[])[], q: readonly Pat[]): Pat[] | null {
  if (q.length === 0) return rows.length === 0 ? [] : null;
  if (q.length !== tys.length) {
    throw new Error(`usefulness: q/${q.length} contre tys/${tys.length} — vecteurs désalignés`);
  }
  const q0 = q[0];
  if (q0.p !== 'wild') {
    // Tête concrète — mais d'abord l'HABITATION : un q qui nomme une valeur HORS de l'espace
    // de la colonne (na sur non-maybe-na, tag étranger, plain hors scalaire, ctor sur open…)
    // dénote un ensemble VIDE — jamais utile, quelles que soient les lignes. La vérité est
    // celle de l'espace de VALEURS, pas de l'algèbre libre des termes (la propriété seedée a
    // mordu exactement ici : `A(na)` sur une charge non-maybe-na, « couvert » par vacuité).
    // La récursion applique ce même juge à chaque profondeur de q.
    const head = headInSig(tys[0], q0);
    if (head === null) return null;
    const w = usefulness(specializeTys(head, tys), specializeRows(head, rows), specializeQ(head, q));
    return w === null ? null : rebuildWitness(head, w);
  }
  const { heads, complete } = sigOf(tys[0]);
  if (complete && heads.length === 0) return null; // espace VIDE (variant 0-ctor — hors F1, défensif)
  // Une passe : quelles têtes de Σ ont au moins une ligne CONCRÈTE ? (wild ne compte pas —
  // c'est ce qui décide complète-vs-défaut ; une ligne étrangère ne pointe aucune tête.)
  let allPresent = complete && heads.length > 0;
  let firstMissing: Head | null = null;
  for (let h = 0; h < heads.length; h++) {
    const head = heads[h];
    let present = false;
    for (let i = 0; i < rows.length && !present; i++) {
      const p0 = rows[i][0];
      present = p0.p !== 'wild' && headMatches(p0, head);
    }
    if (!present) { allPresent = false; if (firstMissing === null) firstMissing = head; }
  }
  if (allPresent) {
    for (let h = 0; h < heads.length; h++) {
      const head = heads[h];
      const w = usefulness(specializeTys(head, tys), specializeRows(head, rows), specializeQ(head, q));
      if (w !== null) return rebuildWitness(head, w);
    }
    return null;
  }
  const rest = usefulness(tys.length === 1 ? EMPTY_TYS : tys.slice(1), defaultRows(rows), q.length === 1 ? EMPTY_PATS : q.slice(1));
  if (rest === null) return null;
  const w = new Array<Pat>(rest.length + 1);
  // Témoin de tête : la première tête de Σ que les lignes n'utilisent pas (ordre de
  // déclaration, NA dernier) ; wild si tout Σ listé est utilisé mais le monde est ouvert.
  w[0] = firstMissing === null ? WILD
    : firstMissing.h === 'na' ? NA_P
    : firstMissing.h === 'plain' ? PLAIN_P
    : firstMissing.h === 'rec' ? recP(wilds(firstMissing.argTys.length))
    : ctorP(firstMissing.name, wilds(firstMissing.argTys.length));
  for (let j = 0; j < rest.length; j++) w[j + 1] = rest[j];
  return w;
}

/** La tête concrète de q, SI elle habite Σ(ty) — null sinon (ensemble vide). C'est le juge
 * d'habitation : NA exige maybe-na, PLAIN exige un scalaire, un ctor exige SON variant (sur
 * `open`, rien n'est nommable — seul wild matche l'innommable), un record exige le record. */
function headInSig(ty: ColTy, q0: Pat): Head | null {
  switch (q0.p) {
    case 'na':
      return ty.k !== 'record' && ty.maybeNa ? NA_HEAD : null;
    case 'plain':
      return ty.k === 'scalar' ? PLAIN_HEAD : null;
    case 'rec':
      return ty.k === 'record' ? { h: 'rec', name: '{…}', argTys: ty.fields } : null;
    case 'ctor': {
      if (ty.k !== 'variant') return null;
      const c = ty.ctors.find((x) => x.name === q0.name);
      return c === undefined ? null : { h: 'ctor', name: c.name, argTys: c.args };
    }
    case 'wild': return null; // jamais atteint (la branche appelante exige une tête concrète)
  }
}

/** Confort : q d'une seule colonne (les trois requêtes de l'inférence au sceau α). */
export function useful1(ty: ColTy, rows: readonly (readonly Pat[])[], q: Pat): boolean {
  return usefulness([ty], rows, [q]) !== null;
}

/** L'exhaustivité : un témoin du TROU, ou null si le match est total. (β : ce témoin entre
 * dans le message d'[ErrTotalMatch] ; α ne s'en sert que dans les tests.) */
export function nonExhaustiveWitness(tys: readonly ColTy[], rows: readonly (readonly Pat[])[]): Pat[] | null {
  return usefulness(tys, rows, wilds(tys.length));
}

/** Impression déterministe d'un témoin (diagnostics β + tests) : wild → « _ », plain → une
 * valeur ordinaire (« _ » aussi : l'auteur écrit _), na → « na », ctor → « C(…) ». */
export function showPat(p: Pat): string {
  switch (p.p) {
    case 'wild': case 'plain': return '_';
    case 'na': return 'na';
    case 'ctor': return p.args.length === 0 ? p.name : `${p.name}(${p.args.map(showPat).join(', ')})`;
    case 'rec': return `{ ${p.fields.map(showPat).join(', ')} }`;
  }
}
