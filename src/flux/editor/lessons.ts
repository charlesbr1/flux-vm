// src/flux/editor/lessons.ts — P6 : les LEÇONS GUIDÉES (§10.3).
//
// Une leçon = {énoncé, source de départ, ASSERTS CACHÉS, golden}. Le juge APPEND les asserts
// à la source de l'utilisateur et re-analyse : ✓ = compile-green du combiné (le « chemin
// golden » du design §10.3 — l'assert exige un SIGNAL, donc un nom manquant [ErrUnbound] ou
// un kind faux [ErrArg] rendent ✗ ; AUCUNE évaluation runtime en v1). Le `golden` de chaque
// leçon est une donnée de GATE : le test anti-dérive prouve « golden + asserts → ok » et
// « départ + asserts → pas done » — une leçon insoluble ne peut pas shipper.
//
// Le juge tourne SYNC main-thread (tension P5 assumée, documentée) : il ne court qu'à la
// cadence des analyses débouncées (120 ms idle), sur des docs de leçon minuscules, et
// seulement quand un panneau leçon est OUVERT — le chemin chaud de la frappe reste worker.

import { analyze } from './lang-service.ts';
import type { Analysis } from './lang-service.ts';

export interface Lesson {
  id: string;
  title: string;
  /** l'énoncé montré à l'utilisateur (1-3 phrases, impératives). */
  brief: string;
  /** la source de départ (chargée par « Repartir du début »). */
  start: string;
  /** les asserts CACHÉS (1..n lignes flux valides), appendus avant le re-analyze. */
  asserts: string;
  /** aide montrée quand le script compile mais que l'objectif n'est pas atteint. */
  hint: string;
  /** l'énoncé exige un tracé — le juge vérifie la présence d'un Plot. */
  requiresPlot?: boolean;
  /** P12 : l'énoncé exige une marque — le juge vérifie la présence d'un Mark. */
  requiresMark?: boolean;
  /** P12 : l'énoncé exige une entrée réglable DANS la définition de ce binding — le juge
   * marche l'AST du statement qui lie ce nom pour un nœud Input (input(…) est un CONSTRUIT
   * de la grammaire, pas un Call ; un grep textuel serait aveugle aux commentaires ; un
   * input posé AILLEURS ne nourrit pas l'indicateur demandé — passe 2 de revue). */
  requiresInputIn?: string;
  /** kinds ATTENDUS par binding — la vraie discrimination : `assert r <= 100` typecheck pour
   * N'IMPORTE quel r numérique (la comparaison est un signal), mais un RSI est un `osc` ;
   * l'attente lie l'objectif au SYSTÈME DE KINDS (r = close → todo, r = rsi(...) → done). */
  expects?: ReadonlyArray<{ name: string; k: string }>;
  /** une solution de référence — GATE anti-dérive (jamais montrée par l'UI v1). */
  golden: string;
}

export const LESSONS: readonly Lesson[] = [
  {
    id: 'rsi-borne',
    title: 'Un RSI borné',
    brief: 'Calcule un RSI de période 14 sur la clôture, nomme-le « r », et trace-le.',
    start: '// Leçon : définis r = un RSI 14 sur close, puis trace-le\n',
    asserts: 'assert r >= 0 "r est positif"\nassert r <= 100 "r est borné"',
    hint: 'il faut un binding nommé r, de kind oscillateur borné (rsi(close, 14)), et un plot',
    requiresPlot: true,
    expects: [{ name: 'r', k: 'osc' }],
    golden: 'r = rsi(close, 14)\nplot r',
  },
  {
    id: 'croisement',
    title: 'Un signal de croisement',
    brief: 'Définis deux moyennes « fast » (ema 9) et « slow » (ema 21), puis un signal « x » vrai quand fast est au-dessus de slow. Trace les deux moyennes.',
    start: '// Leçon : fast (ema 9), slow (ema 21), x = fast au-dessus de slow\n',
    asserts: 'assert x "x est le signal de croisement"',
    hint: 'x doit être un SIGNAL : la comparaison fast > slow en est un',
    requiresPlot: true,
    golden: 'fast = ema(close, 9)\nslow = ema(close, 21)\nx = fast > slow\nplot fast\nplot slow',
  },
  {
    id: 'bandes',
    title: 'Des bandes déstructurées',
    brief: 'Déstructure les bandes de Bollinger en « upper » et « lower » ({upper, lower} = …), et trace les deux bandes.',
    start: '// Leçon : {upper, lower} = bollinger(close, 20), puis trace les deux\n',
    asserts: 'assert upper >= lower "les bandes sont ordonnées"',
    hint: 'la déstructuration {upper, lower} = bollinger(close, 20) lie chaque bande à son nom',
    requiresPlot: true,
    expects: [{ name: 'upper', k: 'dim' }, { name: 'lower', k: 'dim' }],
    golden: '{upper, lower} = bollinger(close, 20)\nplot upper\nplot lower',
  },
  // ── P12 : les leçons « capacités de l'éditeur » ────────────────────────────
  {
    id: 'periode-reglable',
    title: 'Une période réglable',
    brief: 'Rends la période du RSI RÉGLABLE : remplace le littéral par input(14, 2..100) — le chart affichera un slider. Trace r.',
    start: '// Leçon : rends la période du RSI réglable avec input, puis trace r\n',
    asserts: 'assert r >= 0 "r vit"\nassert r <= 100 "r est borné"',
    hint: 'input(14, 2..100) à la place du littéral 14 rend la période réglable (slider sur le chart)',
    requiresPlot: true,
    requiresInputIn: 'r',
    expects: [{ name: 'r', k: 'osc' }],
    golden: 'r = rsi(close, input(14, 2..100))\nplot r',
  },
  {
    id: 'croisement-marque',
    title: 'Marque tes croisements',
    brief: 'Repars du croisement : fast (ema 9), slow (ema 21), x le signal — puis POSE une marque sur x (mark x), en plus des deux tracés.',
    start: '// Leçon : fast, slow, x = fast > slow, puis mark x et les deux plots\n',
    asserts: 'assert x "x est le signal de croisement"',
    hint: 'mark x pose une marque sur le chart à chaque barre où x est vrai',
    requiresPlot: true,
    requiresMark: true,
    golden: 'fast = ema(close, 9)\nslow = ema(close, 21)\nx = fast > slow\nplot fast\nplot slow\nmark x',
  },
  {
    id: 'tunnel-ema',
    title: 'Un tunnel de moyennes',
    brief: 'Construis un tunnel : « up » = ema 20 du PLUS HAUT (high), « down » = ema 20 du PLUS BAS (low), et trace les deux.',
    start: '// Leçon : up = lissage du plus haut, down = lissage du plus bas, trace les deux\n',
    asserts: 'assert up >= down "le tunnel est ordonné"',
    hint: 'les séries high et low existent comme close — ema(high, 20) lisse le plus haut',
    requiresPlot: true,
    expects: [{ name: 'up', k: 'dim' }, { name: 'down', k: 'dim' }],
    golden: 'up = ema(high, 20)\ndown = ema(low, 20)\nplot up\nplot down',
  },
];

export interface LessonState {
  status: 'errors' | 'todo' | 'done';
  detail: string;
}

/** P12 : présence d'un nœud AST de ce `kind` quelque part dans le programme — marche
 * STRUCTURELLE générique (robuste à l'évolution de la grammaire : on ne connaît pas la
 * liste des porteurs d'expressions). Programmes de leçon minuscules. */
function hasNodeKind(root: unknown, kind: string): boolean {
  const seen = new Set<object>();
  const visit = (v: unknown): boolean => {
    if (!v || typeof v !== 'object' || seen.has(v)) return false;
    seen.add(v);
    if (Array.isArray(v)) return v.some(visit);
    if ((v as { kind?: unknown }).kind === kind) return true;
    return Object.values(v).some(visit);
  };
  return visit(root);
}

/** juge une leçon contre l'ANALYSE COURANTE (celle du core — jamais une seconde vérité pour
 * la partie visible) : erreurs → 'errors' ; objectif → re-analyze(source + asserts). */
export function judgeLesson(lesson: Lesson, a: Analysis): LessonState {
  if (!a.ok) return { status: 'errors', detail: 'corrige d’abord les erreurs de compilation' };
  if (lesson.requiresPlot && !a.program.stmts.some((s) => s.kind === 'Plot')) {
    return { status: 'todo', detail: 'il manque un tracé — ajoute un plot' };
  }
  if (lesson.requiresMark && !a.program.stmts.some((s) => s.kind === 'Mark')) {
    return { status: 'todo', detail: 'il manque une marque — ajoute un mark' };
  }
  if (lesson.requiresInputIn) {
    const b = a.bindings.find((x) => x.name === lesson.requiresInputIn);
    const stmt = b ? a.program.stmts.find((s) => s.from <= b.stmtSpan.from && b.stmtSpan.to <= s.to) : undefined;
    if (!stmt || !hasNodeKind(stmt, 'Input')) {
      return { status: 'todo', detail: `il faut un input(…) dans la définition de « ${lesson.requiresInputIn} » — c’est lui qui crée le slider` };
    }
  }
  for (const ex of lesson.expects ?? []) {
    const b = a.bindings.find((x) => x.name === ex.name);
    if (!b || b.kind.k !== ex.k) return { status: 'todo', detail: lesson.hint };
  }
  const sep = a.source.length === 0 || a.source.endsWith('\n') ? '' : '\n';
  const combined = analyze(a.source + sep + lesson.asserts + '\n');
  return combined.ok
    ? { status: 'done', detail: 'objectif atteint' }
    : { status: 'todo', detail: lesson.hint };
}
