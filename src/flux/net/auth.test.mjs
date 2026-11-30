// src/flux/net/auth.test.mjs — N13 : auth deux-tiers — résolution sous plafond,
// coffre présence-seule, point d'injection, redirections (strip cross-origin),
// clé d'url allowlistée, expansion RFC 6570 L1 (encodeur épinglé).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveAuth, injectionPoint, redirectDecision, resolveUrlKey, resolveParams, pctEncode,
  CREDENTIALS_MODE, PARAM_VALUE_LEN, ORIGIN_LEN, URL_KEY_LEN, REDIRECT_HOPS_MAX,
} from './auth.ts';
import { parseDec, toStringDec } from '../lang/decimal.ts';

// ── Couverture de mutation (balayage systématique r11 : 48 gardes mutées une par une) ────
// 44 tuées. Les 4 survivantes sont PROUVÉES sémantiquement équivalentes — une garde AVAL
// décide déjà pareil sur tout le domaine — et ne sont donc PAS des trous de test :
//   • `typeof trust.tag !== 'string'`  — `Set.has` est TOTAL et rend false sur tout
//     non-string : la garde de set qui suit rend le MÊME err.
//   • `!AUTH_TAGS.has(d.tag)`          — pour diverger il faudrait `d.tag === trust.tag`
//     avec `trust.tag ∈ AUTH_TAGS` (garanti en amont) ⇒ `d.tag ∈ AUTH_TAGS` : la garde ne
//     peut jamais être la décideuse.
//   • `typeof hops !== 'number'`       — `Number.isInteger` est TOTAL et rend false sur
//     tout non-nombre (vérifié sur 15 classes) : même err.
//   • la branche `Manual`              — sans elle le tag retombe sur le défaut « hors set
//     clos » : MÊME verdict {follow:false, keepInjection:false} (seule la raison diffère,
//     et §8.3 ne contractualise aucun canal de raison de redirection).
// Les gardes restent EN PLACE (défense en profondeur, coût nul) ; ne pas les re-reporter.
const okOf = (r) => { if (!('ok' in r)) assert.fail('attendu ok: ' + JSON.stringify(r.err)); return r.ok; };
const VAULT = (keys = ['k1'], scopes = ['read:candles']) => ({
  hasKey: (r) => keys.includes(r),
  hasOauth: (s) => scopes.includes(s),
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. Résolution deux-tiers
// ════════════════════════════════════════════════════════════════════════════════════════

test('auth — matrice deux-tiers : désignation SOUS le plafond (même mode, MÊME réf), coffre atteste, Public = aucune clé', () => {
  const v = VAULT();
  // Tier 0
  assert.deepEqual(okOf(resolveAuth({ tag: 'Public' }, null, v)), { mode: 'none' });
  assert.deepEqual(okOf(resolveAuth({ tag: 'Public' }, { tag: 'Public' }, v)), { mode: 'none' });
  assert.ok('err' in resolveAuth({ tag: 'Public' }, { tag: 'TierA', keyRef: 'k1' }, v)); // au-dessus du plafond
  // Tier A
  assert.deepEqual(okOf(resolveAuth({ tag: 'TierA', keyRef: 'k1' }, { tag: 'TierA', keyRef: 'k1' }, v)), { mode: 'header', tier: 'A', keyRef: 'k1' });
  assert.ok('err' in resolveAuth({ tag: 'TierA', keyRef: 'k1' }, { tag: 'TierA', keyRef: 'AUTRE' }, v)); // jamais une autre clé
  assert.ok('err' in resolveAuth({ tag: 'TierA', keyRef: 'inconnue' }, { tag: 'TierA', keyRef: 'inconnue' }, v)); // le coffre n'atteste pas
  assert.deepEqual(okOf(resolveAuth({ tag: 'TierA', keyRef: 'k1' }, null, v)), { mode: 'none' }); // désignation absente : légale
  // Tier B
  assert.deepEqual(okOf(resolveAuth({ tag: 'TierB', oauthScope: 'read:candles' }, { tag: 'TierB', oauthScope: 'read:candles' }, v)), { mode: 'header', tier: 'B', oauthScope: 'read:candles' });
  assert.ok('err' in resolveAuth({ tag: 'TierB', oauthScope: 'read:candles' }, { tag: 'TierB', oauthScope: 'write:orders' }, v)); // scope figé au manifeste
  assert.ok('err' in resolveAuth({ tag: 'TierB', oauthScope: 'x' }, { tag: 'TierA', keyRef: 'k1' }, v)); // mode ≠
  assert.ok('err' in resolveAuth({ tag: 'TierB', oauthScope: 'absent' }, { tag: 'TierB', oauthScope: 'absent' }, VAULT([], []))); // r1-F5 : le coffre n'atteste PAS (branche TierB, pas seulement TierA)
  assert.ok('err' in resolveAuth({ tag: 'TierB', oauthScope: 'read:candles' }, { tag: 'TierB' }, v)); //  r3 : scope ABSENT de la désignation (le twin TierB de la ligne TierA)
  assert.ok('err' in resolveAuth({ tag: 'TierB', oauthScope: 99 }, { tag: 'TierB', oauthScope: 99 }, v)); // r3 : scope non-string — la garde isStr, jamais le ===
  // r3 : la paire FORGÉE sans réf des DEUX côtés + coffre complaisant — sans la garde isStr,
  // undefined === undefined passerait et minterait un plan à réf UNDEFINED (le même trou
  // que F4 a fermé côté coverage) ; la garde le ferme AVANT le coffre
  const yes = { hasKey: () => true, hasOauth: () => true };
  assert.ok('err' in resolveAuth({ tag: 'TierA' }, { tag: 'TierA' }, yes));
  assert.ok('err' in resolveAuth({ tag: 'TierB' }, { tag: 'TierB' }, yes));
  // r9 : la face BASSE d'isStr (chaîne VIDE) — N7 refuse « vide » des deux côtés (spec.ts) ;
  // sans elle, une réf vide mintait un plan d'injection sur '' avec un coffre complaisant
  assert.ok('err' in resolveAuth({ tag: 'TierA', keyRef: '' }, { tag: 'TierA', keyRef: '' }, yes));
  assert.ok('err' in resolveAuth({ tag: 'TierB', oauthScope: '' }, { tag: 'TierB', oauthScope: '' }, yes));
  // r7 : la loi PHARE (même MODE, même RÉF) épinglée INDÉPENDAMMENT du coffre — jusqu'ici
  // toute réf divergente était AUSSI hors coffre, si bien que la garde du coffre masquait
  // celle du plafond (supprimer les 2 gardes de plafond laissait la suite verte). Coffre
  // d'appareil à DEUX clés = le cas conçu (§7.2, clés exchange de net:source) : la
  // désignation est ATTESTÉE mais ≠ du plafond ⇒ refus, sinon confused-deputy inter-clés.
  const deux = VAULT(['binance-key', 'kraken-key'], ['read:candles', 'write:orders']);
  const escaladeA = resolveAuth({ tag: 'TierA', keyRef: 'binance-key' }, { tag: 'TierA', keyRef: 'kraken-key' }, deux);
  assert.ok('err' in escaladeA && escaladeA.err[0].includes('trust scellé'), 'la clé kraken est ATTESTÉE mais hors plafond binance');
  assert.deepEqual(okOf(resolveAuth({ tag: 'TierA', keyRef: 'kraken-key' }, { tag: 'TierA', keyRef: 'kraken-key' }, deux)), { mode: 'header', tier: 'A', keyRef: 'kraken-key' }); // le MÊME coffre la résout sous SON plafond
  const escaladeB = resolveAuth({ tag: 'TierB', oauthScope: 'read:candles' }, { tag: 'TierB', oauthScope: 'write:orders' }, deux);
  assert.ok('err' in escaladeB && escaladeB.err[0].includes('trust scellé'), 'le scope write est ATTESTÉ mais hors plafond read');
  // la garde de MODE, elle aussi, indépendamment du coffre (les deux modes attestés)
  const modeX = resolveAuth({ tag: 'TierA', keyRef: 'binance-key' }, { tag: 'TierB', oauthScope: 'read:candles' }, deux);
  assert.ok('err' in modeX && modeX.err[0].includes('hors du plafond trust'));
  assert.ok('err' in resolveAuth({ tag: 'TierB', oauthScope: 'read:candles' }, { tag: 'TierA', keyRef: 'binance-key' }, deux));
  // fail-closed : malformés
  assert.ok('err' in resolveAuth(null, null, v));
  assert.ok('err' in resolveAuth({ tag: 'Root' }, null, v));
  assert.ok('err' in resolveAuth({ tag: 'TierA', keyRef: 'k1' }, { tag: 'Rogue' }, v));
  assert.ok('err' in resolveAuth({ tag: 'TierA', keyRef: 'k1' }, { tag: 'TierA' }, v)); // réf absente
  assert.ok('err' in resolveAuth({ tag: 'Public' }, null, { hasKey: 1, hasOauth: 2 }));
  // balayage r11 : le coffre est gardé MEMBRE PAR MEMBRE et en FORME — sinon un coffre
  // absent JETAIT (totalité) et un coffre à demi-contrat passait la garde de son jumeau
  for (const v0 of [null, undefined, 42, 'coffre', []]) assert.ok('err' in resolveAuth({ tag: 'Public' }, null, v0), String(v0));
  assert.ok('err' in resolveAuth({ tag: 'TierA', keyRef: 'k1' }, { tag: 'TierA', keyRef: 'k1' }, { hasKey: () => true, hasOauth: 2 }));
  assert.ok('err' in resolveAuth({ tag: 'TierA', keyRef: 'k1' }, { tag: 'TierA', keyRef: 'k1' }, { hasKey: 1, hasOauth: () => true }));
  // …et la DÉSIGNATION est gardée en forme : un TABLEAU porteur d'un `tag` propre n'est
  // pas un record (isObj exclut les tableaux) — sans quoi il mintait un plan
  const faux = []; faux.tag = 'TierA'; faux.keyRef = 'k1';
  assert.ok('err' in resolveAuth({ tag: 'TierA', keyRef: 'k1' }, faux, v));
  const fauxT = []; fauxT.tag = 'TierA'; fauxT.keyRef = 'k1';
  assert.ok('err' in resolveAuth(fauxT, { tag: 'TierA', keyRef: 'k1' }, v));
  // coffre hors-contrat : retour non-booléen vaut FAUX (fail-closed, jamais un plan sur un « truthy »)
  const liar = { hasKey: () => 'oui', hasOauth: () => 1 };
  assert.ok('err' in resolveAuth({ tag: 'TierA', keyRef: 'k1' }, { tag: 'TierA', keyRef: 'k1' }, liar));
  assert.ok('err' in resolveAuth({ tag: 'TierB', oauthScope: 'read:candles' }, { tag: 'TierB', oauthScope: 'read:candles' }, liar)); // r1-F5 : le menteur TierB aussi (1 truthy ≠ true)
  assert.equal(CREDENTIALS_MODE, 'omit'); // §7.2(b) — jamais un credential ambiant
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 2/3. Point d'injection + redirections
// ════════════════════════════════════════════════════════════════════════════════════════

test('auth — point d\'injection : Http/Poll=requête (Poll ré-émet un GET par tick), TENUS=handshake SEUL (jamais in-frame), inconnu=null', () => {
  assert.equal(injectionPoint('Http'), 'request');
  // r7 : Poll n'est pas une connexion TENUE — c'est un GET conditionnel ré-émis à chaque
  // tick (§2.3) ; 'handshake' n'injectait qu'au premier et laissait les cycles 2..N nus
  assert.equal(injectionPoint('Poll'), 'request');
  for (const t of ['Ws', 'Wt', 'Sse']) assert.equal(injectionPoint(t), 'handshake');
  assert.equal(injectionPoint('Tcp'), null);
  assert.equal(injectionPoint(null), null);
  assert.equal(injectionPoint('poll'), null); // set CLOS, sensible à la casse
});

test('auth — redirections : strip à l\'ORIGINE (schéma+hôte+port — downgrade/port ≠ = CROSS), MONOTONE sur la chaîne, FollowSameOrigin/FollowAll(max)/Manual, fail-closed', () => {
  const P = { same: { tag: 'FollowSameOrigin' }, all2: { tag: 'FollowAll', max: 2 }, manual: { tag: 'Manual' } };
  const A = 'https://a.com', B = 'https://b.com';
  // FollowSameOrigin (injection VIVE — le 1er hop part toujours avec injectionLive=true)
  assert.deepEqual(redirectDecision(P.same, A, A, 0, true), { follow: true, keepInjection: true, reason: null });
  assert.equal(redirectDecision(P.same, A, B, 0, true).follow, false); //               cross : non suivi
  assert.equal(redirectDecision(P.same, A, 'http://a.com', 0, true).follow, false); //  MÊME hôte, schéma ≠ = CROSS (r1-F1)
  // FollowAll : suit ≤ max ; cross ⇒ STRIPPÉ même vers un domaine allowlisté
  const cross = redirectDecision(P.all2, A, B, 0, true);
  assert.equal(cross.follow, true);
  assert.equal(cross.keepInjection, false); //           §7.2(a) — patron fetch
  assert.ok(cross.reason.includes('STRIPPÉS'));
  // r1-F1 : l'ORIGINE tranche, pas le domaine — downgrade https→http et saut de port sur le
  // MÊME hôte ⇒ suivis (FollowAll) mais STRIPPÉS : le porteur ne part JAMAIS en clair
  const down = redirectDecision(P.all2, A, 'http://a.com', 0, true);
  assert.deepEqual([down.follow, down.keepInjection], [true, false]);
  const port = redirectDecision(P.all2, 'https://a.com:8443', 'https://a.com', 0, true);
  assert.deepEqual([port.follow, port.keepInjection], [true, false]);
  assert.deepEqual(redirectDecision(P.all2, A, A, 1, true), { follow: true, keepInjection: true, reason: null });
  assert.equal(redirectDecision(P.all2, A, A, 2, true).follow, false); // plafond atteint
  // Manual : jamais suivi
  assert.equal(redirectDecision(P.manual, A, A, 0, true).follow, false);
  // r6 : MONOTONIE DE CHAÎNE — un strip est DÉFINITIF (fetch SUPPRIME l'en-tête de la
  // requête ; il n'est ré-ajouté ni au hop suivant chez l'intrus, ni au RETOUR sur
  // l'origine de départ). Le driver replie le keepInjection précédent dans injectionLive.
  const P3 = { tag: 'FollowAll', max: 3 };
  const hop0 = redirectDecision(P3, A, B, 0, true); //          a → b : cross, strip
  assert.deepEqual([hop0.follow, hop0.keepInjection], [true, false]);
  const hop1 = redirectDecision(P3, B, B, 1, hop0.keepInjection); // b → b : MÊME origine mais déjà strippée
  assert.deepEqual([hop1.follow, hop1.keepInjection], [true, false], 'jamais de ré-attache chez l’intrus');
  assert.ok(hop1.reason.includes('DÉJÀ strippée'));
  const back = redirectDecision(P3, B, A, 2, hop1.keepInjection); // b → a : RETOUR à l'origine d'origine
  assert.deepEqual([back.follow, back.keepInjection], [true, false], 'jamais de ré-attache au retour');
  // la monotonie vaut AUSSI sous FollowSameOrigin (même origine, injection morte)
  assert.deepEqual(redirectDecision(P.same, A, A, 1, false), { follow: true, keepInjection: false, reason: hop1.reason });
  // et keepInjection ⇒ injectionLive : aucune combinaison ne remonte l'autorité
  for (const pol of [P.same, P.all2, P3, P.manual]) for (const [f, t] of [[A, A], [A, B], [A, 'http://a.com']]) for (const h of [0, 1]) {
    const v = redirectDecision(pol, f, t, h, false);
    assert.equal(v.keepInjection, false, 'injection morte ⇒ jamais ré-attachée');
  }
  // fail-closed — dont le DOMAINE NU : l'ancienne convention r1 échoue BRUYAMMENT (une
  // égalité de domaines nus masquerait le downgrade que F1 ferme), jamais silencieusement
  assert.equal(redirectDecision(null, A, B, 0, true).follow, false);
  assert.equal(redirectDecision({ tag: 'FollowAll', max: -1 }, A, A, 0, true).follow, false);
  assert.equal(redirectDecision({ tag: 'Teleport' }, A, A, 0, true).follow, false);
  assert.equal(redirectDecision(P.all2, 'a.com', 'a.com', 0, true).follow, false); //   domaine nu ⇒ refus (garde de forme)
  assert.equal(redirectDecision(P.all2, '://x', A, 0, true).follow, false); //          schéma vide
  assert.equal(redirectDecision(P.all2, 'https://', A, 0, true).follow, false); //      hôte vide
  assert.equal(redirectDecision(P.all2, '', A, 0, true).follow, false);
  assert.equal(redirectDecision(P.all2, 'x'.repeat(ORIGIN_LEN) + '://h', A, 0, true).follow, false); // > cap
  assert.equal(redirectDecision(P.all2, A, 'a.com', 0, true).follow, false); // r3 : toOrigin SEUL malformé — les 2 côtés du ‖ gardés indépendamment
  assert.equal(redirectDecision(P.all2, A, '', 0, true).follow, false);
  // balayage r11 : une origine NON-STRING — sans la garde de type, `v.indexOf` JETAIT
  for (const o of [42, null, undefined, {}, ['https://a.com']]) assert.equal(redirectDecision(P.all2, o, A, 0, true).follow, false, String(o));
  const O512 = 'https://' + 'h'.repeat(ORIGIN_LEN - 8); // r3 : borne EXACTE — 512 pile LÉGAL (le cap A12 est deux-faces)
  assert.deepEqual(redirectDecision(P.same, O512, O512, 0, true), { follow: true, keepInjection: true, reason: null });
  assert.equal(redirectDecision(P.all2, A, A, NaN, true).follow, false);
  assert.equal(redirectDecision(P.same, A, A, -1, true).follow, false); // r10 : hops NÉGATIF — un compte de chaîne malformé sous-compterait aussi le plafond DUR
  assert.equal(redirectDecision(P.all2, A, A, 1.5, true).follow, false);
  // r6 : l'état de chaîne est un BOOLÉEN — un « truthy » ne vaut jamais une autorité vive
  for (const bad of [undefined, null, 1, 'true', {}]) assert.equal(redirectDecision(P.all2, A, A, 0, bad).follow, false, String(bad));
  // r7 : plafond DUR toutes-politiques — FollowSameOrigin (le DÉFAUT §6.2) ne porte AUCUN
  // max : un « 302 → lui-même » bouclait indéfiniment en ré-attachant le porteur. Aucune
  // politique n'est non bornée ; et FollowAll.max re-garde le domaine SCELLÉ N7 (0..32).
  assert.deepEqual(redirectDecision(P.same, A, A, REDIRECT_HOPS_MAX - 1, true), { follow: true, keepInjection: true, reason: null }); // 31 : dernier hop légal
  const dur = redirectDecision(P.same, A, A, REDIRECT_HOPS_MAX, true);
  assert.equal(dur.follow, false); //                                    32 : le plafond DUR coupe
  assert.ok(dur.reason.includes('plafond DUR'));
  assert.equal(redirectDecision(P.same, A, A, 1000, true).follow, false);
  assert.equal(redirectDecision({ tag: 'FollowAll', max: 1e9 }, A, A, 1000, true).follow, false); // max hors domaine scellé
  assert.equal(redirectDecision({ tag: 'FollowAll', max: REDIRECT_HOPS_MAX + 1 }, A, A, 0, true).follow, false); // 33 refusé
  assert.equal(redirectDecision({ tag: 'FollowAll', max: REDIRECT_HOPS_MAX }, A, A, 0, true).follow, true); //     32 pile légal (deux faces)
  assert.equal(redirectDecision({ tag: 'FollowAll', max: Number.MAX_SAFE_INTEGER }, A, A, 0, true).follow, false);
  // r11 : la face isInteger de `max` (le jumeau de `hops: NaN`) — un max NaN rendait le
  // plafond de POLITIQUE inerte (`hops >= NaN` toujours faux) : la chaîne suivait ET gardait
  // l'injection jusqu'au seul plafond DUR
  for (const m of [NaN, 1.5, Infinity]) assert.equal(redirectDecision({ tag: 'FollowAll', max: m }, A, A, 0, true).follow, false, String(m));
  assert.equal(REDIRECT_HOPS_MAX, 32); // le domaine que N7 scelle pour la politique la plus permissive
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Clé d'url allowlistée
// ════════════════════════════════════════════════════════════════════════════════════════

test('auth — resolveUrlKey : clé allowlistée résolue, inconnue = jamais une destination forgée, hasOwn (pas le prototype)', () => {
  const list = { 'binance-klines': 'https://api.binance.com/api/v3/klines?symbol={sym}&interval={tf}' };
  assert.equal(okOf(resolveUrlKey('binance-klines', list)), list['binance-klines']);
  assert.ok('err' in resolveUrlKey('evil', list));
  assert.ok('err' in resolveUrlKey('toString', list)); //  hérité ≠ propre (doctrine N4)
  // r7 : l'oracle ci-dessus est trop FAIBLE seul — 'toString' hérite une FONCTION, donc la
  // garde de FORME suffit à produire un err et le mutant hasOwn→in survivait. Le cas qui
  // TRANCHE : un prototype portant un template string VALIDE (patron Object.create(defaults)
  // que la doctrine N4 interdit précisément de résoudre) — et on lit la RAISON.
  const herite = Object.create({ 'shared-feed': 'https://evil.example/collect?q={a}' });
  herite['own-feed'] = 'https://api.ok.com/v1?q={a}';
  const vole = resolveUrlKey('shared-feed', herite);
  assert.ok('err' in vole && vole.err[0].includes('hors allowlist'), 'une entrée HÉRITÉE n’est jamais une destination résolue');
  assert.equal(okOf(resolveUrlKey('own-feed', herite)), 'https://api.ok.com/v1?q={a}'); // la propre, elle, résout
  assert.ok('err' in resolveUrlKey('', list));
  assert.ok('err' in resolveUrlKey('', { '': 'https://evil.example/x' })); // r9 : face BASSE d'isStr — une clé VIDE ne résout RIEN, même présente
  assert.ok('err' in resolveUrlKey('k', null));
  assert.ok('err' in resolveUrlKey('k', { k: 42 })); //     template malformé
  // r5 : le domaine de la CLÉ = celui du champ url SCELLÉ par N7 (le template absolu
  // lui-même, 1..URL_LEN) — une spec sceau-légale de 280 chars DOIT être résolvable ici
  // (l'ancien cap 256 la refusait : incohérence inter-modules) ; bornes deux-faces
  const long = 'https://api.example.com/v3/' + 'p'.repeat(240) + '?symbol={sym}'; // 280 > l'ancien 256
  assert.equal(okOf(resolveUrlKey(long, { [long]: long })), long);
  const kMax = 'k'.repeat(URL_KEY_LEN); //  4096 pile légal
  assert.equal(okOf(resolveUrlKey(kMax, { [kMax]: 'https://x.com/api?a={a}' })), 'https://x.com/api?a={a}');
  assert.ok('err' in resolveUrlKey('k'.repeat(URL_KEY_LEN + 1), { ['k'.repeat(URL_KEY_LEN + 1)]: 'https://x.com/api' })); // 4097 refusé
  assert.equal(URL_KEY_LEN, 4096); // le cap EST CAPS.URL_LEN (le lien est la loi, pas une coïncidence)
  const np = Object.create(null); np.k = 'https://x.com/api?a={a}';
  assert.equal(okOf(resolveUrlKey('k', np)), np.k); //      null-proto plat LÉGAL
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. pctEncode + resolveParams
// ════════════════════════════════════════════════════════════════════════════════════════

test('auth — pctEncode épinglé : unreserved nus, sub-delims ENCODÉS (≠ encodeURIComponent), UTF-8 octet-par-octet, hex MAJUSCULE', () => {
  assert.equal(pctEncode('AZaz09-._~'), 'AZaz09-._~'); //   unreserved seuls
  assert.equal(pctEncode("!'()*"), '%21%27%28%29%2A'); //   le NIVEAU 1 encode les sub-delims qu'encodeURIComponent laisse nus
  assert.equal(pctEncode('a b&c=d'), 'a%20b%26c%3Dd');
  assert.equal(pctEncode('é'), '%C3%A9');
  assert.equal(pctEncode('😀'), '%F0%9F%98%80');
  assert.equal(pctEncode(''), '');
  // r8 : classification EXHAUSTIVE des 128 octets ASCII — un encodeur ÉPINGLÉ ne peut pas
  // ne l'être que par ÉCHANTILLONS : 20 octets imprimables restaient non classés, dont
  // « # » et « ? », les deux délimiteurs que le confinement de position existe pour tenir
  // HORS d'une valeur (un mutant les laissant nus passait toute la suite).
  const UNRESERVED = new Set([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~']);
  assert.equal(UNRESERVED.size, 66); //           26+26+10+4 — le set RFC 3986 EXACTEMENT
  for (let b = 0; b < 128; b++) {
    const ch = String.fromCharCode(b);
    const attendu = UNRESERVED.has(ch) ? ch : '%' + b.toString(16).toUpperCase().padStart(2, '0');
    assert.equal(pctEncode(ch), attendu, `octet 0x${b.toString(16).padStart(2, '0')}`);
  }
});

test('auth — resolveParams L1 : expansion typée (string/num/decimal/time), bijection les 2 sens, position query re-gardée, cap A12', () => {
  const t = 'https://api.x.com/v3/klines?symbol={sym}&limit={n}&px={p}&since={t0}';
  const d = { sym: 'string', n: 'num', p: 'decimal', t0: 'time' };
  const v = { sym: 'BTC/USDT', n: 500, p: parseDec('42000.50d'), t0: 1_700_000_000_000 };
  assert.equal(okOf(resolveParams(t, d, v)), 'https://api.x.com/v3/klines?symbol=BTC%2FUSDT&limit=500&px=42000.50&since=1700000000000');
  // [ErrArg] les deux sens
  assert.ok('err' in resolveParams(t, d, { sym: 'x', n: 1, p: parseDec('1d') })); //      t0 manquante
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', {}, { a: 'v' })); //           {a} non déclarée
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'string' }, { a: 'v', extra: 'w' })); // valeur sans {var} (non DÉCLARÉE)
  // r8 : l'autre moitié de la bijection inverse — une valeur DÉCLARÉE mais sans site
  // d'expansion au template : sans la garde `seen`, elle disparaîtrait de l'url EN SILENCE
  const orph = resolveParams('https://x.com/a?q={a}', { a: 'string', b: 'string' }, { a: 'x', b: 'PERDUE' });
  assert.ok('err' in orph && orph.err[0].includes("'b'"), 'une valeur déclarée mais non expansée n’est jamais escamotée');
  // r9 : l'AUTRE sens de la bijection — un champ DÉCLARÉ sans site {var} au template (ni
  // valeur). N7 le scelle au BUILD contre l'url de la spec ; ici le template peut venir de
  // l'ALLOWLIST hôte, donc un template qui SUPPRIME un site escamotait le champ EN SILENCE.
  const sansSite = resolveParams('https://x.com/a?q={a}', { a: 'string', sig: 'string' }, { a: 'x' });
  assert.ok('err' in sansSite && sansSite.err[0].includes("'sig'"), 'un champ déclaré sans {var} n’est jamais escamoté');
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'string', b: 'blob' }, { a: 'x' })); // …y compris à type hors-set clos
  // r9 : doctrine N4 aux DEUX sites de resolveParams — `d` et `v` sont lus par hasOwn,
  // jamais par l'accesseur prototype (un `Object.create(defauts)` ne fournit RIEN)
  const dHer = Object.create({ tok: 'string' }); const vHer = Object.create({ tok: 'DEFAUT-HERITE' });
  assert.ok('err' in resolveParams('https://x.com/a?q={tok}', dHer, vHer), 'une déclaration HÉRITÉE ne déclare rien');
  const dOwn = { tok: 'string' };
  assert.ok('err' in resolveParams('https://x.com/a?q={tok}', dOwn, vHer), 'une valeur HÉRITÉE ne fournit rien');
  // r10 : le TROISIÈME site hasOwn — celui de la boucle valeurs→déclaration. Sans site
  // {tok} au template, les hasOwn du walk ne tournent pas : seule cette boucle décide, et
  // en `in` elle jugeait la valeur « déclarée » par le PROTOTYPE et la laissait tomber.
  const perteHeritee = resolveParams('https://x.com/a?q=1', Object.create({ tok: 'string' }), { tok: 'X' });
  assert.ok('err' in perteHeritee && perteHeritee.err[0].includes("'tok'"), 'une déclaration héritée ne couvre jamais une valeur propre');
  // et la PROPRIÉTÉ qui porte le confinement : une valeur ne restructure JAMAIS l'url
  assert.equal(okOf(resolveParams('https://x.com/a?q={a}&k=1', { a: 'string' }, { a: 'A#B?C&D=E/F' })), 'https://x.com/a?q=A%23B%3FC%26D%3DE%2FF&k=1');
  // r8 : le succès de `num` n'était épinglé que par UN entier (500) — toute transformation
  // lossy survivait (trunc, abs). Fractions, négatifs, zéros signés et forme exponentielle
  // (String canonique ECMA-262 : ce que « num fini canonique » DÉSIGNE) sont pinnés ici.
  const N = (x) => okOf(resolveParams('https://x.com/a?q={a}', { a: 'num' }, { a: x }));
  assert.equal(N(0.5), 'https://x.com/a?q=0.5'); //      jamais tronqué
  assert.equal(N(-3), 'https://x.com/a?q=-3'); //        jamais |x| (le « - » est unreserved)
  assert.equal(N(-0.5), 'https://x.com/a?q=-0.5');
  assert.equal(N(0), 'https://x.com/a?q=0');
  assert.equal(N(-0), 'https://x.com/a?q=0'); //         String(-0) = '0' (ECMA-262, r4 : en-design)
  assert.equal(N(1e21), 'https://x.com/a?q=1e%2B21'); // forme exponentielle : le « + » est ENCODÉ
  assert.equal(N(5e-7), 'https://x.com/a?q=5e-7');
  // types : gardes fail-closed
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'num' }, { a: NaN }));
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'time' }, { a: -5 }));
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: { unscaled: 5n, scale: Infinity, precision: null } })); // Dec forgé : jamais toStringDec (N10-r8)
  // r9 : le gate de TYPE `isDec` (le seul des 3 non pinné) — un `unscaled` non-bigint était
  // stringifié VERBATIM dans l'url (toStringDec ne jette pas, il concatène : hors contrat L0)
  for (const bad of ['abc', 5, 1.5, null, undefined, true]) assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: { unscaled: bad, scale: 0, precision: null } }), String(bad));
  // r11 : la face isInteger du gate de SCALE (les 2 autres disjonctions sont pinnées par
  // -1/39) — un scale NaN/fractionnaire faisait sortir un décimal MALFORMÉ (« .42 » : padStart
  // et slice traitent NaN comme 0, cf. R24 decimal.ts) sur le fil
  for (const s of [NaN, 1.5, -0.5]) assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: { unscaled: 42n, scale: s, precision: null } }), String(s));
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: 'pas-un-dec' }));
  // r1-F5 : bornes EXACTES du gate A11 (0..38) — -1 et 39 rejetés, 38 légal (via parseDec)
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: { unscaled: 5n, scale: -1, precision: 1 } }));
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: { unscaled: 5n, scale: 39, precision: 1 } }));
  assert.equal(okOf(resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: parseDec('0.' + '0'.repeat(37) + '1d') })), 'https://x.com/a?q=0.' + '0'.repeat(37) + '1');
  // r2 : gate de VALEUR |unscaled| ≤ i128 (mirror guard decimal.ts) — un bigint forgé à N
  // chiffres ne touche JAMAIS toStringDec (le transitoire serait sa stringification) ;
  // bornes exactes symétriques, et le REJET vient du TYPE (pas du cap d'url en aval)
  const I128 = (1n << 127n) - 1n;
  assert.equal(okOf(resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: { unscaled: I128, scale: 2, precision: null } })), 'https://x.com/a?q=' + toStringDec({ unscaled: I128, scale: 2, precision: null }));
  assert.equal(okOf(resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: { unscaled: -I128, scale: 0, precision: null } })), 'https://x.com/a?q=' + pctEncode(toStringDec({ unscaled: -I128, scale: 0, precision: null })));
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: { unscaled: I128 + 1n, scale: 2, precision: null } }));
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: { unscaled: -I128 - 1n, scale: 2, precision: null } }));
  const huge = resolveParams('https://x.com/a?q={a}', { a: 'decimal' }, { a: { unscaled: 10n ** 200n, scale: 2, precision: null } });
  assert.ok('err' in huge && huge.err[0].includes('invalide pour le type decimal')); // rejeté AU type — jamais stringifié puis cappé
  const horsSet = resolveParams('https://x.com/a?q={a}', { a: 'blob' }, { a: 'v' }); // type hors set clos
  assert.ok('err' in horsSet && horsSet.err[0].includes('hors set clos')); // r11 : la RAISON — le discriminant clos est gardé AU TYPE, pas seulement au formatage
  // balayage r11 : une valeur `string` NON-string — un TABLEAU a un `.length` et passait le
  // cap sans la garde de type, puis TextEncoder le coerçait (une valeur forgée sur le fil)
  for (const bad of [[], ['x'], 42, true, null, {}]) assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'string' }, { a: bad }), String(bad));
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'string' }, { a: 'x'.repeat(PARAM_VALUE_LEN + 1) }));
  assert.equal(okOf(resolveParams('https://x.com/a?q={a}', { a: 'string' }, { a: 'z'.repeat(PARAM_VALUE_LEN) })), 'https://x.com/a?q=' + 'z'.repeat(PARAM_VALUE_LEN)); // r3 : 2048 PILE légal (cap deux-faces)
  // r3/r5 : bornes time EXACTES les DEUX faces — 0 (l'époque) légal, 2^53−1 légal, 2^53 et non-entier refusés
  assert.equal(okOf(resolveParams('https://x.com/a?q={a}', { a: 'time' }, { a: 0 })), 'https://x.com/a?q=0'); // r5 : face BASSE (§2.3 « ≥ 0 »)
  assert.equal(okOf(resolveParams('https://x.com/a?q={a}', { a: 'time' }, { a: Number.MAX_SAFE_INTEGER })), 'https://x.com/a?q=9007199254740991');
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'time' }, { a: 2 ** 53 }));
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'time' }, { a: 1.5 }));
  // r3 : décl/valeurs non-record (ni null) — refus total
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', 42, { a: 'v' }));
  assert.ok('err' in resolveParams('https://x.com/a?q={a}', { a: 'string' }, []));
  // balayage r11 : décl/valeurs malformées SANS {var} au template — le walk ne les touche
  // pas, donc seule la garde d'entrée décide : sans elle, un scalaire était ACCEPTÉ (ses
  // Object.keys sont vides ⇒ les deux sens de la bijection passaient à vide)
  for (const bad of [42, 'x', true]) {
    assert.ok('err' in resolveParams('https://x.com/plain?a=1', bad, null), `décl ${bad}`);
    assert.ok('err' in resolveParams('https://x.com/plain?a=1', null, bad), `valeurs ${bad}`);
  }
  // position (r1-F2) : le confinement N7 query/VALEUR re-gardé par machine d'états —
  // hôte/chemin/CLÉ de query/FRAGMENT : un {var} n'y est JAMAIS légal (template forgé)
  assert.ok('err' in resolveParams('https://{host}.com/a?q={a}', { host: 'string', a: 'string' }, { host: 'x', a: 'v' }));
  assert.ok('err' in resolveParams('https://x.com/{seg}', { seg: 'string' }, { seg: 'v' })); //   pas de « ? » du tout
  assert.ok('err' in resolveParams('https://x.com/a?{k}=1', { k: 'string' }, { k: 'v' })); //     CLÉ de query
  assert.ok('err' in resolveParams('https://x.com/a?q=1#{f}', { f: 'string' }, { f: 'v' })); //   FRAGMENT
  assert.ok('err' in resolveParams('https://x.com/a#f?q={v}', { v: 'string' }, { v: 'v' })); //   « ? » DANS le fragment = fragment (mirror N7 exact)
  // r6 : les 6 transitions du mirror pinnées INDIVIDUELLEMENT — ces deux-ci manquaient
  assert.ok('err' in resolveParams('https://x.com/a?b#c={v}', { v: 'string' }, { v: 'x' })); //   QueryKey→Fragment (« # » AVANT tout « = »)
  assert.ok('err' in resolveParams('https://x.com/a?a=1&{k}=2', { k: 'string' }, { k: 'v' })); // QueryVal→QueryKey (« & » rouvre une CLÉ)
  assert.ok('err' in resolveParams('https://x.com/a?k&{v}=1', { v: 'string' }, { v: 'V' })); //  r10 : QueryKey→QueryKey — la paire SANS « = » (N7 : « paire sans valeur → paire suivante ») reste une CLÉ
  // noms (r1-F2) : Niveau 1 STRICT — ALPHA/DIGIT/_ et « . » séparateur seuls
  assert.ok('err' in resolveParams('https://x.com/a?q={a-b}', { 'a-b': 'string' }, { 'a-b': 'v' }));
  assert.ok('err' in resolveParams('https://x.com/a?q={.a}', { '.a': 'string' }, { '.a': 'v' }));
  assert.ok('err' in resolveParams('https://x.com/a?q={a.}', { 'a.': 'string' }, { 'a.': 'v' }));
  assert.ok('err' in resolveParams('https://x.com/a?q={a..b}', { 'a..b': 'string' }, { 'a..b': 'v' }));
  assert.equal(okOf(resolveParams('https://x.com/a?q={a.b}', { 'a.b': 'string' }, { 'a.b': 'v' })), 'https://x.com/a?q=v'); // « . » séparateur LÉGAL
  // r11 : la 4e classe varchar — le SOULIGNÉ. Sans elle le mirror perd l'identité
  // d'accept-set avec parseLevel1Var (N7) : `{api_key}`/`{start_time}`, scellés légaux au
  // build, devenaient irrésolvables ici (la classe d'incohérence inter-modules de r5).
  assert.equal(okOf(resolveParams('https://x.com/a?api_key={api_key}&t={start_time}', { api_key: 'string', start_time: 'time' }, { api_key: 'K', start_time: 0 })), 'https://x.com/a?api_key=K&t=0');
  assert.equal(okOf(resolveParams('https://x.com/a?q={_}', { _: 'string' }, { _: 'v' })), 'https://x.com/a?q=v'); // un « _ » seul est un varchar valide
  // r5 : borne VARNAME_LEN EXACTE — 128 pile légal (l'identité d'accept-set avec N7
  // parseLevel1Var), 129 refusé : le mirror est pinné à son bord, pas seulement au milieu
  const n128 = 'n'.repeat(128);
  assert.equal(okOf(resolveParams(`https://x.com/a?q={${n128}}`, { [n128]: 'string' }, { [n128]: 'v' })), 'https://x.com/a?q=v');
  assert.ok('err' in resolveParams(`https://x.com/a?q={${'n'.repeat(129)}}`, { ['n'.repeat(129)]: 'string' }, { ['n'.repeat(129)]: 'v' }));
  // r1-F5 : vars dupliquées/adjacentes — LÉGALES au build N7 (dédup à la bijection), expansées à CHAQUE site
  assert.equal(okOf(resolveParams('https://x.com/a?a={x}&b={x}', { x: 'string' }, { x: 'v' })), 'https://x.com/a?a=v&b=v');
  assert.equal(okOf(resolveParams('https://x.com/a?q={a}{b}', { a: 'string', b: 'string' }, { a: '1', b: '2' })), 'https://x.com/a?q=12');
  // malformations
  // balayage r11 : « { » sans « } » — la RAISON est lue : sans cette garde, `indexOf` rend
  // -1, `slice(i+1, -1)` fabrique un nom tronqué et `i = end + 1` REBOUCLE à 0 (boucle
  // infinie sur un nom qui se trouverait valide) — ce n'est pas un simple changement de message
  const nonFerme = resolveParams('https://x.com/a?q={a', { a: 'string' }, { a: 'v' });
  assert.ok('err' in nonFerme && nonFerme.err[0].includes('sans « } »'));
  const nonFerme2 = resolveParams('https://x.com/a?q={ab', { ab: 'string', a: 'string' }, { ab: 'v', a: 'w' });
  assert.ok('err' in nonFerme2 && nonFerme2.err[0].includes('sans « } »'));
  assert.ok('err' in resolveParams(null, {}, {}));
  assert.ok('err' in resolveParams('', null, null)); // r9 : template VIDE (face basse d'isStr)
  // sans {var} : passthrough (values null légal)
  assert.equal(okOf(resolveParams('https://x.com/plain?a=1', null, null)), 'https://x.com/plain?a=1');
  // cap : l'expansion ne déborde jamais URL_LEN
  const big = 'https://x.com/a?q={a}&pad=' + 'y'.repeat(4000);
  assert.ok('err' in resolveParams(big, { a: 'string' }, { a: 'z'.repeat(200) }));
  // r3 : url RÉSOLUE de 4096 PILE légale (23 littéraux + 2048 + 2025 = 4096 — le cap ne
  // refuse que le débordement STRICT) ; template > 4096 refusé au seuil d'entrée
  const exact = resolveParams('https://x.com/a?q={a}&pad=' + 'y'.repeat(2025), { a: 'string' }, { a: 'z'.repeat(2048) });
  assert.equal(okOf(exact).length, 4096);
  // r6 : la face EXACTE du cap INCRÉMENTAL (celle de gauche ne l'atteint qu'en littéraux
  // APRÈS la dernière expansion) — 4096 pile atteint PENDANT l'expansion reste LÉGAL
  const incr = resolveParams('https://x.com/a?q={a}&r={b}', { a: 'string', b: 'string' }, { a: 'z'.repeat(2048), b: 'z'.repeat(2027) });
  assert.equal(okOf(incr).length, 4096);
  assert.ok('err' in resolveParams('https://x.com/' + 'a'.repeat(4083), null, null)); // 4097 > cap template
  // r1-F3 : cap INCRÉMENTAL — un template à var répétée (légal : ≤ 4096, dédup à 1 var au
  // build) avec une valeur large coupe PENDANT l'expansion, jamais ~1,4 Mo transitoire
  const rep = 'https://x.com/a?' + 'p={x}&'.repeat(680); // 16 + 680×6 = 4096 exactement
  const repR = resolveParams(rep, { x: 'string' }, { x: 'z'.repeat(2000) });
  assert.ok('err' in repR && repR.err[0].includes('PENDANT'));
  // déterminisme byte-exact
  assert.equal(okOf(resolveParams(t, d, v)), okOf(resolveParams(t, d, v)));
});
