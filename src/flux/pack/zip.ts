// src/flux/pack/zip.ts — P2 étape 7b : le conteneur ZIP DÉTERMINISTE (.fluxpack).
//
// DESIGN-flux-wasm-runtime §2.2 : ZIP contraint reproductible à l'octet — c'est POURQUOI la
// gate rebuild existe (le zip est non-déterministe par défaut). Discipline : entrées STORED
// (aucun deflate — les octets varient selon la build zlib), ordre = chemins TRIÉS, dates =
// epoch 0, permissions fixes, pas d'extra/commentaire, noms UTF-8 NFC. `packHash =
// sha256(archive)` ⇒ le pack est adressé par son contenu.
//
// Le LECTEUR est une frontière NON FIABLE (§2.5) : STORED seul (bombes de décompression
// impossibles PAR CONSTRUCTION), chemins allowlistés (zéro traversal/absolu/dup/NUL), caps
// de taille, CRC vérifié — TOTAL (jamais un throw : {ok:false} sur tout octet malformé).
// Browser-safe : aucune dépendance node, que des Uint8Array.

// ── CRC-32 (IEEE, polynôme 0xEDB88320) ───────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry { name: string; data: Uint8Array }

const SIG_LOCAL = 0x04034b50, SIG_CENTRAL = 0x02014b50, SIG_EOCD = 0x06054b50;
const VERSION = 20; // 2.0 : le minimum pour STORED
const utf8 = new TextEncoder();

/** noms canoniques : NFC, séparateur '/', pas de '.'/'..'/segment vide/absolu/backslash/NUL. */
function canonicalName(name: string): string | null {
  if (typeof name !== 'string' || name.length === 0) return null;
  const nfc = name.normalize('NFC');
  if (nfc.includes('\\') || nfc.includes('\0') || nfc.startsWith('/')) return null;
  const segs = nfc.split('/');
  for (const s of segs) if (s === '' || s === '.' || s === '..') return null;
  return nfc;
}

// ── ÉCRITURE (entrée FIABLE : on construit le pack) ───────────────────────────

/** archive ZIP DÉTERMINISTE : entrées STORED, triées par nom (octets UTF-8), dates epoch 0. */
export function zipStore(entries: ZipEntry[]): Uint8Array {
  const norm = entries.map((e) => {
    const name = canonicalName(e.name);
    if (name === null) throw new Error(`nom d'entrée zip invalide : ${JSON.stringify(e.name)}`);
    return { name, nameBytes: utf8.encode(name), data: e.data };
  });
  // tri canonique par octets UTF-8 du nom (dédup interdit)
  norm.sort((a, b) => cmpBytes(a.nameBytes, b.nameBytes));
  for (let i = 1; i < norm.length; i++) if (cmpBytes(norm[i - 1].nameBytes, norm[i].nameBytes) === 0) throw new Error(`entrée zip dupliquée : ${norm[i].name}`);

  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const e of norm) {
    const crc = crc32(e.data);
    const lh = new Uint8Array(30 + e.nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, SIG_LOCAL, true);
    lv.setUint16(4, VERSION, true);
    lv.setUint16(6, 0, true);          // flags 0
    lv.setUint16(8, 0, true);          // STORED
    lv.setUint16(10, 0, true);         // mod time = 0 (epoch)
    lv.setUint16(12, 0, true);         // mod date = 0
    lv.setUint32(14, crc, true);
    lv.setUint32(18, e.data.length, true); // comp size = uncomp (STORED)
    lv.setUint32(22, e.data.length, true);
    lv.setUint16(26, e.nameBytes.length, true);
    lv.setUint16(28, 0, true);         // extra len 0
    lh.set(e.nameBytes, 30);
    locals.push(lh, e.data);

    const ch = new Uint8Array(46 + e.nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, SIG_CENTRAL, true);
    cv.setUint16(4, VERSION, true);    // version made by
    cv.setUint16(6, VERSION, true);    // version needed
    cv.setUint16(8, 0, true);          // flags
    cv.setUint16(10, 0, true);         // STORED
    cv.setUint16(12, 0, true);         // time
    cv.setUint16(14, 0, true);         // date
    cv.setUint32(16, crc, true);
    cv.setUint32(20, e.data.length, true);
    cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, e.nameBytes.length, true);
    cv.setUint16(30, 0, true);         // extra
    cv.setUint16(32, 0, true);         // comment
    cv.setUint16(34, 0, true);         // disk
    cv.setUint16(36, 0, true);         // internal attrs
    cv.setUint32(38, 0, true);         // external attrs (fixes = 0)
    cv.setUint32(42, offset, true);    // offset du local header
    ch.set(e.nameBytes, 46);
    centrals.push(ch);
    offset += lh.length + e.data.length;
  }
  const cdOffset = offset;
  let cdSize = 0;
  for (const c of centrals) cdSize += c.length;
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, SIG_EOCD, true);
  ev.setUint16(4, 0, true);            // disk
  ev.setUint16(6, 0, true);            // cd start disk
  ev.setUint16(8, norm.length, true);  // entrées sur ce disque
  ev.setUint16(10, norm.length, true); // total entrées
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);
  ev.setUint16(20, 0, true);           // comment len 0
  return concat([...locals, ...centrals, eocd]);
}

// ── LECTURE (entrée NON FIABLE : total, durci) ────────────────────────────────

export interface UnzipOpts { maxEntries?: number; maxEntryBytes?: number; maxTotalBytes?: number }
const DEF_MAX_ENTRIES = 64, DEF_MAX_ENTRY = 32 * 1024 * 1024, DEF_MAX_TOTAL = 64 * 1024 * 1024;

/** parse un ZIP STORED durci → Map(nom→octets). TOTAL : {ok:false} sur tout octet malformé,
 *  jamais un throw ni un hang (§2.5 : le loader est fuzzé). */
export function unzip(bytes: Uint8Array, opts?: UnzipOpts): { ok: true; entries: Map<string, Uint8Array> } | { ok: false; error: string } {
  const maxEntries = opts?.maxEntries ?? DEF_MAX_ENTRIES;
  const maxEntry = opts?.maxEntryBytes ?? DEF_MAX_ENTRY;
  const maxTotal = opts?.maxTotalBytes ?? DEF_MAX_TOTAL;
  if (!(bytes instanceof Uint8Array)) return { ok: false, error: 'zip : Uint8Array attendu' };
  if (bytes.length < 22 || bytes.length > maxTotal) return { ok: false, error: `zip : taille ${bytes.length} hors bornes` };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // EOCD : commentaire=0 IMPOSÉ (writer + garde commentLen ci-dessous) ⇒ l'EOCD est
  // EXACTEMENT à length-22 — position UNIQUE, aucune fenêtre de scan (un ZIP à commentaire
  // non nul n'est pas déterministe et est rejeté)
  const eocd = dv.getUint32(bytes.length - 22, true) === SIG_EOCD ? bytes.length - 22 : -1;
  if (eocd < 0) return { ok: false, error: 'zip : EOCD introuvable (commentaire non nul ou tronqué)' };
  const total = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOff = dv.getUint32(eocd + 16, true);
  if (dv.getUint16(eocd + 20, true) !== 0) return { ok: false, error: 'zip : commentaire EOCD interdit (non déterministe)' };
  if (total > maxEntries) return { ok: false, error: `zip : ${total} entrées > cap ${maxEntries}` };
  if (cdOff + cdSize > eocd || cdOff > bytes.length) return { ok: false, error: 'zip : central directory hors bornes' };

  const entries = new Map<string, Uint8Array>();
  let p = cdOff, sum = 0;
  for (let n = 0; n < total; n++) {
    if (p + 46 > cdOff + cdSize) return { ok: false, error: 'zip : entrée CD tronquée' };
    if (dv.getUint32(p, true) !== SIG_CENTRAL) return { ok: false, error: 'zip : signature CD invalide' };
    if (dv.getUint16(p + 10, true) !== 0) return { ok: false, error: 'zip : entrée compressée interdite (STORED seul)' };
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commLen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    if (csize !== usize) return { ok: false, error: 'zip : STORED exige comp=uncomp' };
    if (extraLen !== 0 || commLen !== 0) return { ok: false, error: 'zip : extra/commentaire interdits (non déterministe)' };
    if (usize > maxEntry) return { ok: false, error: `zip : entrée ${usize} > cap ${maxEntry}` };
    if (p + 46 + nameLen > cdOff + cdSize) return { ok: false, error: 'zip : nom CD hors bornes' };
    let name: string;
    try { name = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(p + 46, p + 46 + nameLen)); }
    catch { return { ok: false, error: 'zip : nom non UTF-8' }; }
    const canon = canonicalName(name);
    if (canon === null || canon !== name) return { ok: false, error: `zip : nom non canonique/traversal : ${JSON.stringify(name)}` };
    if (entries.has(name)) return { ok: false, error: `zip : nom dupliqué : ${name}` };
    // données via le local header
    if (lho + 30 > bytes.length || dv.getUint32(lho, true) !== SIG_LOCAL) return { ok: false, error: 'zip : local header invalide' };
    if (dv.getUint16(lho + 8, true) !== 0) return { ok: false, error: 'zip : local STORED exigé' };
    const lNameLen = dv.getUint16(lho + 26, true);
    const lExtraLen = dv.getUint16(lho + 28, true);
    const dataStart = lho + 30 + lNameLen + lExtraLen;
    if (dataStart + usize > bytes.length || dataStart + usize > cdOff) return { ok: false, error: 'zip : données hors bornes' };
    const data = bytes.subarray(dataStart, dataStart + usize);
    if (crc32(data) !== crc) return { ok: false, error: `zip : CRC invalide pour ${name}` };
    sum += usize;
    if (sum > maxTotal) return { ok: false, error: 'zip : total décompressé > cap' };
    entries.set(name, data);
    p += 46 + nameLen + extraLen + commLen;
  }
  return { ok: true, entries };
}

// ── outils ────────────────────────────────────────────────────────────────────
function cmpBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}
function concat(parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
