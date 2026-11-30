// BALAYAGE DE CLASSE (remède c38-F-1, corrigé c39-F-3/F-4) — l'instrument prescrit par la
// RÈGLE Post-d.10 ne voyait que les régex LITTÉRALES à 2 arguments : les cellules passant une
// régex NOMMÉE (const TXT9U = /…/ ; assert.match(x, TXT9U)) lui étaient INVISIBLES, et son
// extraction GLOUTONNE appariait une assertion avec la régex d'une AUTRE (ce faux appariement
// est ce qui a mis fns.test:2200 — une cellule vec.where — dans le registre des lâches).
// Corrections cumulées :
//   (1) découpage aux frontières « assert. » — une assertion ne peut pas en enjamber une autre ;
//   (2) résolution des const-régex du fichier (TXT9U/TXT9M, belt, a11, SCAL, RE… — toutes
//       LITTÉRALES : contrairement à la gravure Post-d.11, belt/a11/SCAL ne sont PAS des
//       « fabriques calculées » et ne sont PAS non-résolues ; les vraies régex calculées
//       sont 6 sites « new RegExp(…) » hors fns.test, désormais NOMMÉS dans la liste ci-dessous) ;
//   (3) c39-F-3 : les arguments sont découpés par un SCANNER à parenthèses équilibrées qui
//       connaît chaînes, gabarits, commentaires ET littéraux-régex — plus par une régex sur
//       l'appel entier. C'est ce qui rend les assertions à 3 arguments — assert.match(x,
//       /re/, 'message') — visibles : elles étaient 320 perdues EN SILENCE, dont
//       def-precedence.test.mjs:797/798 qui portent sur unit/meas RÉSERVÉS, c'est-à-dire la
//       classe même que la règle prescrit de balayer. (Une simple option « ,… » dans la régex
//       ne suffit PAS : elle re-parse fns.test:1348 en arg2 = « b » — mesuré.)
//   (4) c39-F-3a : les non-résolues sont LISTÉES avec leur cause — jamais tues ;
//   (5) c39-F-4 : l'arbre est un ARGUMENT (comme harnais.mjs), le répertoire absent est un
//       refus NOMMÉ, et les const homonymes à régex distinctes sont signalées (la résolution
//       est par FICHIER, pas par PORTÉE).
// Usage : node balayage-classe.mjs [arbre]      (défaut : $HOME/m0trading-syntax)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
const RXDEF = /^\s*const\s+([A-Za-z_$][\w$]*)\s*=\s*(\/(?:\\.|\[(?:\\.|[^\]])*\]|[^/\\])+\/[a-z]*)\s*;/gm;
// scanner : découpe les arguments de PREMIER NIVEAU de l'appel qui commence au 1er « ( ».
// Connaît ' " \` , // , /* */ et les littéraux-régex (un « / » en position de VALEUR).
const decouper = (s) => {
  const i = s.indexOf('(');
  if (i < 0) return null;
  const out = []; let cur = '', d = 0, prev = '';
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (c === '"' || c === "'" || c === '\`') {
      let j = k + 1;
      while (j < s.length && !(s[j] === c && s[j - 1] !== '\\')) j++;
      cur += s.slice(k, j + 1); k = j; prev = c; continue;
    }
    if (c === '/' && s[k + 1] === '/') { const j = s.indexOf('\n', k); if (j < 0) break; k = j; continue; }
    if (c === '/' && s[k + 1] === '*') { const j = s.indexOf('*/', k); if (j < 0) break; k = j + 1; continue; }
    if (c === '/' && (prev === '' || '(,=:[!&|?{};+'.includes(prev))) {
      let j = k + 1, cls = false;
      for (; j < s.length; j++) {
        if (s[j] === '\\') { j++; continue; }
        if (s[j] === '[') cls = true; else if (s[j] === ']') cls = false;
        else if (s[j] === '/' && !cls) break;
        else if (s[j] === '\n') { j = -1; break; }
      }
      if (j > 0) { let e = j + 1; while (e < s.length && /[a-z]/.test(s[e])) e++; cur += s.slice(k, e); k = e - 1; prev = '/'; continue; }
    }
    if (c === '(' || c === '[' || c === '{') { d++; if (d === 1) { prev = c; continue; } }
    else if (c === ')' || c === ']' || c === '}') { d--; if (d === 0) { out.push(cur.trim()); return out; } }
    else if (c === ',' && d === 1) { out.push(cur.trim()); cur = ''; prev = ','; continue; }
    cur += c;
    if (!/\s/.test(c)) prev = c;
  }
  return null;
};
export const extraire = (tree) => {
  const T = tree ?? new URL('../../', import.meta.url).pathname;
  const DIR = T + '/src/flux/lang';
  if (!existsSync(DIR)) throw new Error('balayage-classe : répertoire introuvable — ' + DIR + ' (passer l\'arbre en argument)');
  const FILES = readdirSync(DIR).filter((f) => f.endsWith('.test.mjs'));
  const all = [], nonres = [], homonymes = [];
  let vus = 0;
  for (const f of FILES) {
    const src = readFileSync(DIR + '/' + f, 'utf8');
    const defs = new Map(); let d; RXDEF.lastIndex = 0;
    while ((d = RXDEF.exec(src)) !== null) {
      const ln = src.slice(0, d.index).split('\n').length;
      if (defs.has(d[1]) && defs.get(d[1]).rxs !== d[2]) homonymes.push({ f, nom: d[1], ln, avant: defs.get(d[1]).rxs, apres: d[2] });
      defs.set(d[1], { rxs: d[2], ln });
    }
    const re = /assert\.(match|doesNotMatch)\(/g; let m;
    const sites = [];
    while ((m = re.exec(src)) !== null) sites.push({ i: m.index, sens: m[1] });
    for (let i = 0; i < sites.length; i++) {
      vus++;
      const fin = sites[i + 1] ? sites[i + 1].i : src.length;
      const chunk = src.slice(sites[i].i + 'assert.'.length, fin);
      const ln = src.slice(0, sites[i].i).split('\n').length;
      const a = decouper(chunk);
      const base = { f, ln, sens: sites[i].sens, sujet: (a?.[0] ?? '').replace(/\s+/g, ' ').slice(0, 70) };
      if (!a || a.length < 2) { nonres.push({ ...base, cause: a ? a.length + ' argument(s)' : 'découpage impossible', tete: chunk.split('\n')[0].slice(0, 100) }); continue; }
      const p2 = a[1];
      if (/^\/(?:\\.|\[(?:\\.|[^\]])*\]|[^/\\])+\/[a-z]*$/.test(p2)) { all.push({ ...base, rxs: p2, via: null, nargs: a.length }); continue; }
      if (/^[A-Za-z_$][\w$]*$/.test(p2) && defs.has(p2)) { all.push({ ...base, rxs: defs.get(p2).rxs, via: p2, nargs: a.length }); continue; }
      nonres.push({ ...base, cause: /^new RegExp|\(/.test(p2) ? 'régex CALCULÉE' : 'arg2 non résolu : ' + p2.slice(0, 40), tete: chunk.split('\n')[0].slice(0, 100) });
    }
  }
  return { all, vus, rates: nonres.length, nonres, homonymes };
};
if (import.meta.url === 'file://' + process.argv[1]) {
  const { all, vus, rates, nonres, homonymes } = extraire(process.argv[2]);
  console.log('assert.match/doesNotMatch VUS : ' + vus + ' · EXTRAITS : ' + all.length + ' · non résolus : ' + rates);
  console.log('dont fns.test.mjs : ' + all.filter((a) => a.f === 'fns.test.mjs').length + ' · dont 3 arguments : ' + all.filter((a) => a.nargs > 2).length);
  for (const a of all.filter((a) => a.via)) console.log('  RÉGEX NOMMÉE ' + a.f + ':' + a.ln + ' via ' + a.via);
  console.log('NON RÉSOLUES (' + rates + ') — jamais tues :');
  for (const a of nonres) console.log('  ✗ ' + a.f + ':' + a.ln + ' [' + a.cause + ']  ' + a.tete);
  console.log('CONST HOMONYMES à régex DISTINCTES (' + homonymes.length + ') — résolution par FICHIER, pas par PORTÉE :');
  for (const h of homonymes) console.log('  ⚠ ' + h.f + ':' + h.ln + ' « ' + h.nom + ' » ' + h.avant.slice(0, 30) + ' → ' + h.apres.slice(0, 30));
}
