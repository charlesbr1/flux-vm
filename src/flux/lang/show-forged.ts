// src/flux/lang/show-forged.ts — LA présentation sûre d'une valeur forgée dans un message
// de rejet (feuille SANS import : partagée par draw.ts [sanitizer T6], loader.ts [schéma pack
// O1] et wasm-run.ts [messages d'actifs O1] sans grossir la clôture de modules du moteur —
// wasm-run voyage dans les workers de flotte, draw.ts tirerait ast/canvas pour rien).
//
// T6R.a (§6quinquies #2) : une valeur FORGÉE montrée dans un diagnostic voyage jusqu'au loader.
// Les unités hostiles — contrôles C0/C1, bidi trojan-source, surrogates isolés — sont échappées
// `\uXXXX` ; une chaîne légale est montrée VERBATIM (les motifs de rejet épinglés ne bougent pas).
//
// CLASSES : exactement celles du prédicat de contenu de canvas.ts (fonction interne, exposée par
// deux enveloppes — `planStrViolation` = ce contenu + la longueur du plan ; `authoredCharViolation`
// = ce contenu MOINS les blancs). Duplication assumée : ce module est une feuille SANS import, et
// un pin miroir en suite garde les deux jeux alignés.
//
// BORNE, par ATOMES (jamais une paire de substituts ni un échappement coupés — un slice naïf
// émettait un surrogate isolé DANS le diagnostic) : 64 unités pour `showForged`, qui présente un
// MESSAGE DE REJET ; aucune pour `showForgedLong`, qui présente du TEXTE D'AFFICHAGE.

const escapeAtoms = (v: unknown, max: number): string => {
  const s = String(v);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    let atom: string;
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff) {
      atom = s.slice(i, i + 2); // paire valide — atome de 2 unités
      i++;
    } else if (c <= 0x1f || (c >= 0x7f && c <= 0x9f) || c === 0x061c || c === 0x200e || c === 0x200f
      || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || (c >= 0xd800 && c <= 0xdfff)) {
      atom = `\\u${c.toString(16).toUpperCase().padStart(4, '0')}`; // hostile — échappé
    } else atom = s[i];
    if (out.length + atom.length > max) break;
    out += atom;
  }
  return out;
};

/** L'échappement BORNÉ (64 unités) — le défaut, dimensionné pour un MESSAGE DE REJET.
 *  ⚠ arité VOLONTAIREMENT fixe : ce symbole est employé en POINT-FREE (`names.map(showForged)`),
 *  et `map` passe l'INDEX en 2ᵉ argument — un paramètre optionnel y recevrait 0, 1, 2… et
 *  tronquerait silencieusement. La borne se choisit donc par le NOM de la fonction, jamais par un
 *  argument. (Régression réellement vécue : la ligne « séries live » du panneau est sortie vide.) */
export const showForged = (v: unknown): string => escapeAtoms(v, 64);

/** Le MÊME échappement, SANS borne — pour du texte d'AFFICHAGE, dont la longueur est l'affaire de
 *  son producteur : couper un libellé légal en plein mot, sans ellipse, est un défaut, pas une
 *  protection. Les classes hostiles restent EXACTEMENT les mêmes (source unique, zéro dérive). */
export const showForgedLong = (v: unknown): string => escapeAtoms(v, Infinity);
