// src/flux/editor/doc-render.ts — LE renderer de fiche doc (M-doc, §10.5).
//
// « Un seul pipeline » : hover, `info` de complétion et (à terme) la signature-help riche
// rendent TOUS par cette fonction — la carte = titre + SIGNATURE DÉRIVÉE des specs (jamais
// authorée) + résumé FR + params nommés + exemple + voir-aussi. Texte via textContent
// UNIQUEMENT (jamais innerHTML sur de la donnée — même si la doc est first-party).

import type { DocRecord } from './doc-data.ts';
import { docOf } from './doc-data.ts';
import { BUILTIN_PARAM_SPECS, NAMESPACE_PARAM_SPECS, MATH_PRELUDE_NAMES } from '../lang/infer.ts';
import type { BuiltinParam } from '../lang/infer.ts';
import { sigDetail } from './completions.ts';
import { stdlibParamsOf } from '../lang/stdlib-fns.ts'; // c-1 LOW-6

// T2 (prélude plat, round 3) : le TITRE de carte dérive aussi du nom — sans ce pont,
// signatureLine('log') rendait « log » nu quand « math.log(x) » portait ses params.
const MATH_BARE: ReadonlySet<string> = new Set(MATH_PRELUDE_NAMES);

/** specs dérivées d'un nom documentable (builtin, ns.membre ou math NU — T2) — null pour
 * host ref/mot-clé. */
export function specsOf(name: string): readonly BuiltinParam[] | null {
  const raw = BUILTIN_PARAM_SPECS[name] ?? NAMESPACE_PARAM_SPECS[name]
    ?? (MATH_BARE.has(name) ? NAMESPACE_PARAM_SPECS[`math.${name}`] : undefined)
    ?? stdlibParamsOf(name); // c-1 LOW-6 : prélude fns (dérivé du def SSOT)
  return Array.isArray(raw) ? (raw as readonly BuiltinParam[]) : null;   // ceinture frontière (leçon H2)
}

/** la ligne de signature : noms AUTHORÉS s'ils existent, sinon les tokens dérivés (α, n?, …). */
export function signatureLine(name: string, rec: DocRecord | null): string {
  const specs = specsOf(name);
  if (!specs) return name;
  if (rec?.params && rec.params.length === specs.length) {
    return `${name}(${specs.map((s, i) => `${rec.params![i]}${s.opt ? '?' : ''}`).join(', ')})`;
  }
  return `${name}${sigDetail(specs) ?? '()'}`;
}

/** la carte DOM (hover / info de complétion). `lang` = langue du résumé (défaut fr). */
export function renderDocCard(name: string, lang: 'fr' | 'en' = 'fr'): HTMLElement | null {
  const rec = docOf(name);
  if (!rec) return null;
  const el = document.createElement('div');
  el.className = 'fxe-doc-card';
  const title = document.createElement('div');
  title.className = 'fxe-doc-sig';
  title.textContent = signatureLine(name, rec);
  el.appendChild(title);
  const sum = document.createElement('div');
  sum.className = 'fxe-doc-summary';
  sum.textContent = rec.summary[lang];
  el.appendChild(sum);
  if (rec.returns) {
    const ret = document.createElement('div');
    ret.className = 'fxe-doc-returns';
    ret.textContent = `→ ${rec.returns}`;
    el.appendChild(ret);
  }
  if (rec.example) {
    const ex = document.createElement('pre');
    ex.className = 'fxe-doc-example';
    ex.textContent = rec.example;
    el.appendChild(ex);
  }
  if (rec.seeAlso?.length) {
    const sa = document.createElement('div');
    sa.className = 'fxe-doc-seealso';
    sa.textContent = `Voir aussi : ${rec.seeAlso.join(', ')}`;
    el.appendChild(sa);
  }
  return el;
}
