// src/flux/net/sink.ts — N4 flux-net : le ByteSink PARTAGÉ des encodeurs (§4.3).
//
// « Un calcul de longueur + une écriture d'arène, jamais N concaténations » (§4.3) — le
// scratch croît géométriquement et RESTE d'une frame à l'autre ; la seule copie possédée
// est la tranche finale (sinkTake). Foyer des encodeurs N4+ (Csv/Tsv, Url, form-urlencode ;
// Cbor/MsgPack N5) — codec-json (N3, SCELLÉ) garde son sink privé identique : le déplacer
// rouvrirait un artefact scellé pour zéro gain sémantique (même discipline, deux scratchs).
//
// NON-RÉENTRANT par contrat (hôte mono-thread, un encodage à la fois, aucun encodeur
// n'appelle un autre encodeur) : sinkReset() ouvre, sinkTake() clôt.

let buf = new Uint8Array(4096);
let len = 0;

export function sinkReset(): void {
  len = 0;
}

/** La copie finale possédée — la SEULE du chemin d'encodage. */
export function sinkTake(): Uint8Array {
  return buf.slice(0, len);
}

export function sinkEnsure(n: number): void {
  if (len + n <= buf.length) return;
  const next = new Uint8Array(Math.max(buf.length * 2, len + n));
  next.set(buf.subarray(0, len));
  buf = next;
}

export function put(b: number): void {
  sinkEnsure(1);
  buf[len++] = b;
}

export function putAscii(s: string): void {
  sinkEnsure(s.length);
  for (let i = 0; i < s.length; i++) buf[len++] = s.charCodeAt(i);
}

export function putBytes(u8: Uint8Array): void {
  sinkEnsure(u8.length);
  buf.set(u8, len);
  len += u8.length;
}

/** Émet un code point en UTF-8 (orphelin de surrogate → U+FFFD, jamais d'UTF-8 invalide). */
export function putCp(cp: number): void {
  if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
  if (cp < 0x80) { put(cp); return; }
  if (cp < 0x800) { put(0xc0 | (cp >> 6)); put(0x80 | (cp & 0x3f)); return; }
  if (cp < 0x10000) { put(0xe0 | (cp >> 12)); put(0x80 | ((cp >> 6) & 0x3f)); put(0x80 | (cp & 0x3f)); return; }
  put(0xf0 | (cp >> 18)); put(0x80 | ((cp >> 12) & 0x3f)); put(0x80 | ((cp >> 6) & 0x3f)); put(0x80 | (cp & 0x3f));
}
