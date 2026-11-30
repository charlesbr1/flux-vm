// src/flux/editor/probe.ts — P2 : la SONDE de valeurs ambiantes + time-travel (§10.2.1 mvts 1-2, 5-6).
//
// « Les valeurs SOUS le curseur de données » : à la barre B (crosshair du chart, ou la
// dernière barre en mode live), chaque binding top-level PLOTTÉ montre sa valeur — dans les
// inlays (⟦kind · v⟧, M-ide) et au hover — et se pilote : ◂/▸ pas-à-pas, saut « prochaine
// barre vraie » d'un binding signal. LECTURE chart-side par le bridge (instanceSeriesWindow →
// indicators.zSeries : byte-identique au rendu, JAMAIS un second compute). Un binding non
// plotté n'a pas de série chart-side → pas de valeur (v1 honnête, frontière nommée).
//
// Architecture D3 : contrôleur PUR testable node (bridge fake) + bande DOM mince. La barre :
// `bar === null` = LIVE (dernière barre) ; le crosshair la fixe (sticky au dernier survol) ;
// ◂/▸ décalent ; « ● » revient au live. Les rafales crosshair sont throttlées (~30 ms).

import type { Analysis } from './lang-service.ts';
import type { PreviewController } from './preview.ts';

// ── le bridge de lecture (le realBridge du shell le satisfait ; fake dans les tests) ──

export interface ProbeBridge {
  /** le SINK d'un type enregistré : span SOURCE du statement (le join éditeur — les noms de
   * séries ne portent PAS les bindings : `plot r` nomme sa colonne 'v', frontière v1 du dag)
   * + les noms de colonnes (seriesNames, indexés comme les exprs du plot). null si inconnu. */
  sinkInfoOf?(type: string): { from: number; to: number; seriesNames: string[] } | null;
  /** colonnes calculées (clées par NOM de série) d'une instance sur [a..b] + longueur totale n.
   * null si le chart ne peut pas servir (instance pas encore calculée, chart absent…). */
  readSeries?(instanceId: string, names: string[], a: number, b: number):
    { n: number; a: number; cols: Record<string, ArrayLike<number>> } | null;
  /** crosshair du chart → barre absolue. Rend le désabonnement. */
  onCrosshair?(cb: (bar: number) => void): () => void;
  /** frame chart rendue — relire (throttlé) : couvre la COURSE initiale (l'instance de preview
   * n'est calculée qu'au reRender async suivant) ET les ticks live (la dernière barre change). */
  onRendered?(cb: () => void): () => void;
}

export interface ProbeReading { name: string; value: number; signal: boolean }

export interface ProbeSnapshot {
  /** la barre AFFICHÉE (résolue : live ⇒ n-1), ou null si rien n'est lisible. */
  bar: number | null;
  /** true = mode live (suit la dernière barre). */
  live: boolean;
  /** longueur série connue (0 = inconnue — bande désactivée). */
  n: number;
  readings: ProbeReading[];
}

export interface ProbeController {
  state(): ProbeSnapshot;
  /** fixe la barre (clampée à [0, n-1]) — sort du mode live. */
  setBar(bar: number): void;
  /** décale de ±d depuis la barre affichée — sort du mode live. */
  step(d: number): void;
  /** revient au mode live (dernière barre). */
  goLive(): void;
  /** saute à la PROCHAINE barre où <name> est vrai (> 0) ; false si aucune. */
  jumpNext(name: string): boolean;
  /** les bindings signal sondables (cibles du saut). */
  signalNames(): string[];
  /** name → valeur FORMATÉE à la barre courante (consommé par inlays/hover M-ide). */
  ambient(): ReadonlyMap<string, string> | null;
  /** re-résout mapping + valeurs (le shell l'appelle n'est PAS nécessaire : auto sur preview). */
  refresh(): void;
  onChange(cb: () => void): () => void;
  dispose(): void;
}

/** format d'une valeur sondée : na, entier nu, sinon décimales par magnitude (zéros trimmés).
 * Un quasi-zéro NÉGATIF arrondi à zéro rend « 0 », jamais « -0 » (R-B NIT — hist MACD au
 * croisement). Number.isInteger(-0) capte le -0 littéral ; le post-arrondi capte -1e-7. */
export function fmtVal(v: number): string {
  if (!Number.isFinite(v)) return 'na';
  if (Number.isInteger(v)) return v === 0 ? '0' : String(v);
  const a = Math.abs(v);
  const s = a >= 100 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(4);
  const t = s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return Number(t) === 0 ? '0' : t;
}

export function createProbeController(deps: {
  bridge: ProbeBridge;
  preview: Pick<PreviewController, 'state' | 'analysis' | 'onChange'>;
  throttleMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}): ProbeController {
  const { bridge, preview } = deps;
  const throttleMs = deps.throttleMs ?? 30;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));

  let disposed = false;
  let bar: number | null = null;                             // null = live (dernière barre)
  let n = 0;
  let readings: ProbeReading[] = [];
  /** binding AFFICHÉ → { série MOTEUR, instance } — les deux noms diffèrent (`plot r` → 'v'). */
  let mapping: Array<{ name: string; series: string; instanceId: string; signal: boolean }> = [];
  const listeners = new Set<() => void>();
  const notify = (): void => { for (const cb of listeners) { try { cb(); } catch { /* listener fautif */ } } };

  /** re-résout binding → (instance, colonne) : JOIN PAR SPAN DE SINK — le def registre porte
   * le span du statement `plot` (dag.sinks[sinkIdx]) ≡ le span du PlotStmt de MON AST (même
   * abaissement) ; la colonne j suit exprs[j] (plots composés). Les NOMS de séries ne portent
   * pas les bindings (frontière v1 du dag : Ident-lié → 'v') — jamais un join par nom.
   * state().types[i] ↔ state().instances[i] : parallèles PAR CONSTRUCTION (run() bâtit la Map
   * en itérant r.types ; l'ordre d'insertion est préservé). */
  const refreshMapping = (): void => {
    mapping = [];
    const a = preview.analysis();
    const st = preview.state();
    if (!a || st.instances.length === 0) return;
    const infos: Array<{ instanceId: string; from: number; to: number; seriesNames: string[] }> = [];
    st.types.forEach((type, i) => {
      const instanceId = st.instances[i];
      if (instanceId === undefined) return;
      let info: { from: number; to: number; seriesNames: string[] } | null = null;
      try { info = bridge.sinkInfoOf?.(type) ?? null; } catch { info = null; }
      if (info) infos.push({ instanceId, ...info });
    });
    if (infos.length === 0) return;
    const bindingOf = new Map(a.bindings.filter((b) => !b.isDef).map((b) => [b.name, b]));
    for (const s of a.program.stmts) {
      if (s.kind !== 'Plot') continue;
      const hit = infos.find((x) => x.from === s.from && x.to === s.to);
      if (!hit) continue;                                    // sink non présentable / non previewé
      s.exprs.forEach((e0, j) => {
        let e = e0;
        while (e.kind === 'Clock') e = e.receiver;           // @"1d" transparent (même règle que le dag)
        if (e.kind !== 'Ident') return;
        const b = bindingOf.get(e.name);
        const series = hit.seriesNames[j];
        if (!b || !series || mapping.some((m) => m.name === e.name)) return; // re-plot du même binding : valeurs identiques
        mapping.push({ name: e.name, series, instanceId: hit.instanceId, signal: b.kind.k === 'signal' });
      });
    }
  };

  /** lit toutes les valeurs mappées à la barre B (groupées par instance — un pull chacune). */
  const readAt = (b: number | null): void => {
    readings = [];
    if (mapping.length === 0 || !bridge.readSeries) { n = 0; notify(); return; }
    const byInst = new Map<string, string[]>();              // instance → SÉRIES moteur à tirer
    for (const m of mapping) {
      const arr = byInst.get(m.instanceId) ?? [];
      if (!arr.includes(m.series)) arr.push(m.series);
      byInst.set(m.instanceId, arr);
    }
    // 1) APPRENDRE n D'ABORD (pull barre 0, les DEUX chemins — R-B : une série qui
    // raccourcit ou un crosshair arrivé avant que n soit connu ne figent jamais une barre
    // hors-bornes : le clamp est AUTORITAIRE contre le n frais, avec write-back du sticky)
    let known = 0;
    for (const [inst, series] of byInst) {
      let probe0: ReturnType<NonNullable<ProbeBridge['readSeries']>> = null;
      try { probe0 = bridge.readSeries(inst, series.slice(0, 1), 0, 0); } catch { probe0 = null; }
      if (probe0 && probe0.n > 0) { known = probe0.n; break; }
    }
    if (known === 0) {                                       // rien de lisible (encore)
      n = 0;
      armRetry();
      notify();
      return;
    }
    // 2) cible clampée contre le n FRAIS + write-back (la barre sticky suit le raccourci)
    const at = b === null ? known - 1 : Math.max(0, Math.min(known - 1, Math.round(b)));
    if (b !== null && at !== b) bar = at;
    // 3) lire toutes les instances à la cible
    const values = new Map<string, number>();                // inst+série → valeur
    for (const [inst, series] of byInst) {
      let w: ReturnType<NonNullable<ProbeBridge['readSeries']>> = null;
      try { w = bridge.readSeries(inst, series, at, at); } catch { w = null; }
      if (!w) continue;
      known = Math.max(known, w.n);
      for (const sn of series) {
        const col = w.cols[sn];
        if (col && col.length >= 1) values.set(inst + ' ' + sn, Number(col[0]));
      }
    }
    n = known;
    for (const m of mapping) {
      const v = values.get(`${m.instanceId} ${m.series}`);
      if (v !== undefined) readings.push({ name: m.name, value: v, signal: m.signal });
    }
    // pas (encore) TOUT lisible → rattrapage borné — y compris le PARTIEL (une instance sur
    // deux calculée, ou probe0 ok puis vraie lecture refusée) : jamais un état bancal figé
    if (readings.length < mapping.length) armRetry();
    notify();
  };

  const clampBar = (b: number): number => Math.max(0, Math.min(n > 0 ? n - 1 : 0, Math.round(b)));
  const shownBar = (): number | null => (bar !== null ? bar : n > 0 ? n - 1 : null);

  // RETRY auto-armé (borné) : mapping présent mais rien de lisible — l'instance de preview
  // n'est calculée qu'au reRender ASYNC, et un swap de def sous le même type sert des
  // colonnes PÉRIMÉES jusqu'au repaint flux ; un chart STATIQUE n'émet plus de 'rendered'
  // (constaté e2e : renders=0) — le retry est donc le rattrapage PRIMAIRE, les événements
  // un simple raccourci. Budget re-armé à chaque refresh (jamais un poll infini sans chart).
  let retryTimer: unknown = null;
  let retriesLeft = 0;
  const armRetry = (): void => {
    if (disposed || retryTimer !== null || retriesLeft <= 0) return;
    retriesLeft--;
    retryTimer = setTimer(() => { retryTimer = null; readAt(bar); }, 250);
  };

  const refresh = (): void => {
    if (disposed) return;
    refreshMapping();
    retriesLeft = 12;                                        // ~3 s de rattrapage par (re)compile
    if (bar !== null && n > 0) bar = clampBar(bar);          // la série a pu raccourcir
    readAt(bar);
  };

  // crosshair : throttle trailing (les rafales de pointermove) — la DERNIÈRE barre gagne
  let pendingBar: number | null = null;
  let throttle: unknown = null;
  const onCross = (b: number): void => {
    if (disposed) return;
    pendingBar = b;
    if (throttle !== null) return;                           // trailing : un tir par fenêtre
    throttle = setTimer(() => {
      throttle = null;
      if (disposed || pendingBar === null) return;
      // BRUT — jamais clampé contre un n possiblement nul/périmé (R-B) : readAt clampe
      // AUTORITAIREMENT contre le n frais (write-back) ; un crosshair arrivé pendant le
      // chargement garde ainsi sa barre VOULUE une fois n connu, au lieu de figer 0
      bar = Math.max(0, Math.round(pendingBar));
      pendingBar = null;
      readAt(bar);
    }, throttleMs);
  };
  let unCross: (() => void) | null = null;
  try { unCross = bridge.onCrosshair?.((b) => onCross(b)) ?? null; } catch { unCross = null; }

  // frame rendue → relecture throttlée (trailing) : rattrape le premier compute async de la
  // preview (zSeries ok=false au refresh initial) + suit les ticks live à la dernière barre
  let renderTimer: unknown = null;
  const onRenderedCb = (): void => {
    if (disposed || renderTimer !== null) return;
    retriesLeft = Math.max(retriesLeft, 4);                  // une frame = le chart VIT — ré-alimente le rattrapage
    renderTimer = setTimer(() => {
      renderTimer = null;
      if (disposed) return;
      readAt(bar);
    }, Math.max(throttleMs, 120));
  };
  let unRendered: (() => void) | null = null;
  try { unRendered = bridge.onRendered?.(onRenderedCb) ?? null; } catch { unRendered = null; }

  const unPreview = preview.onChange(() => {
    if (preview.state().status === 'ok') refresh();          // recompile → nouveau mapping + relecture
  });
  refresh();

  return {
    state: () => ({ bar: shownBar(), live: bar === null, n, readings: [...readings] }),
    setBar(b: number): void {
      if (disposed || n === 0) return;
      bar = clampBar(b);
      readAt(bar);
    },
    step(d: number): void {
      if (disposed || n === 0) return;
      const cur = shownBar();
      if (cur === null) return;
      bar = clampBar(cur + d);
      readAt(bar);
    },
    goLive(): void {
      if (disposed) return;
      bar = null;
      readAt(null);
    },
    jumpNext(name: string): boolean {
      if (disposed || !bridge.readSeries || n === 0) return false;
      const m = mapping.find((x) => x.name === name);
      if (!m) return false;
      const from = (shownBar() ?? n - 1) + 1;
      if (from > n - 1) return false;
      let w: ReturnType<NonNullable<ProbeBridge['readSeries']>> = null;
      try { w = bridge.readSeries(m.instanceId, [m.series], from, n - 1); } catch { w = null; }
      const col = w?.cols[m.series];
      if (!col) return false;
      for (let i = 0; i < col.length; i++) {
        const v = Number(col[i]);
        if (Number.isFinite(v) && v > 0) { bar = from + i; readAt(bar); return true; }
      }
      return false;
    },
    signalNames: () => mapping.filter((m) => m.signal).map((m) => m.name),
    ambient(): ReadonlyMap<string, string> | null {
      if (readings.length === 0) return null;
      const out = new Map<string, string>();
      for (const r of readings) out.set(r.name, fmtVal(r.value));
      return out;
    },
    refresh,
    onChange(cb: () => void): () => void {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    dispose(): void {
      disposed = true;
      if (throttle !== null) { clearTimer(throttle); throttle = null; }
      if (renderTimer !== null) { clearTimer(renderTimer); renderTimer = null; }
      if (retryTimer !== null) { clearTimer(retryTimer); retryTimer = null; }
      pendingBar = null;
      try { unCross?.(); } catch { /* bridge fautif */ }
      try { unRendered?.(); } catch { /* bridge fautif */ }
      unPreview();
      listeners.clear();
      mapping = [];
      readings = [];
    },
  };
}

// ── la bande de navigation (DOM mince — montée dans la tête du dock) ─────────

export interface ProbeStrip { render(): void; dispose(): void }

export function createProbeStrip(host: HTMLElement, probe: ProbeController): ProbeStrip {
  host.classList.add('fxe-probe');
  host.innerHTML = '';
  const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, txt?: string): HTMLElementTagNameMap[K] => {
    const el = document.createElement(tag);
    el.className = cls;
    if (txt !== undefined) el.textContent = txt;
    host.appendChild(el);
    return el;
  };
  const back = mk('button', 'fxe-btn fxe-probe-back', '◂'); back.type = 'button'; back.title = 'Barre précédente';
  const barIn = mk('input', 'fxe-probe-bar');
  barIn.type = 'number'; barIn.min = '0'; barIn.setAttribute('aria-label', 'Barre sondée');
  const fwd = mk('button', 'fxe-btn fxe-probe-fwd', '▸'); fwd.type = 'button'; fwd.title = 'Barre suivante';
  const liveBtn = mk('button', 'fxe-btn fxe-probe-live', '●'); liveBtn.type = 'button'; liveBtn.title = 'Suivre la dernière barre';
  const sigSel = mk('select', 'fxe-probe-sig'); sigSel.setAttribute('aria-label', 'Binding signal à chercher');
  const jumpBtn = mk('button', 'fxe-btn fxe-probe-jump', '⏭'); jumpBtn.type = 'button'; jumpBtn.title = 'Prochaine barre vraie';

  back.addEventListener('click', () => probe.step(-1));
  fwd.addEventListener('click', () => probe.step(1));
  liveBtn.addEventListener('click', () => probe.goLive());
  barIn.addEventListener('change', () => {
    const v = Number(barIn.value);
    if (barIn.value.trim() !== '' && Number.isFinite(v)) probe.setBar(v); else render();
  });
  jumpBtn.addEventListener('click', () => { if (sigSel.value) jumpBtn.classList.toggle('fxe-probe-miss', !probe.jumpNext(sigSel.value)); });

  const render = (): void => {
    const st = probe.state();
    host.hidden = st.n === 0;
    if (host.hidden) return;
    barIn.max = String(st.n - 1);
    barIn.value = st.bar !== null ? String(st.bar) : '';
    liveBtn.setAttribute('aria-pressed', String(st.live));
    const sigs = probe.signalNames();
    if (sigs.join(' ') !== [...sigSel.options].map((o) => o.value).join(' ')) {
      sigSel.innerHTML = '';
      for (const s of sigs) {
        const opt = document.createElement('option');
        opt.value = s; opt.textContent = s;
        sigSel.appendChild(opt);
      }
    }
    const hasSig = sigs.length > 0;
    sigSel.hidden = !hasSig;
    jumpBtn.hidden = !hasSig;
  };
  const un = probe.onChange(render);
  render();

  return {
    render,
    dispose() { un(); host.innerHTML = ''; host.hidden = true; },
  };
}
