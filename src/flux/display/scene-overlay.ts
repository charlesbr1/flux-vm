// src/flux/display/scene-overlay.ts — P3-T3.c (2/2) : le RUNTIME overlay — possession
// du cycle plan→scène→draws→renderer. La pièce entre le pack flux (openFluxPack().
// scenePlan + colonnes du sink 'feed') et les kernels T3.b : compile UNE fois,
// matérialise/avance au rythme des données, packe au rythme (données ∪ vue), REJOUE
// au rythme des frames avec la politique d'upload de DP-4 (streams keyés — un frame
// steady re-sert les octets cachés en 'skip', zéro writeBuffer).
//
// Invalidation (v1, consignée) : dataDirty (setPlan/advance) OU vue ≠ lastVue ⇒
// repack (le pack est CPU-borné — cf. bench T3.a/T3.c) ; frame steady ⇒ 'skip'.
// L'optim différée (architecture prête — les draws sont DÉJÀ classés data/px) :
// re-servir les streams DATA-SPACE sous pan/zoom en ne repackant que les px.
//
// Le renderer est reçu STRUCTURELLEMENT (les 4 méthodes de draw — testable au mock,
// aveugle au reste) ; les textures des draws 'tex' viennent des hosts (atlas/assets).

import type { ScenePlan } from '../lang/draw.ts';
import { compileDrawProgram, materializeDrawScene, advanceDrawScene, programUsesSubPane, programUsesNonPriceAxis } from './draw-list.ts';
import type { DrawProgram, DrawScene, FeedCol } from './draw-list.ts';
import { packScene, rootOpOf } from './scene-pack.ts';
import type { NodePackState, SceneDraw, SceneHosts, SceneViewBox, DrawAnim } from './scene-pack.ts';
import type { DrawPV } from './draw-list.ts';
import { EFFECT_CH, EFFECT_KIND, BOUNCE_PX, PULSE_PX, SHAKE_PX, packSel, NOISE_WRAP, NOW_WRAP, ANIM_KIND, KCH, curveValue, noiseHash } from './scene-anim.ts';
import type { EffectTarget } from './scene-events.ts';
import { createSceneEventRuntime } from './scene-events.ts';
import type { SceneEventRuntime, SceneFire } from './scene-events.ts';

/** la surface de draw que l'overlay consomme (drawScene* du renderer T3.b — structurel). */
export interface SceneRendererLike {
  drawSceneShapes(cam: unknown, data: Float32Array, count: number, u: Record<string, unknown>): void;
  drawSceneSegs(cam: unknown, data: Float32Array, count: number, u: Record<string, unknown>): void;
  drawSceneTex(cam: unknown, data: Float32Array, count: number, u: Record<string, unknown>): void;
  /** T5V.b — la variante texture_external (vidéo zéro-copie) ; appelée SEULEMENT pour
   * un draw ext résolu (les fakes legacy sans ext ne la voient jamais). */
  drawSceneTexExt(cam: unknown, data: Float32Array, count: number, u: Record<string, unknown>): void;
  drawSceneMesh(cam: unknown, verts: Float32Array, vertCount: number, insts: Float32Array, count: number, u: Record<string, unknown>): void;
}

export interface FluxSceneOverlay {
  /** (re)charge le plan (null = éteint) + les colonnes feed (f64 maîtres OU f32/u32
   * display — FeedCol, zéro-copie). MÊME plan (identité) ⇒ re-matérialisation SANS
   * recompiler ni jeter les tessellations (le chemin re-run/cfg-changé). */
  setPlan(plan: ScenePlan | null, feeds: readonly FeedCol[], n: number): void;
  /** barres neuves (tick/backfill) — vues re-liées, dérivées en queue (O(Δ)). */
  advance(feeds: readonly FeedCol[], n2: number): void;
  /** rejoue la scène sur le renderer pour CETTE frame (dans le beginFrame de l'hôte). */
  render(r: SceneRendererLike, cam: unknown, view: SceneViewBox): void;
  /** T7.b b3b — vrai ssi le plan courant porte ≥ 1 coord d'axe sous-pane (le mount ÉTEND
   * alors le clip sous le plot ; sinon il clippe au rect prix, byte-identique). */
  usesSubPane(): boolean;
  /** le runtime d'événements (T4.a) — le mount y forge l'entrée ; picke sur les draws
   * PACKÉS courants (ce qui est à l'écran). */
  input(): SceneEventRuntime;
  /** résout la machine d'événements pour cette frame (coalescé rAF — appelé par le
   * mount AVANT render : on picke la frame affichée) puis APPLIQUE les actions
   * (T4.b — l'état de présentation nourrit le prochain pack). `nowMs` = l'horloge
   * rAF de présentation (TTL/cadences — injectable aux tests). */
  processInput(nowMs?: number): SceneFire[];
  /** compteurs d'instrumentation (patron frame-counters DP4-0). `packedOps` compte
   * les NŒUDS repackés (l'invalidation sélective T4.c se mesure là : un hover ne
   * repacke que les nœuds hover-dépendants, jamais la scène). */
  counters(): { packs: number; skips: number; draws: number; packedOps: number };
  /** T4.c — la boucle rAF du mount doit-elle tourner sans input (TTL/effets/rate/
   * every-ms) ? Délègue au runtime d'événements. */
  needsFrames(): boolean;
  dispose(): void;
}

const viewEq = (a: SceneViewBox | null, b: SceneViewBox): boolean =>
  a !== null && a.i0 === b.i0 && a.i1 === b.i1 && a.sx === b.sx && a.tx === b.tx &&
  a.sy === b.sy && a.ty === b.ty && a.rect.x === b.rect.x && a.rect.y === b.rect.y &&
  a.rect.w === b.rect.w && a.rect.h === b.rect.h;

/** T7.j.2 (replay-on-toggle) — clé numérique d'identité (op, row) : op·2^32 + row, exacte
 * en f64 (rows ≥ 0 < 2^32, ops petits ; l'op −1 du voile fx reste unique par construction)
 * — jamais une string per-frame sur le chemin chaud. */
const OP_ROW_KEY = 0x100000000;

export function createFluxSceneOverlay(hosts: SceneHosts): FluxSceneOverlay {
  let prog: DrawProgram | null = null;
  let scene: DrawScene | null = null;
  let draws: SceneDraw[] = [];
  let lastView: SceneViewBox | null = null;
  let dataDirty = true;
  // T4.c — draws par BUCKET d'op (op −1 = effets, TOUJOURS aplati en dernier) : le
  // repack PARTIEL remplace des buckets, l'ordre peintre = ops croissants (l'ordre de
  // document du pack). Clés de stream STABLES par (op, row, seq) — les clés
  // positionnelles T3 shiftaient tout au moindre toggle. freshOps = ops (re)packés
  // depuis le dernier render (leur upload est PLEIN, le reste re-sert 'skip').
  let buckets = new Map<number, SceneDraw[]>();
  let freshOps = new Set<number>();
  // ── T5.c — l'état du COMPOSITEUR ──────────────────────────────────────────
  // époque du plan (t0 des programmes RETENUS — un même-plan re-matérialisé la GARDE,
  // cohérent avec l'état d'événements T4) ; posée au premier render (lastNowMs du
  // runtime — AUCUNE API neuve, le mount appelle processInput(ts) avant render).
  let epochMs: number | null = null;
  /** programmes FINIS settlés PER-RANGÉE (genRef → rangée → t0 AU settle — purge r3 :
   * les éphémères ont un t0 per-instance, la première settlée ne force plus ses
   * cadettes ; un t0 re-basé [respawn/latch re-armé] dé-settle = replay) : plus de
   * slot pour la rangée, bake au genBase = la loi du settle — le pick redevient exact. */
  const settled = new Map<DrawPV, Map<number, number>>();
  /** T7.j.2 (replay-on-toggle) — époque d'APPARITION per-(op,row) : `prevPresent` = les
   * identités présentes au DERNIER pack ; `shownAt` = le nowMs du pack où l'identité est
   * (ré)apparue. Un nœud RETENU when-togglé re-montré reçoit ainsi un t0 RE-BASÉ (routé
   * au replay-path plus bas) : `sT0 !== t0` fire ⇒ sa courbe finie REJOUE côté a ; les
   * périodiques/vifs (throb/wave/now/rand) re-ancrent φ/elapsed (fork B1 owner :
   * ré-apparition = époque fraîche du nœud). Toujours-présent ⇒ stampé UNE fois au 1er
   * pack (= epochMs à la 1re frame) ⇒ byte-identique. L'ÉPHÉMÈRE garde t0Ms prioritaire
   * (bornMs per-instance). epochMs global JAMAIS touché (doctrine même-plan §3). Vidé à
   * setPlan(null)/plan-neuf/dispose (jamais un fantôme d'époque). */
  const shownAt = new Map<number, number>();
  let prevPresent = new Set<number>();
  /** springs runtime : from/to/t0 par genRef (re-visés au dataChanged). */
  let springs = new Map<DrawPV, { from: number; to: number; t0: number }>();
  /** ops à re-baker au prochain render (le settle-rebake — patron scope T4.c). */
  let settlePending = new Set<number>();
  /** une animation a tourné à la dernière frame (needsFrames du compositeur). */
  let animLive = false;
  let lastRenderNow = 0;
  const effScratch = new Float32Array(16); // fa16 des draws SANS DrawAnim ciblés par un effet
  const animCtx = { settled, springFrom: new Map<DrawPV, number>(), springLive: new Set<DrawPV>() }; // d4 — springLive : les refs EN VOL (le fold alpha d'un spring-opacity ne s'arme qu'en vol — immobile, l'opacité naturelle reste peinte)
  // re-vise les springs sur les données COURANTES (au setPlan/advance — le bord d'état)
  const retargetSprings = (): void => {
    if (!scene || !prog) return;
    for (const na of prog.anim) {
      if (!na) continue;
      for (const pr of na.progs) {
        if (!pr.needsRuntime) continue;
        const g = pr.genRef as { r: 'gen'; args: DrawPV[] };
        const a0 = g.args[0];
        const target = a0 && a0.r === 'col' && scene.n > 0 ? scene.cols[a0.c][scene.n - 1] : null;
        if (target === null || !Number.isFinite(target)) continue;
        const st = springs.get(pr.genRef);
        if (!st) { springs.set(pr.genRef, { from: target, to: target, t0: -1e15 }); animCtx.springFrom.set(pr.genRef, target); continue; }
        if (st.to !== target) {
          const u = pr.ms > 0 ? (lastRenderNow - st.t0) / pr.ms : 1;
          const cur = st.from + (st.to - st.from) * curveValue(ANIM_KIND.spring, 0, u);
          st.from = cur; st.to = target; st.t0 = lastRenderNow;
          animCtx.springFrom.set(pr.genRef, cur);
          animCtx.springLive.add(pr.genRef); // d4 — le spring VOLE (le fold alpha s'arme pour un spring-opacity)
        }
      }
    }
  };
  const pathCache = new Map<number, NodePackState>(); // tessellations par nœud (op) — invalidée avec le plan
  let nPacks = 0, nSkips = 0, nDraws = 0, nPackedOps = 0, nAnimDropped = 0; // T5.c — slots débordés au render (cap 3, purge r3 F2)

  const regroup = (flat: SceneDraw[]): Map<number, SceneDraw[]> => {
    const m = new Map<number, SceneDraw[]>();
    for (const d of flat) {
      const arr = m.get(d.op);
      if (arr) arr.push(d);
      else m.set(d.op, [d]);
    }
    return m;
  };
  const flatten = (): SceneDraw[] => {
    const ops = [...buckets.keys()].sort((a, b) => (a === -1 ? 1 : b === -1 ? -1 : a - b));
    const out: SceneDraw[] = [];
    for (const op of ops) for (const d of buckets.get(op)!) out.push(d);
    return out;
  };
  // T7.j.2 — détection d'apparition, APRÈS chaque pack (plein, scopé OU drain de settle) :
  // `buckets` tient TOUJOURS l'état COMPLET (hors-scope re-servis, in-scope frais) — AUCUNE
  // scope-awareness. Toute (op,row) présente absente de prevPresent VIENT D'APPARAÎTRE ⇒
  // shownAt stampée à nowMs (nowMs null [aucun battement encore] : présence suivie, stamp
  // omis — l'injection retombe sur epochMs, le monde pré-replay). Frames steady : jamais
  // appelée (zéro coût) ; le O(draws) per-pack est le grain établi (regroup/flatten).
  // DÉ-SETTLE à l'apparition (RETENUS seuls — l'éphémère est réconcilié par le wrapper
  // packScene via bornMs) : une marque de settle d'une (op,row) qui vient d'apparaître
  // date d'une monstration PRÉCÉDENTE ; or le pack de ré-apparition l'a bakée au settle
  // SANS re-attacher de slot (la loi du settle, pack:1766 skip) — le chemin re-armé
  // `sT0 !== t0` ne peut plus mordre (aucun slot au draw). Purger la marque + armer
  // settlePending : le drain re-packe AVEC slot (bake côté a) et t0 = shownAt ⇒ la
  // courbe finie REJOUE — la cadence EXACTE du re-armé établi (AN-12b : une frame au
  // repos précédent, octets continus, puis le re-vol côté a).
  const stampShown = (nowMs: number | null): void => {
    const sp = scene ? scene.prog : null;
    const present = new Set<number>();
    for (const arr of buckets.values()) {
      for (const d of arr) {
        const k = d.op * OP_ROW_KEY + d.row;
        if (nowMs !== null && !prevPresent.has(k)) {
          shownAt.set(k, nowMs);
          const na = sp && d.op >= 0 && !sp.ephemeralOps.has(d.op) ? sp.anim[d.op] : null;
          if (na) {
            for (const pr of na.progs) {
              const rows = settled.get(pr.genRef);
              if (rows?.delete(d.row)) {
                if (rows.size === 0) settled.delete(pr.genRef);
                settlePending.add(d.op);
              }
            }
          }
        }
        present.add(k);
      }
    }
    prevPresent = present;
  };
  // T4.a/b : le runtime d'événements picke sur les draws COURANTS (la frame affichée)
  // et évalue ses valeurs d'action contre la SCÈNE courante (dernière barre au fire)
  const events = createSceneEventRuntime(() => ({ draws, view: lastView, scene }));

  let lastPlan: ScenePlan | null = null;
  let usesSub = false; // T7.b b3b — le plan courant a-t-il un coord d'axe sous-pane (clip étendu) ?
  let usesNonPrice = false; // T7.b b3 purge A-r1 — … ou un coord vol/pane (repack sur changement de bande)
  return {
    setPlan(plan, feeds, n) {
      if (!plan) {
        lastPlan = null; prog = null; scene = null; draws = []; buckets = new Map(); freshOps.clear(); dataDirty = true; pathCache.clear(); events.setProgram(null); usesSub = false; usesNonPrice = false;
        shownAt.clear(); prevPresent.clear(); // T7.j.2 replay — tracking d'apparition purgé (scène éteinte)
        // purge r3 T5.c (MEDIUM fantôme) : une scène VIDÉE éteint le compositeur — sans
        // ces resets, animLive/settlePending restaient armés (render court-circuite sur
        // !scene, animLive ne se ré-évalue jamais) ⇒ needsFrames true à JAMAIS (rAF à vide).
        epochMs = null; settled.clear(); springs.clear(); animCtx.springFrom.clear(); animCtx.springLive.clear(); settlePending.clear(); animLive = false;
        return;
      }
      if (plan !== lastPlan || !prog) {
        pathCache.clear();
        prog = compileDrawProgram(plan);
        usesSub = programUsesSubPane(prog); // T7.b b3b — calculé 1× au compile
        usesNonPrice = programUsesNonPriceAxis(prog); // T7.b b3 purge A-r1 — idem (vol OU pane)
        lastPlan = plan;
        events.setProgram(prog); // plan NEUF seulement — le même-plan garde l'état (bords cond/hover, §1 table)
        // T5.c — plan NEUF = monde neuf : époque/settled/springs se rebâtissent
        epochMs = null;
        settled.clear();
        springs.clear();
        animCtx.springFrom.clear(); animCtx.springLive.clear();
        settlePending.clear();
        shownAt.clear(); prevPresent.clear(); // T7.j.2 replay — jamais un fantôme d'époque d'apparition au plan neuf
      }
      // MÊME plan : re-matérialisation fraîche (données/cfg changées — l'advance queue-
      // seule serait FAUSSE sur des colonnes ré-écrites) ; compile + tessellations gardées
      scene = materializeDrawScene(prog, feeds, n);
      dataDirty = true;
      events.dataChanged(scene); // bords cond/every-bars + TTL-barres (init = base sans fire)
      retargetSprings(); // T5.c — le bord d'état des springs (cible = feed @ lastBar)
    },
    advance(feeds, n2) {
      if (!scene) return;
      advanceDrawScene(scene, feeds, n2);
      dataDirty = true;
      events.dataChanged(scene);
      retargetSprings();
    },
    render(r, cam, view) {
      if (!scene) return;
      // T5.c — l'horloge du compositeur = le nowMs du DERNIER processInput (le mount
      // l'appelle avant render, contrat T4.a) ; l'époque se pose au premier battement.
      const nowMs = events.lastNow();
      if (epochMs === null && nowMs !== null) epochMs = nowMs;
      lastRenderNow = nowMs ?? lastRenderNow;
      const packsBefore = nPacks; // T7.j.2 — un pack tourne-t-il cette frame ? (drain settle / plein / scopé)
      // settle-rebake (patron scope) : les programmes FINIS arrivés à u ≥ 1 à la frame
      // précédente re-bakent leurs ops au genBase (pick exact) — UNE fois, puis silence.
      if (settlePending.size) {
        const part = packScene(scene, view, hosts, pathCache, events.presentation(), events.ephemerals(), settlePending, animCtx);
        for (const op of settlePending) buckets.delete(op);
        for (const [op, arr] of regroup(part)) buckets.set(op, arr);
        draws = flatten();
        for (const op of settlePending) freshOps.add(op);
        settlePending.clear();
        nPacks++;
      }
      const scope = events.consumeDirtyScope(); // TOUJOURS drainé (un || court-circuité le laisserait salir la steady suivante)
      // T7.b b3 (purge A-r1) — un coord vol/pane est pixel-baké ; si la scène en a un ET que le
      // domaine non-prix (maxV/bande) a changé (viewEq = prix seul ne le voit pas), REPACK pour
      // re-projeter — sinon le coord reste périmé (même classe que le pan-log, ruling owner FIX).
      const full = dataDirty || !viewEq(lastView, view)
        || (usesNonPrice && lastView != null && lastView.yAxisFp !== view.yAxisFp);
      if (full) {
        buckets = regroup(packScene(scene, view, hosts, pathCache, events.presentation(), events.ephemerals(), undefined, animCtx));
        freshOps = new Set(buckets.keys());
        draws = flatten();
        lastView = { ...view, rect: { ...view.rect } };
        dataDirty = false;
        nPacks++;
        nPackedOps += scene.prog.nodes.length;
      } else if (scope) {
        // T4.c — invalidation SÉLECTIVE (classes §7.2) : intersecte le scope sale avec
        // les stateDeps du programme ; l'opacité self-routée (alphaOnly) se met à jour
        // SANS repack (l'uniforme alphaMul est réécrit chaque frame par le renderer).
        const sp = scene.prog;
        const dirtyOps = new Set<number>();
        const onlyOpacity = scope.self !== null && scope.self.size === 1 && scope.self.has('opacity') && !scope.hover;
        let alphaTouched = false;
        for (let op = 0; op < sp.nodes.length; op++) {
          const dep = sp.stateDeps[op];
          if (!dep) continue;
          if (scope.hover && dep.hover) dirtyOps.add(op);
          if (scope.self && dep.selfFields.length && dep.selfFields.some((f) => scope.self!.has(f as 'opacity' | 'x' | 'y' | 'glow'))) {
            if (dep.alphaOnly && onlyOpacity) alphaTouched = true;
            else dirtyOps.add(op);
          }
        }
        if (scope.eph) for (const op of sp.ephemeralOps) dirtyOps.add(op);
        if (scope.fxOps) for (const op of scope.fxOps) dirtyOps.add(op); // d2 — le repack CIBLÉ du split-on-target (pose/expiration d'effet inst)
        if (scope.fx) dirtyOps.add(-1);
        if (dirtyOps.size) {
          const part = packScene(scene, view, hosts, pathCache, events.presentation(), events.ephemerals(), dirtyOps, animCtx);
          for (const op of dirtyOps) buckets.delete(op);
          for (const [op, arr] of regroup(part)) buckets.set(op, arr);
          draws = flatten();
          // purge r10-A (MEDIUM) : UNION, jamais un remplacement — le drain settlePending
          // de CETTE frame a déjà posé ses ops dans freshOps ; `new Set(dirtyOps)` les
          // JETAIT : les octets rebakés (côté b) restaient en 'skip', le GPU re-servait
          // le côté a slot éteint ⇒ pick ≠ paint PERSISTANT (needsFrames retombé) jusqu'au
          // prochain repack PLEIN. freshOps est vidé en fin de render — zéro report.
          for (const op of dirtyOps) freshOps.add(op);
          nPacks++;
          nPackedOps += dirtyOps.size;
        }
        if (alphaTouched) {
          const presO = events.presentation();
          for (const [op, arr] of buckets) {
            if (op >= 0 && sp.stateDeps[op]?.alphaOnly) {
              // per-DRAW (purge r1 : un template de pool PEUT être alphaOnly — la rangée
              // du draw route vers SON instance ; les retenus ignorent row, même valeur)
              // T6R.a : min/max PROPAGENT NaN — un provider hors-domaine éteint (0), jamais un NaN au GPU
              for (const d of arr) {
                // c2.a : un draw à rows[] (éphémère BATCHÉ) a l'alphaRoute FOLDÉE au
                // pack (opacité per-instance aux couleurs) — le servir ici DOUBLERAIT
                // l'opacité (contrat SceneDrawId.rows).
                if (d.rows) continue;
                const s = presO.self('opacity', op, d.row, -1);
                d.alpha = Number.isFinite(s) ? Math.max(0, Math.min(1, s)) : 0;
              }
            }
          }
        }
        if (!dirtyOps.size && !alphaTouched) nSkips++;
      } else {
        nSkips++;
      }
      // T7.j.2 — un pack a tourné : re-relever les identités présentes (stampe les apparitions)
      if (nPacks !== packsBefore) stampShown(nowMs);
      // T5.c — les EFFETS vivants (bounce/pulse/shake — programmes de canal ciblés,
      // ruling ③ ; flash reste le voile op −1 du pack). Résolus au fire, transportés ici.
      type FxSlot = { sel: number; k: number; clock: number; target: EffectTarget };
      let fxSlots: FxSlot[] | null = null;
      if (nowMs !== null) {
        for (const e of events.ephemerals().effects()) {
          if (e.fx === 'flash' || !e.target || e.overMs === undefined || e.bornMs === undefined) continue;
          const fx = e.fx as keyof typeof EFFECT_KIND;
          if (!(fx in EFFECT_KIND)) continue;
          const px = fx === 'bounce' ? -BOUNCE_PX : fx === 'pulse' ? PULSE_PX : SHAKE_PX;
          (fxSlots ??= []).push({
            sel: packSel(EFFECT_CH[fx], EFFECT_KIND[fx], 0),
            k: e.amp * px,
            clock: e.overMs > 0 ? (nowMs - e.bornMs) / e.overMs : 1,
            target: e.target as EffectTarget,
          });
        }
      }
      const fxHits = (d: SceneDraw): FxSlot[] | null => {
        if (!fxSlots) return null;
        let out: FxSlot[] | null = null;
        for (const f of fxSlots) {
          const t = f.target;
          // purge r8-A (MEDIUM) : l'identité d'une cible inst = (op, row, BAR — T4.a).
          // count==1 ne vérifiait que row : un draw perBar réduit à 1 barre (le patron
          // canonique `when: isLast` + tick) recevait l'effet de la barre PRÉCÉDENTE —
          // le bounce SAUTAIT sur la nouvelle barre. ib[0] rive la barre (les rangées
          // de repeat partagent bar=-1 : row les distingue ; perBar : ib[0] distingue).
          const ok = t.t === 'pane' ? true
            : t.t === 'scene' ? d.op >= 0
            : t.t === 'ops' ? t.ops.includes(d.op)
            // c2.a : un draw BATCHÉ (rows[]) matche par la paire EXACTE (row, bar) de
            // l'instance — défense : le split-on-target du pack sort les rangées
            // ciblées du batch, ce bras ne mord que sur une cible périmée/étrangère.
            : d.op === t.op && (d.count === 1 ? d.row === t.row && d.ib[0] === t.bar
              : d.rows ? d.rows.some((rr, q) => rr === t.row && d.ib[q] === t.bar) : d.ib.includes(t.bar)); // d2 — match per-ib EXACT (le groupé post-split ne porte plus la barre visée : zéro slot écrit-libéré ; équivalent-observable au true [fa=0 des deux côtés], zéro mutant — NB)
          if (ok) (out ??= []).push(f);
        }
        return out;
      };
      // la construction du fa16 d'un draw (slots statiques + effets — zéro-alloc : le
      // scratch vit sur le DrawAnim, effScratch pour les draws effet-seulement)
      animLive = false;
      // purge r12-A : marques de settle de CETTE frame, commitées APRÈS la boucle des
      // draws (les frères multi-draws d'un même (genRef,row) écrivent tous leur slot).
      // (const [] : une alloc vide par render — la classe du flatten [seq Map, clés].)
      const settleMarks: Array<[DrawPV, number, number]> = [];
      const nodesW = scene.prog.nodes; // capture (le narrowing du guard !scene ne traverse pas la closure)
      const ephBatchOpsW = scene.prog.ephBatchOps; // c2.c — la loi du settle des nœuds batchables (source unique compile)
      const writeFa16 = (d: SceneDraw): Float32Array | undefined => {
        const an = d.anim;
        const fxs = fxHits(d);
        if ((!an || an.slots.length === 0) && !fxs) return undefined;
        const fa = an ? an.f16 : effScratch;
        fa.fill(0);
        let si = 0;
        let targetRow = -1;
        let mask = 0;
        // purge r3 F2 — PRIORITÉ AUX EFFETS (design §4 : les transitoires d'abord, les
        // gens dans les slots restants) + tout débordement COMPTÉ (jamais silencieux)
        if (fxs && nowMs !== null) {
          for (const f of fxs) {
            if (f.clock >= 1) continue;
            // purge r6-A (LOW) : canal d'effet NON-transportable sur CE kernel (pulse =
            // half → shape seul, §4) : le slot est LIBÉRÉ au lieu d'être brûlé inerte —
            // l'inertie est le scoping du design (pas de compteur per-frame ; la garde
            // compile-time cible×kind = T6 validation, consigné §12).
            if (!KCH[d.k].has(f.sel & 15)) continue;
            if (si >= 3) { nAnimDropped++; continue; }
            const o = si * 4;
            fa[o] = f.sel; fa[o + 1] = f.k; fa[o + 2] = f.clock; fa[o + 3] = 0;
            if (f.target.t === 'inst' && d.count > 1 && d.rows) {
              // c2.a — draw BATCHÉ : la paire (row, bar) adresse l'instance de façon
              // UNIQUE (rows ∥ ib) — targetRow direct, jamais l'ambiguïté ib.indexOf.
              const tg = f.target;
              const jb = d.rows.findIndex((rr, q) => rr === tg.row && d.ib[q] === tg.bar);
              if (jb < 0) { fa[o] = 0; continue; }
              if (targetRow >= 0 && jb !== targetRow) { fa[o] = 0; nAnimDropped++; continue; }
              targetRow = jb;
              mask |= 1 << si;
              si++;
              animLive = true;
              continue;
            }
            if (f.target.t === 'inst' && d.count > 1) {
              const j = d.ib.indexOf(f.target.bar);
              if (j < 0) { fa[o] = 0; continue; } // l'instance n'est pas dans CE draw
              if (d.ib.indexOf(f.target.bar, j + 1) >= 0) {
                // purge r6-A (MEDIUM) : PLUSIEURS instances GPU portent la barre visée —
                // contour de path / run de glyphes (1 instance LOGIQUE = n instances
                // GPU). targetRow n'adresse qu'UNE instance : gater DÉCHIRAIT (le
                // segment/glyphe 0 bougeait seul pendant que le fill mesh, count 1
                // non-gaté, bougeait ENTIER). Mono-barre (tout l'ib = la barre) : le
                // draw ENTIER est l'instance visée ⇒ application NON-gatée (ni
                // targetRow ni mask — contour/run d'UN BLOC, sync avec le fill).
                // Multi-barres : sous-ensemble inadressable v1 ⇒ DROP + COMPTÉ (§12).
                let all = true;
                for (let q = 0; q < d.count; q++) if (d.ib[q] !== f.target.bar) { all = false; break; }
                if (!all) { fa[o] = 0; nAnimDropped++; continue; }
              } else {
                // purge r3-A T5.b (MEDIUM) : targetRow est UNIQUE par draw (fa[12]) — un
                // 2e effet inst visant une AUTRE instance ÉCRASAIT le 1er en silence (la
                // 1ʳᵉ frappée ne bougeait plus, la 2ᵈᵉ recevait les deux). Limite v1
                // gravée (§4 : UNE instance ciblée par draw) : le conflit DROPPE le
                // nouveau + COMPTÉ (premier-arrivé gagne — jamais silencieux).
                if (targetRow >= 0 && j !== targetRow) { fa[o] = 0; nAnimDropped++; continue; }
                targetRow = j;
                mask |= 1 << si;
              }
            }
            si++;
            animLive = true;
          }
        }
        if (an && nowMs !== null && d.rows && d.t0s) {
          // ── c2.b : draw BATCHÉ-ANIMÉ — l'horloge per-instance vit au KERNEL ──
          // slots tous FINIS purs (prédicat pack ephBatchAnimOK) : slot.z = u BRUT du
          // référent t0RefMs (jamais clampé ni pré-easé — le kernel dérive clock_j =
          // z − w·t0s[j], la curve fin clampe) ; slot.w = msInv (le stagger, sacrifié,
          // est déjà stag = 0 + dropped compté au pack). Une rangée settlée porte la
          // SENTINELLE t0s[j] = −1 (kernel neutre, octets au genBase — posée au merge).
          const t0 = an.t0Ms ?? epochMs ?? nowMs;
          let maxMs = 0;
          let batchRefs: DrawPV[] | null = null;
          for (const sl of an.slots) {
            if (((sl.sel >> 4) & 15) !== ANIM_KIND.fin || sl.pre) { nAnimDropped++; continue; } // défense : le prédicat pack exclut ces formes du batch — jamais silencieux
            // purge streak-r2 A (HIGH) : la MATURITÉ et les MARQUES suivent la
            // population du PACK (an.slots ENTIER) — le budget si du render est
            // PARTAGÉ avec les effets : un transitoire (shake pane) peut ÉVINCER un
            // gen de l'ÉCRITURE pendant que ses frères mûrissent ; s'il ne marquait
            // pas, la sentinelle (posée sur les frères) verrouillait son ripeness à
            // VIE (gel côté a permanent). Marqué avec eux, il SAUTE au genBase au
            // rebake — le comportement établi du drop-compté (identique au solo).
            if (sl.ms > maxMs) maxMs = sl.ms;
            (batchRefs ??= []).push(sl.ref);
            if (si >= 3) { nAnimDropped++; continue; } // cap uniforme (purge r3 F2 — les effets d'abord)
            let k = sl.k;
            if (sl.unit === 1) k *= view.sx;
            else if (sl.unit === 2) k *= view.sy;
            const o = si * 4;
            fa[o] = sl.sel; fa[o + 1] = k;
            fa[o + 2] = sl.ms > 0 ? (nowMs - t0) / sl.ms : 1;
            fa[o + 3] = sl.ms > 0 ? 1 / sl.ms : 0;
            if ((sl.sel & 15) === 0) fa[14] = an.alphaBase ?? 0; // d4 — terme de base alpha (animMeta.z ; spring exclu du batch)
            si++;
          }
          if (batchRefs) {
            // settle per-ROW : une rangée est MÛRE quand TOUS ses slots finis ont
            // u_j ≥ 1 ⟺ âge ≥ max(ms) — les marques des refs tombent ENSEMBLE (la
            // sentinelle unique du stream exige la maturité de la rangée entière).
            let ripe: number[] | null = null;
            for (let j = 0; j < d.rows.length; j++) {
              const off = d.t0s[j];
              if (off < 0) continue; // sentinelle : déjà settlée (repos au genBase)
              if (nowMs - t0 - off >= maxMs) (ripe ??= []).push(j);
              else animLive = true;
            }
            if (ripe) {
              // marques au bornMs EXACT (f64) de l'instance — la reconstruction f32
              // t0 + t0s[j] raterait la comparaison STRICTE de la réconciliation
              // (purge → re-settle en boucle de repacks). Lecture au settle seul.
              const insts = events.ephemerals().instancesOf(rootOpOf(nodesW, d.op)) as ReadonlyArray<{ bornMs?: number } | undefined>;
              for (const j of ripe) {
                const inst = insts[d.rows[j]];
                const bt = inst && typeof inst.bornMs === 'number' ? inst.bornMs : t0 + d.t0s[j];
                for (const ref of batchRefs) settleMarks.push([ref, d.rows[j], bt]);
              }
              settlePending.add(d.op);
            }
          }
        } else if (an && nowMs !== null) {
          // T7.j.2 — t0 RETENU = l'époque d'APPARITION (shownAt) quand elle existe : un nœud
          // when-togglé re-montré vit à t0 re-basé ⇒ le chemin re-armé ci-dessous (sT0 !== t0)
          // rejoue sa courbe finie ; toujours-présent : shownAt = epochMs (stampé 1×) —
          // byte-identique. L'ÉPHÉMÈRE (t0Ms = bornMs) reste PRIORITAIRE ; epochMs jamais touché.
          const t0 = an.t0Ms ?? shownAt.get(d.op * OP_ROW_KEY + d.row) ?? epochMs ?? nowMs;
          // T7.j.1 — stagger INTER-RANGS : le rang r d'un repeat staggé vit à l'horloge
          // biaisée (temps − rowStag·r, appliqué DANS l'unité du kind, AVANT ease/wrap —
          // per-draw ⇒ compose avec le col-stagger slot.w ET avec pre [contrairement au
          // col, inerte pre : ici le biais décale le TEMPS, pas la valeur easée]).
          // rowStag = 0 partout hors rangs de repeat (biais nul, byte-identique).
          const rowBias = an.rowStag * d.row;
          for (const sl of an.slots) {
            if (si >= 3) { nAnimDropped++; continue; } // cap uniforme — l'excédent render-time COMPTÉ (purge r3 F2)
            const sRows = settled.get(sl.ref);
            if (sRows) {
              const sT0 = sRows.get(d.row);
              if (sT0 !== undefined) {
                if (sT0 === t0) continue; // settlé — CETTE rangée (le repos EST le bake)
                // re-armé (t0 re-basé : latch re-déclenché entre deux packs) : dé-settle
                // + rebake — la rangée REJOUE côté a au prochain pack ; cette frame reste
                // au repos précédent (octets continus). Le cas re-né AU pack (respawn/
                // compaction) est réconcilié par le wrapper packScene, avant le bake.
                sRows.delete(d.row);
                if (sRows.size === 0) settled.delete(sl.ref);
                settlePending.add(d.op);
                continue;
              }
            }
            let clock: number;
            let k = sl.k;
            const st = springs.get(sl.ref);
            if (st) {
              // SPRING (re-armable — jamais settled/genBase : le bake per-barre de
              // genBase(spring) = arg@i trahirait la loi draw-uniforme vers lastBar) :
              // K runtime = k_auteur × (to − from) ; au repos, from rejoint to (le
              // rebake pose les octets À LA CIBLE — pick exact) et le slot s'éteint.
              k = sl.k * (st.to - st.from);
              if ((sl.sel & 15) === 0) fa[14] = sl.k * st.from; // d4 — spring-sur-opacity : base = k·from RUNTIME (re-visée au tick)
              const u = sl.ms > 0 ? (nowMs - st.t0) / sl.ms : 1;
              if (u >= 1) {
                if (st.from !== st.to) {
                  st.from = st.to;
                  animCtx.springFrom.set(sl.ref, st.to);
                  animCtx.springLive.delete(sl.ref); // d4 — l'arrivée : le fold alpha se désarme (l'opacité naturelle to re-peinte au rebake)
                  settlePending.add(d.op);
                }
                continue; // éteint (delta K·1 déjà absorbé au bake to)
              }
              clock = u - rowBias; // T7.j.1 — biais inter-rangs au fil ; la loi de settle du spring (u ≥ 1, état PARTAGÉ per-genRef) reste GLOBALE — le rang retardataire saute à l'arrivée, la classe établie du col-stagger×spring
              animLive = true;
            } else if (sl.fin) {
              // purge r2-T5.b (MEDIUM) : le settle se juge au TEMPS BRUT (rawU) — un
              // slot PRÉ-EASÉ clampe u à pre(1)=1 AVANT le seuil, et 1 ≥ 1+stag·(n−1)
              // n'arrivait JAMAIS ⇒ rAF perpétuel + instances staggées gelées hors-cible.
              // Et le stagger est réellement INERTE pour pre (design §3) : slot.w = 0
              // (décaler une valeur DÉJÀ easée n'est pas une horloge décalée).
              const rawU = sl.ms > 0 ? (nowMs - t0) / sl.ms : 1;
              let u = rawU - rowBias; // T7.j.1 — le rang r vit à rawU − rowStag·r (rang 0 d'abord)
              if (sl.pre) u = sl.pre(u <= 0 ? 0 : u >= 1 ? 1 : u); // pré-easé CPU (exact — le biais s'applique au TEMPS, avant l'ease)
              clock = u;
              const stagHere = sl.pre ? 0 : an.stag;
              // T7.j.1 — settle ÉTENDU du biais de CE rang (+ rowBias) : le rang max
              // (rows−1) settle en dernier ; les marques restent per-(genRef, row) —
              // un rang settlé re-bake au genBase pendant que ses cadets volent.
              if (rawU >= 1 + stagHere * Math.max(0, d.count - 1) + rowBias) {
                // settleZero (hold) : le repos EST le bake zéroé — le slot s'éteint
                // (c = 0 constant), JAMAIS de rebake (genBase = v ≠ 0 post-fenêtre)
                // c2.c (purge streak-r1 A MEDIUM) : une rangée SPLITTÉE solo-on-target
                // d'un nœud BATCHABLE ne pose PAS de marques — le solo marque PER-SLOT
                // à des heures différentes (ms ≠) : des marques PARTIELLES incohérentes
                // au re-batch (sentinelle sur un ref, pas l'autre ⇒ genBase + K·c(1) =
                // double). Le slot tient c(1) (affiché genBase-exact) pendant l'effet ;
                // le settle BATCHÉ la rattrape au re-batch (marques ENSEMBLE à maxMs).
                if (!sl.settleZero && !ephBatchOpsW.has(d.op)) {
                  // purge r12-A (MEDIUM) : la marque settled est DIFFÉRÉE à la fin de
                  // la boucle des draws — un nœud multi-draws (path : fill mesh + contour
                  // seg, MÊME genRef/row) voyait le 1er frère poser la marque puis écrire
                  // son slot (c(1)=1, peint côté b) et le 2e la voir fraîche ⇒ continue ⇒
                  // octets STALE côté a = UNE frame de double-image pleine amplitude.
                  // Différée, TOUS les frères écrivent leur slot clock≥1 à la frame du
                  // settle (sync) ; le rebake draine à la frame suivante, inchangé.
                  settleMarks.push([sl.ref, d.row, t0]);
                  settlePending.add(d.op);
                }
              } else animLive = true;
            } else {
              // T7.j.1 — l'horloge des non-finis se dérive par KIND : les signaux VIFS
              // (now/rand — LIVE_GENS) n'ont pas de période (ms = 0), leur clock est le
              // temps écoulé DANS LEUR UNITÉ ; le reste garde le φ périodique historique.
              const kind = (sl.sel >> 4) & 15;
              if (kind === ANIM_KIND.now) {
                // now() : slot.z = SECONDES écoulées (identité au kernel — K = taux),
                // wrappées NOW_WRAP (patron NOISE_WRAP — continuité f32 ; saut d'1 frame
                // par ~68 min, consigné design j.1). animCurve(now) = clock ⇒ delta = K·t.
                // Biais inter-rangs borné ≥ 0 (un rang pré-né tient 0 — jamais un wrap
                // à W−ε qui ferait naître le spin à K·4096).
                const sec = Math.max(0, (nowMs - t0) / 1000 - rowBias);
                clock = sec - Math.floor(sec / NOW_WRAP) * NOW_WRAP;
              } else if (kind === ANIM_KIND.rand) {
                // rand([seed]) : slot.z = MS écoulées BRUTES (⌊·⌋ diffère chaque frame ⇒
                // le hash kernel flicke, synchronisé sur les instances du draw — v1) ;
                // seedé : ⌊ms⌋ ^ seed (séquences décorrélées ; i32 — sous 2^24 le f32 du
                // fa16 est EXACT, au-delà la granularité f32 des ms domine de toute façon).
                // rowBias décale ⌊ms⌋ par rang : décorrélation PARTIELLE (uniquement quand
                // le biais franchit une borne ms entière — sinon rangs quasi-synchronisés,
                // cohérent avec le flicker-synchronisé-v1 ; la vraie décorrélation = per-instance).
                const ms = nowMs - t0 - rowBias;
                clock = sl.seed !== null ? (Math.floor(ms) ^ sl.seed) : ms;
              } else if (kind === ANIM_KIND.pick) {
                // T7.j.1b — pick([...]) : sélection DISCRÈTE per-frame (CPU value-write,
                // any-N, 0-repack). Le CPU hash-choisit idx sur ⌊nowMs⌋ BRUT (le hash de
                // rand ; per-frame ⇒ flicker, indépendant de l'époque, synchronisé toutes
                // instances/props v1 — per-instance/per-prog/rate = registre) et écrit
                // K = k·args[idx] : animCurve(pick) = 1 CONST ⇒ delta = K·1 = la valeur
                // − genBase(0). ⚠ SEUL écart au contrat « K const au plan » (pick est
                // intrinsèquement non-const ; précédent Transport-B tween-self per-frame
                // — consigné design j.1). clock 0 (inerte — la courbe est const, stag
                // sans effet). Bornes idx : ≥ 0 PAR CONSTRUCTION (hash ≥ −1 ⇒ (h+1)/2 ≥
                // 0) ; le clamp haut est la défense consignée (hash < 1 STRICT ⇒ déjà ≤
                // N−1 — jamais atteint, gardé contre un hash futur).
                const args = sl.pickArgs;
                if (args && args.length > 0) {
                  const nA = args.length;
                  let idx = Math.floor((noiseHash(Math.floor(nowMs)) + 1) * 0.5 * nA);
                  if (idx >= nA) idx = nA - 1;
                  k = sl.k * args[idx];
                } else k = 0; // défense : progOf refuse pick sans args const (jamais atteint — slot K 0 inerte, pas un NaN)
                clock = 0;
              } else {
                const raw = (sl.ms > 0 ? (nowMs - t0) / sl.ms : 0) - rowBias; // T7.j.1 — biais inter-rangs en PHASE (l'unité périodique)
                clock = raw - Math.floor(raw / NOISE_WRAP) * NOISE_WRAP; // wrap (continuité f32 shader)
              }
              animLive = true;
            }
            if (sl.unit === 1) k *= view.sx;
            else if (sl.unit === 2) k *= view.sy;
            const o = si * 4;
            fa[o] = sl.sel; fa[o + 1] = k; fa[o + 2] = clock; fa[o + 3] = sl.pre ? 0 : an.stag; // pre : stagger INERTE (purge r2-T5.b)
            if ((sl.sel & 15) === 0 && an.alphaBase !== null) fa[14] = an.alphaBase; // d4 — base alpha const (sweep/tween-sur-opacity ; le spring l'a posée runtime plus haut)
            si++;
          }
        }
        if (si === 0) return undefined;
        fa[12] = targetRow; fa[13] = mask;
        return fa;
      };
      // aplatissement stable + clés par (op, row, seq) — fraîcheur PAR OP
      const seq = new Map<string, number>();
      for (const d of draws) {
        const base = `${d.op}:${d.rows ? 'B' : d.row}`; // c2.a : clé STABLE des draws batchés ('B' ≠ tout row numérique — la compaction du pool ne churne pas la clé)
        const k = seq.get(base) ?? 0;
        seq.set(base, k + 1);
        const key = `flux:${base}:${k}`;
        const upload = freshOps.has(d.op) ? undefined : 'skip';
        const vp = d.space === 'data' ? [view.sx, view.tx, view.sy, view.ty] : undefined;
        const anim = writeFa16(d);
        // c2.b — draw batché AVEC slots vivants (anim écrit) : le stream t0 route vers
        // la variante EphA (horloge per-instance) ; sans slots, legacy byte-stable.
        const t0S = anim && d.rows ? d.t0s : undefined;
        // T7.e #8 — colorMix : les B per-draw (u32 LE) → p0.z/w du kernel shape, gatés
        // par `anim` (slots vivants — un mix settlé/éteint ne pousse RIEN : bytes 0,
        // byte-identique ; le canal armé seul est lu, sentinelle animMix).
        const mixB = anim && d.anim && d.anim.mixB ? d.anim.mixB : undefined;
        // T7.e (dernier volet) — bases aux packées (sweep-du-t-de-mix / fade(mix)) → animMeta.w,
        // MIROIR EXACT de mixB (gaté par `anim` : slots vivants). `!= null` (pas truthy) : auxB = 0
        // est VALIDE (fade-in sur une jambe mixée = base 0 armée bit 13). null/settlé ⇒ undefined
        // ⇒ le renderer laisse animMeta.w à 0 (byte-identique). Passé aux 5 draws comme mixB.
        const auxB = anim && d.anim && d.anim.auxB != null ? d.anim.auxB : undefined;
        // T7.f.3 — le P de l'affine-conteneur (canaux 12/13) → uniforme `parent` vec4, MIROIR
        // de mixB (gaté par `anim` : slots vivants — sans slot le renderer écrit 0, le kernel
        // rend l'identité byte-exacte). f32 px pleins (écrits AVANT le push — jamais pokeU32).
        const parent = anim && d.anim && d.anim.parent ? d.anim.parent : undefined;
        // T7.j.4 — la BASE glow per-draw (pack-static → u.parent.w au renderer) : PAS gatée
        // par `anim` (un glow STATIQUE n'a AUCUN slot et peint quand même) ; undefined = la
        // lane reste 0 (byte-identique). Passée aux 5 draws comme alpha.
        const glow = d.glow;
        if (d.k === 'shape') r.drawSceneShapes(cam, d.data, d.count, { shape: d.shape, viewport: vp, alpha: d.alpha, streamKey: key, upload, anim, t0: t0S, mixB, auxB, parent, glow });
        else if (d.k === 'seg') r.drawSceneSegs(cam, d.data, d.count, { viewport: vp, alpha: d.alpha, streamKey: key, upload, anim, t0: t0S, segMode: d.segMode, mixB, auxB, parent, glow }); // T7.c #4 — le MODE per-draw (1 = contour autour de i_anchor per-instance ; absent = self-spin milieu) ; T7EK — mixB (color/stroke → mixStroke 9 / alphaStrokeLeg 11 → p0.w)
        else if (d.k === 'tex') {
          // T5V.b — draw VIDÉO (d.ext) : la texture EXTERNE se résout PER-FRAME (une
          // GPUExternalTexture expire à la tâche — le pack ne peut pas la porter) ;
          // extFrame note AUSSI l'usage (gating de visibilité, copy-path compris).
          // null ⇒ fallback texture résidente (copy-path) via le kernel tex normal ;
          // ni l'un ni l'autre ⇒ draw sauté (vidéo pas prête — dégradé total).
          const et = d.ext != null ? hosts.extFrame?.(d.ext) : null;
          if (et != null) r.drawSceneTexExt(cam, d.data, d.count, { externalTexture: et, viewport: vp, alpha: d.alpha, streamKey: key, upload, anim, mixB, auxB, parent, glow }); // T7EK — mixB (color → mixStroke 9 / alphaStrokeLeg 11 → p0.w) ; auxB (fade(mix)/sweep-t base → animMeta.w) ; T7.j.4 — glow : parité de lane (le FS ext l'ignore — vidéo sans halo v1)
          else if (d.texture != null) r.drawSceneTex(cam, d.data, d.count, { texture: d.texture, mode: d.mode, viewport: vp, alpha: d.alpha, streamKey: key, upload, anim, mixB, auxB, parent, glow });
        }
        else r.drawSceneMesh(cam, d.verts, d.vertCount, d.insts, d.count, { viewport: vp, alpha: d.alpha, streamKey: key, vertsKey: `fluxV:${key}`, upload, vertsUpload: upload, anim, mixB, auxB, parent, glow }); // T7EK — mixB (fill → mixFill 8 / alphaFillLeg 10 → p0.z) ; auxB (fade(mix)/sweep-t base → animMeta.w)
        nDraws++;
      }
      // purge r12-A : COMMIT différé des marques de settle (idempotent — les frères
      // du même (genRef,row) poussent la même marque) ; le drain rebake à la frame
      // suivante (settlePending déjà posé, needsFrames le porte — patron AN-8).
      for (const [ref, row, t0m] of settleMarks) {
        let m = settled.get(ref);
        if (!m) { m = new Map(); settled.set(ref, m); }
        m.set(row, t0m);
      }
      freshOps.clear();
    },
    usesSubPane() { return usesSub; }, // T7.b b3b — le signal d'extension du clip (mount)
    input() { return events; },
    processInput(nowMs = 0) { return events.process(nowMs); },
    counters() { return { packs: nPacks, skips: nSkips, draws: nDraws, packedOps: nPackedOps, animDropped: nAnimDropped }; },
    needsFrames() { return events.needsFrames() || animLive || settlePending.size > 0; }, // T5.c — les programmes actifs entretiennent la boucle ; settlePending AUSSI (purge r3 F1 : à la frame EXACTE du settle animLive retombe — sans ce terme la boucle rAF s'arrêtait AVANT de drainer le rebake ⇒ pick ≠ paint échoué en idle)
    dispose() {
      prog = null; scene = null; draws = []; buckets = new Map(); lastView = null; pathCache.clear(); events.setProgram(null);
      usesSub = false; usesNonPrice = false; // A2-r2 : le commentaire ci-dessous promet « même extinction que setPlan(null) » — le tenir aussi pour les drapeaux d'axe (inerte, render early-return sur !scene, mais honnête)
      shownAt.clear(); prevPresent.clear(); // T7.j.2 replay — même extinction (tracking d'apparition)
      // purge r3 T5.c (MEDIUM fantôme) : même extinction que setPlan(null) — un dispose
      // en plein vol laissait needsFrames() true pour toujours (boucle rAF hôte à vide).
      epochMs = null; settled.clear(); springs.clear(); animCtx.springFrom.clear(); animCtx.springLive.clear(); settlePending.clear(); animLive = false;
    },
  };
}
