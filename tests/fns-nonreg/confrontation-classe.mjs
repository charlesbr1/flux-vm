// ── PROMU d.12 (b53-F-5) : LA CONFRONTATION durable du balayage de classe — verbatim c-39 p3-registre.mjs
// (mesuré au round : registre 16 lignes reproduit, :2200 hors famille prouvé, PRE 14 lignes).
// La partie DURABLE = catalogue famille + registre des lâches (sections 1-2) ; les sections
// PRE (4-5) référencent l'oracle du round c-39 — les jouer exige cet arbre ou un équivalent.
// c-39 P3 — LE REGISTRE DES LÂCHES gravé Post-d.11 (« 16 lignes ») : reproduction VERBATIM.
// L'instrument est celui que d.11 ADOPTE : tests/fns-nonreg/balayage-classe.mjs.
// Le catalogue est celui de c37-F-4 / c-38 (famille config/réservé, « 79 messages »).
// Questions : (a) la liste de 16 se reproduit-elle AVEC LES MÊMES NUMÉROS ?
//             (b) :2200 est-elle dans la liste, et est-elle PRÉ-EXISTANTE (mesurée à PRE) ?
//             (c) :2499 y est-elle ? (la gravure ne la compte pas)
import { readFileSync, readdirSync } from 'node:fs';
const R = process.argv[2] ?? new URL('../../', import.meta.url).pathname;
const previous = process.argv[3];

// ── extracteur ADOPTÉ, ré-implémenté ici PARAMÉTRÉ PAR L'ARBRE (l'original code en dur $HOME) ──
const RXLIT = /^(match|doesNotMatch)\(([^;]*?),\s*(\/(?:\\.|\[(?:\\.|[^\]])*\]|[^/\\])+\/[a-z]*)\s*\)\s*;/;
const RXNAM = /^(match|doesNotMatch)\(([^;]*?),\s*([A-Za-z_$][\w$]*)\s*\)\s*;/;
const RXDEF = /^\s*const\s+([A-Za-z_$][\w$]*)\s*=\s*(\/(?:\\.|\[(?:\\.|[^\]])*\]|[^/\\])+\/[a-z]*)\s*;/gm;
const extraireDe = (DIR) => {
  const FILES = readdirSync(DIR).filter((f) => f.endsWith('.test.mjs'));
  const all = []; let vus = 0, rates = 0; const nonres = [];
  for (const f of FILES) {
    const src = readFileSync(DIR + '/' + f, 'utf8');
    const defs = new Map(); let d; RXDEF.lastIndex = 0;
    while ((d = RXDEF.exec(src)) !== null) defs.set(d[1], d[2]);
    const re = /assert\.(?=match\(|doesNotMatch\()/g; let m; const idx = [];
    while ((m = re.exec(src)) !== null) idx.push(m.index);
    for (let i = 0; i < idx.length; i++) {
      vus++;
      const chunk = src.slice(idx[i] + 'assert.'.length, idx[i + 1] ?? src.length);
      const ln = src.slice(0, idx[i]).split('\n').length;
      const a = RXLIT.exec(chunk);
      if (a) { all.push({ f, ln, sens: a[1], rxs: a[3], via: null }); continue; }
      const b = RXNAM.exec(chunk);
      if (b && defs.has(b[3])) { all.push({ f, ln, sens: b[1], rxs: defs.get(b[3]), via: b[3] }); continue; }
      rates++; nonres.push({ f, ln, tete: chunk.split('\n')[0].slice(0, 80) });
    }
  }
  return { all, vus, rates, nonres };
};

// ── vérification que ma ré-implémentation ≡ l'instrument livré (à HEAD) ──
const { extraire } = await import(R + '/tests/fns-nonreg/balayage-classe.mjs');
const off = extraire();
const mine = extraireDe(R + '/src/flux/lang');
console.log('══ (0) ma ré-implémentation ≡ l\'instrument LIVRÉ ? ══');
console.log(`  livré : VUS ${off.vus} EXTRAITS ${off.all.length} non-résolus ${off.rates}`);
console.log(`  mienne: VUS ${mine.vus} EXTRAITS ${mine.all.length} non-résolus ${mine.rates}`);
const memeCle = JSON.stringify(off.all.map((a) => a.f + ':' + a.ln + ':' + a.rxs + ':' + (a.via ?? '')))
  === JSON.stringify(mine.all.map((a) => a.f + ':' + a.ln + ':' + a.rxs + ':' + (a.via ?? '')));
console.log(`  ${memeCle ? '✓' : '✗'} extractions IDENTIQUES (f:ln:rxs:via)`);

// ── LE CATALOGUE (corpus IDENTIQUE à c-38 p2-catalogue.mjs §3) ──
const [pa, as_, inf] = await Promise.all([
  import(R + '/src/flux/lang/parse.ts'), import(R + '/src/flux/lang/ast.ts'), import(R + '/src/flux/lang/infer.ts'),
]);
const msgs = (s) => { try { const { tree, errors } = pa.parseFlux(s); if (errors.length) return []; return inf.inferProgram(as_.lowerProgram(s, tree)).diagnostics.map((d) => `[${d.code}] ${d.message}`); } catch { return []; } };
const CAT = new Set();
for (const r of ['unit', 'meas', 'cfg9'])
  for (const c of ['{m: order.asc, cmp: order.desc}', '{tol: 7, cmp: order.asc}', '{tol: 7}', '{m: (x9) -> x9 * 100}', '5'])
    for (const f of ['m', 'cmp', 'tol', 'zzABS9'])
      for (const x of [`${r}.${f}`, `${r}?.${f}`, `(${r}).${f}`, `(${r})?.${f}`])
        for (const k of [(y) => `plot ${y} + close * 0`, (y) => `w9 = window(close, 2)\nplot vec.sortBy(w9, ${y})[0]`, (y) => `plot ${y}(3) + close * 0`, (y) => `plot ${r}`])
          for (const m of msgs(`${r} = ${c}\n${k(x)}`)) CAT.add(m);
console.log(`\n══ (1) catalogue MESURÉ famille config/réservé : ${CAT.size} messages distincts (consigné c37-F-4 : « 79 ») ══`);

const compile = (s) => { try { const i = s.lastIndexOf('/'); return new RegExp(s.slice(1, i), s.slice(i + 1)); } catch { return null; } };
const FAMRX = /RÉSERV|champ-FONCTION|champs-fonction|config|projeter|atteignables|dispatch/i;
const registre = (all, filtreFam) => {
  const FAM = all.filter((a) => a.f === 'fns.test.mjs' && (!filtreFam || FAMRX.test(a.rxs)));
  const out = [];
  for (const a of FAM.sort((x, y) => x.ln - y.ln)) {
    const r = compile(a.rxs); if (!r) continue;
    const hits = [...CAT].filter((m) => r.test(m));
    if (a.sens === 'match' && hits.length > 1) out.push({ ln: a.ln, n: hits.length, via: a.via, rxs: a.rxs });
  }
  return out;
};
const regFam = registre(mine.all, true);
console.log(`\n══ (2) REGISTRE DES LÂCHES à HEAD (filtre FAM de c-38) : ${regFam.length} lignes ══`);
console.log('  ' + regFam.map((a) => ':' + a.ln + '(' + a.n + ')').join(' '));
const GRAVE = ':2200(7) :2364(3) :2365(3) :2371(12) :2375(3) :2379(3) :2387(15) :2421(2) :2472(2) :2476(8) :2479(7) :2481(7) :2483(3) :2500(7) :2501(7) :2502(7)';
console.log(`  GRAVÉ Post-d.11 (reconstruit de la prose) : ${GRAVE.split(' ').length} lignes`);
console.log('  ' + GRAVE);
console.log(`  ${regFam.map((a) => ':' + a.ln + '(' + a.n + ')').join(' ') === GRAVE ? '✓ IDENTIQUE' : '✗ DIFFÈRE'}`);
const mesLn = new Set(regFam.map((a) => a.ln));
const gravLn = new Set(GRAVE.split(' ').map((s) => Number(s.slice(1, s.indexOf('(')))));
console.log('  dans le GRAVÉ mais PAS mesuré : ' + [...gravLn].filter((l) => !mesLn.has(l)).join(' ') || '  (aucun)');
console.log('  MESURÉ mais pas dans le gravé : ' + [...mesLn].filter((l) => !gravLn.has(l)).join(' ') || '  (aucun)');

// ── (3) le sort de :2200 ──
console.log('\n══ (3) :2200 — que dit l\'instrument ADOPTÉ ? ══');
const l2200 = mine.all.filter((a) => a.f === 'fns.test.mjs' && a.ln === 2200);
for (const a of l2200) {
  const r = compile(a.rxs);
  const hits = [...CAT].filter((m) => r.test(m));
  console.log(`  :2200 sens=${a.sens} via=${a.via ?? 'LITTÉRALE'} rxs=${a.rxs}`);
  console.log(`     hits dans le catalogue config/réservé : ${hits.length} · dans FAM ? ${FAMRX.test(a.rxs)}`);
}
const srcH = readFileSync(R + '/src/flux/lang/fns.test.mjs', 'utf8').split('\n');
console.log('  ligne 2200 du fichier, VERBATIM :');
console.log('    | ' + srcH[2199].trim().slice(0, 160));

// ── (4) PRE (d.10) : :2200 est-elle PRÉ-EXISTANTE ? ──
console.log('\n══ (4) le même registre mesuré sur l\'arbre PRE (d.10 = f1214b9c0) ══');
if (!previous) {
  console.log('Pour la comparaison historique, passer le chemin de l’arbre initial en deuxième argument.');
  process.exit(0);
}
const preD = previous + '/src/flux/lang';
const pre = extraireDe(preD);
console.log(`  PRE : VUS ${pre.vus} EXTRAITS ${pre.all.length} non-résolus ${pre.rates}`);
const regPre = registre(pre.all, true);
console.log(`  REGISTRE PRE (même catalogue HEAD, même filtre) : ${regPre.length} lignes`);
console.log('  ' + regPre.map((a) => ':' + a.ln + '(' + a.n + ')').join(' '));
const srcP = readFileSync(preD + '/fns.test.mjs', 'utf8').split('\n');
console.log('  ligne 2200 de PRE, VERBATIM :');
console.log('    | ' + srcP[2199].trim().slice(0, 160));
const p2200 = pre.all.filter((a) => a.f === 'fns.test.mjs' && a.ln === 2200);
for (const a of p2200) console.log(`  PRE :2200 via=${a.via ?? 'LITTÉRALE'} rxs=${a.rxs.slice(0, 80)} · dans FAM ? ${FAMRX.test(a.rxs)}`);

// ── (5) les 4 cellules TXT9U/M : hits et flip ──
console.log('\n══ (5) les 4 cellules TXT9U/M : largeur mesurée ══');
for (const a of mine.all.filter((x) => x.via === 'TXT9U' || x.via === 'TXT9M')) {
  const r = compile(a.rxs);
  const hits = [...CAT].filter((m) => r.test(m));
  console.log(`  :${a.ln} via ${a.via} → ${hits.length} message(s) du catalogue`);
}
console.log('  (gravure : « :2500/:2501/:2502 (7 chacune) … :2499 partage TXT9U avec :2500 »)');
