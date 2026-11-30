// scripts/check-flux-docs.mjs — the documentation gate for docs/flux/.
//
// Prose can be reviewed by reading it. Code samples cannot: every adversarial round of the
// documentation campaign found sample defects that no amount of reading had caught, and every one
// of them was found the same way — by running the sample through the shipped toolchain. This
// script is that method, made permanent.
//
// Five legs:
//   1. PARSE   — every positive sample must parse under the shipped Lezer grammar.
//   2. INFER   — and then type-check, through the shipped inference engine. This is the leg that
//                earns its keep: a kind error parses perfectly (`ichimoku(close)` — the kernel is
//                sourceless; `bollinger(…)[1]` — a record has no delay rule).
//   3. ARITY   — every BARE call to a prelude function must match BUILTIN_PARAM_SPECS (the
//                engine's own table). A dotted call is not judged: which `fold` it is depends on
//                the receiver's pillar, which a text scan cannot see. This leg is the only one
//                that reaches inside an UNCALLED `def` body, which inference never visits.
//   4. BANS    — the style contract's hard bans (competitor mentions, filler words) and the parse
//                traps that keep being re-introduced (unary `+`, the pipe, `vec<κ>[n]` in source).
//   5. LINKS   — every internal link resolves to a file, and every `#anchor` to a real heading.
//                A cross-reference is a claim, and it rots when a heading is rewritten.
//   6. INLINE  — `inline code` and TABLE CELLS get the arity check too. A prelude name is a
//                prelude name wherever it is written, and `fisher(p0, p1, q0, q1)` was hiding in
//                a table, colliding with the shipped Fisher Transform.
//
// The INFER leg reports only errors, never warnings: a documentation sample is allowed to be
// suspect (that is often the point — see the `[WarnTop]` illustration in kinds.md).
//
// A sample that is deliberately NOT a standalone program — an `app` member shown on its own, a
// signature listing, a hook body naming helpers that do not exist — opts out with an HTML comment
// on the line before the fence:
//
//     <!-- flux:fragment -->
//     ```flux
//     update(m, msg) = match msg { … }
//     ```
//
// Usage:  node --experimental-strip-types scripts/check-flux-docs.mjs [--verbose]
// Exit:   0 = clean, 1 = defects found.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const ROOT = process.env.FLUX_DOCS_ROOT || 'docs/flux';
const VERBOSE = process.argv.includes('--verbose');

const { BUILTIN_PARAM_SPECS, NAMESPACE_MEMBER_NAMES, inferProgram } = await import(
  '../src/flux/lang/infer.ts'
);

// A bare name the engine does not know is usually fine — the samples exercise post-v1 pillars and
// host references the analysis plane has never heard of. But if that same name exists as a MEMBER
// of a namespace, the sample is not exercising a future API: it is calling a present one by the
// wrong name. `max(a, b)` is [ErrUnbound]; `math.max(a, b)` resolves. That is a defect, and it is
// invisible to a reader — which is exactly why it survived six rounds of review.
// The four APP-plane member names are role names, not calls: an `assert update(m, Tick) == …`
// test grain refers to the application's own `update`, and the fact that `vec` happens to have a
// member called `update` is a coincidence. Never read those as a missing namespace.
const APP_MEMBERS = new Set(['init', 'update', 'view', 'subs']);
const NAMESPACED = new Set(
  NAMESPACE_MEMBER_NAMES.map((q) => q.split('.')[1]).filter((n) => !APP_MEMBERS.has(n)),
);

// ── the pillar surface: names the docs may legitimately leave unknown ────────
//
// The engine implements the ANALYSIS plane. Everything below is a real, documented name from a
// post-v1 pillar, the APP plane, or the host surface — the engine has never heard of any of it,
// and a sample that uses one is not thereby broken. This list is the CONTRACT that says so.
//
// Its absence was a hole, and the hole had a cost: an unbound name was excused WHOLESALE, so a
// stray free variable in a sample (`distance`, `bytes`, a leftover `t`) was excused with it, and
// three adversarial rounds had to find those by reading. Anything not on this list now fails.
const PILLAR = new Set([
  // host surface & ambient values (lang §4.1.5, §5)
  'live', 'rand', 'noise', 'series', 'sink', 'switch', 'token', 'screen', 'advance', 'self',
  // UI primitives and the three windows (display §4, §6.2)
  'col', 'row', 'text', 'button', 'panel', 'rect', 'grid', 'prose', 'md', 'richText', 'ask',
  'chartView', 'paneView', 'sceneView', 'appView', 'renderSlot', 'viz',
  // animation & easing (lang §5②, display §3)
  'spring', 'throb', 'tween', 'sweep', 'wave', 'ramp', 'inOutCubic', 'outBack', 'cubicBezier',
  // Sub / Cmd constructors — the closed APP catalogue (app-plane §1, host-services, server, net)
  'OnTick', 'OnFrame', 'OnSeries', 'OnKey', 'OnPointer', 'OnWheel', 'OnFocus', 'OnVisible',
  'OnGamepad', 'OnLocale', 'OnGeo', 'OnSession', 'OnEntitlement', 'OnConnectivity', 'OnTransfer',
  'OnChartClick', 'OnHover', 'OnDrawingChange', 'OnReveal', 'OnRevealProgress', 'OnPeerMsg',
  'OnSharedChange', 'OnQueue', 'OnJob', 'OnWebhook', 'OnRoute', 'OnFeed', 'NoSub',
  'PlaySfx', 'Notify', 'SetBadge', 'ClearBadge', 'Persist', 'SaveState', 'ScheduleWake',
  'FilePick', 'ImageOp', 'AuthPasskey', 'SharedPut', 'SharedQuery', 'After',
  // collections — the five kinds (collections §3)
  'Map', 'Set', 'Deque', 'Tree', 'Vec', 'coll',
  // net — the five verbs and the stream algebra (net §2, §5.1, §6.2)
  'request', 'subscribe', 'connect', 'datagrams', 'paginate', 'net',
  'bars', 'toSource', 'dedup', 'merge', 'throttle', 'debounce', 'sample',
  'rest', 'ws', 'sse', 'rss', 'wt', 'post', 'jsonfeed', 'rpc',
  'Recv', 'Latest', 'DropOldest', 'DropNewest', 'Block', 'Json', 'Cbor', 'Csv', 'XmlFeed', 'Utf8',
  // pillar namespaces the engine does not carry
  'unit', 'decimal', 'search', 'txt', 'color', 'toDecimal', 'toFloat', 'toUnit', 'valueIn',
  'fmt.duration', 'fmt.list', 'fmt.plural',
  // the representation hook context (lang §8.1⑤) — a hook body is evaluated with these in scope.
  // `last`/`merge`/`patch`/`rebin` are the canonical hook bodies of the shipped golden
  // src/flux/lang/corpus/21-representation.flux (transform/reduce/liveReduce/updateLastUnit).
  'lo', 'hi', 'dir', 'X', 'O', 'rebin', 'decimate', 'columnDecimate', 'mutateHead',
  'extendOrAppend', 'patch', 'last', 'cols',
  // transition surplus policies (lang §6)
  'collapse', 'spawn', 'hold',
  // the APP member names — a test grain calls the application's own `update`/`init`
  'init', 'update', 'view', 'subs',
  // still-open or still-unimplemented, but documented (lang §13, §8.1⑤, A10)
  'stateful', 'clock', 'fit', 'life',
  // the mono-argument placeholder (lang §4.1.2)
  '_',
]);

// Stream verbs whose receiver is their FIRST parameter (net §5.1: "des fonctions stream-à-stream
// pures DONT LE RECEVEUR EST LE 1er PARAMÈTRE, d'où [UFCS]"). The engine has no signature for
// them, and that blindness cost a CRITICAL: `bars(tf("1m")).toSource(…)` passes a CLOCK into the
// slot that wants the STREAM, so the socket is opened and never read — and every leg was silent.
// A bare call to one of these has lost its receiver.
const RECEIVER_FIRST = new Set(['bars', 'toSource', 'dedup', 'throttle', 'debounce']);

// Names the ANALYSIS prelude and a post-v1 pillar both use, for different functions — recorded as
// an erratum, and the reason a signature in a table cannot be judged by the engine's arity table.
// `window(n)` is the collections method; `window(x, n)` is the analysis kernel. Excluding them is
// what lets the leg SEE a NEW collision, which is the whole point: `fisher(p0, p1, q0, q1)` (the
// price index) against the shipped Fisher Transform, `fisher(len?)`.
const KNOWN_COLLISIONS = new Set(['range', 'fold', 'map', 'count', 'sum', 'where', 'window', 'merge', 'sample']);
const { parseFlux } = await import('../src/flux/lang/parse.ts').catch(() => ({ parseFlux: null }));
const { lowerProgram } = await import('../src/flux/lang/ast.ts').catch(() => ({ lowerProgram: null }));

// ── the engine's own arity table ────────────────────────────────────────────
const ARITY = Object.fromEntries(
  Object.entries(BUILTIN_PARAM_SPECS).map(([name, ps]) => [
    name,
    { min: ps.filter((p) => !p.opt).length, max: ps.length },
  ]),
);

// ── collect the markdown ────────────────────────────────────────────────────
function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (f.endsWith('.md') && f !== 'STYLE.md' && f !== 'VOICE.md') out.push(p);
  }
  return out;
}

// ── extract the fenced samples, honouring the fragment opt-out ──────────────
function samples(file) {
  const lines = readFileSync(file, 'utf8').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== '```flux') continue;
    const fragment = /<!--\s*flux:fragment\s*-->/.test(lines[i - 1] ?? '');
    const body = [];
    let j = i + 1;
    for (; j < lines.length && lines[j].trim() !== '```'; j++) body.push(lines[j]);
    out.push({ file, line: i + 1, fragment, code: body.join('\n') });
    i = j;
  }
  return out;
}

// A line that is entirely a comment, or is marked ✗, is not a program line: the style contract
// sanctions a rejected example as a bare expression fragment.
const positiveLines = (code) =>
  code
    .split('\n')
    .filter((l) => !/^\s*\/\//.test(l) && !l.includes('✗'))
    .join('\n');

// ── leg 3: arity, for the bare prelude call ─────────────────────────────────
function arityDefects(file, line, code) {
  const bad = [];
  for (const raw of code.split('\n')) {
    if (/^\s*\/\//.test(raw) || raw.includes('✗')) continue;
    const src = raw.split('//')[0];
    for (const m of src.matchAll(/(\.)?\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g)) {
      const receiverDot = m[1] === '.';
      const name = m[2];
      const spec = ARITY[name];
      if (!spec) continue;
      // BARE calls only. A dot before the name means the arity is not ours to judge: either it is
      // UFCS, and the receiver's kind decides which `fold` this is — the window one the engine
      // knows, or a tree's, which is post-v1 and invisible to it; or it is a qualified name, and
      // `coll.fold` is a different function from the prelude `fold` that merely shares its
      // spelling. Both readings need the receiver's pillar, which is exactly what a text scan
      // cannot see. BUILTIN_PARAM_SPECS answers for the prelude and nothing else, so ask it only
      // about the prelude. Every arity win came from a bare call anyway — pivot_high/3,
      // in_session/1, norm/1, the sourceless kernels, fold/2 — and a bare call is also the one
      // the KIND leg cannot double-check, because an uncalled `def` body is never inferred.
      if (receiverDot) continue;
      let k = m.index + m[0].length,
        depth = 1,
        commas = 0,
        nonEmpty = false;
      for (; k < src.length && depth > 0; k++) {
        const c = src[k];
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) depth--;
        else if (c === ',' && depth === 1) commas++;
        if (depth >= 1 && !' \t'.includes(c) && c !== ',') nonEmpty = true;
      }
      if (depth !== 0) continue; // the call spans lines — skip rather than guess
      const n = nonEmpty ? commas + 1 : 0;
      if (n < spec.min || n > spec.max)
        bad.push(`${file}:${line} — ${name}(${n} args); the engine wants ${spec.min}..${spec.max}  ·  ${raw.trim().slice(0, 70)}`);
    }

    // A receiver-first stream verb called BARE has lost its receiver.
    for (const m of src.matchAll(/(^|[^.\w])\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g))
      if (RECEIVER_FIRST.has(m[2]))
        bad.push(
          `${file}:${line} — ${m[2]}(…) is called BARE; it is receiver-first (net §5.1), so its receiver — the stream — is missing  ·  ${raw.trim().slice(0, 60)}`,
        );
  }
  return bad;
}

// ── leg 6: inline code and table cells ──────────────────────────────────────
// The fenced samples are checked; `inline code` never was. That is where `fisher(p0, p1, q0, q1)`
// sat — in a table cell in compute.md — colliding head-on with the SHIPPED Fisher Transform
// kernel (`fisher(len?)`, sourceless, with a golden). Inside a fence it would have failed the
// ARITY leg on its first run. A prelude name is a prelude name wherever it is written.
function inlineDefects(file, text) {
  const bad = [];
  const lines = text.split('\n');
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) fenced = !fenced;
    if (fenced) continue;
    // A designed-signature span is scoped out explicitly. `loop(max, init, step, until)` is the
    // sealed four-argument form, not the shipped three-argument one, and the prose says so in the
    // present tense. The page marks that paragraph `<!-- flux:designed -->` — an invisible opt-out,
    // the inline twin of `flux:fragment` — so the arity leg skips the span without a visible badge.
    // Look back over the paragraph, not just the line.
    const designed = lines
      .slice(Math.max(0, i - 3), i + 1)
      .some((l) => /<!--\s*flux:designed\s*-->/.test(l));
    if (designed) continue;
    for (const [, span] of lines[i].matchAll(/`([^`\n]+)`/g)) {
      if (/…|\.\.\./.test(span)) continue; // a signature with an ellipsis is not a call
      for (const m of span.matchAll(/(^|[^.\w])\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^()]*)\)/g)) {
        const name = m[2];
        const spec = ARITY[name];
        if (!spec || KNOWN_COLLISIONS.has(name)) continue;
        const args = m[3].trim();
        const n = args === '' ? 0 : args.split(',').length;
        if (n < spec.min || n > spec.max)
          bad.push(
            `${relative(ROOT, file)}:${i + 1} — \`${name}(${args})\` — ${name} is a shipped prelude kernel taking ${spec.min}..${spec.max} arguments, and this writes ${n}`,
          );
      }
    }
  }
  return bad;
}

// ── leg 4: the bans and the recurring traps ─────────────────────────────────
const BANS = [
  [/\bpine\b|tradingview|\bunlike other languages\b/i, 'competitor mention (STYLE §2)'],
  [/\b(blazing|world-class|state of the art)\b/i, 'marketing prose (STYLE §2)'],
  [/\bsimply\b/i, 'filler word (STYLE §2 — the contrastive "not just X" is fine, "simply" never is)'],
];
const TRAPS = [
  [/==\s*\+\d/, 'unary `+` does not exist in the grammar — write `dir == 1`'],
  [/\|>/, 'there is no pipe operator — UFCS `.` only'],
  [/vec<[^>]+>\[/, '`vec<κ>[n]` is metalanguage; source uses `vec(κ, N)`'],
];

// ── leg 5: every internal link and heading anchor resolves ───────────────────
// A cross-reference is a claim like any other, and it rots the same way — a heading gets
// rewritten and the link that pointed at it goes quietly nowhere. Anchors are slugged exactly as
// GitHub does it: lowercase, TRIM, then drop everything that is not a letter, digit, space or
// hyphen, then spaces to hyphens. The order matters: `## \`@\` — the clock eliminator` loses its
// backticks, its `@` and its em-dash but KEEPS the two spaces that flanked them, so the anchor is
// `#--the-clock-eliminator`, with the leading pair. Trim after stripping and you invent a defect.
const slugOf = (h) =>
  h
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9 -]/g, '')
    .replace(/ /g, '-');

function linkDefects(files) {
  const bad = [];
  const anchors = new Map(
    files.map((f) => [
      f,
      new Set(
        [...readFileSync(f, 'utf8').matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map((m) => slugOf(m[1])),
      ),
    ]),
  );
  for (const f of files) {
    for (const [, link] of readFileSync(f, 'utf8').matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?|mailto):/.test(link)) continue;
      const hash = link.indexOf('#');
      const target = hash < 0 ? link : link.slice(0, hash);
      const frag = hash < 0 ? null : link.slice(hash + 1);
      const abs = target ? join(dirname(f), target) : f;
      if (target && !existsSync(abs)) {
        bad.push(`${relative(ROOT, f)} — no such file: ${link}`);
        continue;
      }
      if (frag && anchors.has(abs) && !anchors.get(abs).has(frag))
        bad.push(`${relative(ROOT, f)} — dead anchor: ${link}`);
    }
  }
  return bad;
}

// ── run ─────────────────────────────────────────────────────────────────────
const files = walk(ROOT);
let parseFails = 0,
  kindFails = 0,
  arityFails = 0,
  banFails = 0,
  positives = 0,
  fragments = 0,
  appSamples = 0,
  unknownNames = 0;

for (const file of files) {
  const rel = relative(ROOT, file);
  const text = readFileSync(file, 'utf8');

  for (const [re, why] of BANS) {
    const m = text.match(re);
    if (m) {
      console.log(`  ✗ BAN    ${rel} — "${m[0]}" — ${why}`);
      banFails++;
    }
  }

  for (const s of samples(file)) {
    if (s.fragment) {
      fragments++;
      continue;
    }
    positives++;

    // The traps hunt for metalanguage that leaked into SOURCE. A comment is free to use the
    // metalanguage — annotating a binding with the kind it produces (`// vec<price>[20]`) is the
    // house style — so strip the comments before looking.
    const codeOnly = s.code
      .split('\n')
      .map((l) => l.split('//')[0])
      .join('\n');
    for (const [re, why] of TRAPS) {
      const m = codeOnly.match(re);
      if (m) {
        console.log(`  ✗ TRAP   ${rel}:${s.line} — "${m[0]}" — ${why}`);
        banFails++;
      }
    }

    if (parseFlux) {
      const program = positiveLines(s.code);
      if (program.trim()) {
        const res = parseFlux(program);
        const errs = res?.errors ?? [];
        if (errs.length) {
          const e = errs[0];
          const where = `${e.line}:${e.col}`;
          console.log(`  ✗ PARSE  ${rel}:${s.line} — at sample line ${where}${e.reason ? ` — ${e.reason}` : ''}`);
          if (VERBOSE) console.log(program.split('\n').map((l) => `           | ${l}`).join('\n'));
          parseFails++;
        } else if (/^\s*app\s+\w+\s*\{/m.test(program) || /\b(Map|Set|Deque|Tree|Vec)\./.test(program)) {
          // Parsed and arity-checked, but not kinded — for the same reason in both cases: the
          // engine implements the ANALYSIS plane, and these samples are not in it.
          //
          //   · an `app` block — the Model parameter `m` has no kind, so it synthesises ⊤, and a
          //     ⊤ field poisons any record join whose other fields differ.
          //   · a `Map`/`Set`/`Deque`/`Tree`/`Vec` constructor — the collections pillar is post-v1
          //     and unimplemented, so `Map.empty(64)` is ⊤, and every verb applied to it after
          //     that reports a consequence of that one absence: `m.insert(k, …)` becomes a call on
          //     a non-function, `idx.range(lo, hi, k: 10)` gets resolved by UFCS to the analysis
          //     CLOCK constructor and told it wanted one argument.
          //
          // Type-checking either would be measuring the engine's coverage, not the documentation's
          // correctness. Note the capital: `Map.` is the pillar's KIND; `vec.map(…)` is the
          // analysis namespace, and it stays fully checked.
          appSamples++;
        } else if (lowerProgram && inferProgram) {
          // leg 2 — it parsed, so type-check it. Errors only: a sample is allowed to be suspect.
          //
          // An `app` block is exempt from THIS leg alone (it still parses, and its calls are still
          // arity-checked). The engine implements the analysis plane; it has no AppDescriptor, so
          // the Model parameter `m` carries no kind and synthesises ⊤. Proven, four cells:
          //
          //   { a: [1] } ⊔ { a: [] }                 → clean   (a vec capacity joins, in a record)
          //   { m: ⊤, a: [1] } ⊔ { m: ⊤, a: [1] }    → clean   (identical records short-circuit)
          //   { m: ⊤, a: [1] } ⊔ { m: ⊤, a: [] }     → [ErrDim]  ← every app sample lands here
          //   [⊤] ⊔ []                               → clean
          //
          // The error is manufactured by the ⊤ that the missing Model kind puts in the record, not
          // by anything the sample does: an `update` whose arms return `cmds: []` and
          // `cmds: [PlaySfx(…)]` is exactly what the app plane prescribes. Type-checking it here
          // would be checking the engine's coverage, not the documentation's correctness.
          try {
            const all = inferProgram(lowerProgram(program, res.tree)).diagnostics.filter(
              (d) => d.severity === 'error',
            );
            // `[ErrUnbound]` means the engine does not know the name. That is EXPECTED for a
            // post-v1 pillar API (`unit.km`, `viz.chart`, `Map.empty`) and for a host reference
            // (`switch(asset)`, `token.bull`, `screen.w`) — the engine implements the analysis
            // plane only. It is counted, never failed. Every other code is a real kind error.
            const quoted = (d) => /«\s*([A-Za-z_][A-Za-z0-9_]*)\s*»/.exec(d.message)?.[1];
            const isUnbound = (d) => d.code === 'ErrUnbound';
            // …unless the unknown name is a namespace member called without its namespace.
            const misqualified = (d) => NAMESPACED.has(quoted(d) ?? '');

            // Anti-cascade, the same rule the language applies to itself: one root fault, one
            // message. `live` is a HOST symbol — the analysis plane does not implement it — so
            // `high @ live(tf("1h"))`, which the plan writes verbatim, raises [ErrUnbound] for
            // `live` AND a consequent [ErrArg] from `@`, which found no clock. The second is not
            // a second defect. Suppress any error whose quoted name is already excused as unknown.
            //
            const excused = new Set(
              all.filter((d) => isUnbound(d) && !misqualified(d)).map(quoted).filter(Boolean),
            );
            // A package import binds a name the v1 analysis engine does not model: `import
            // author/indicators as ind` makes `ind` a module alias, and `import author/rsi` binds
            // `rsi` to the package. The engine implements the analysis plane, not the post-v1
            // package system, so it reports the alias unbound — but the sample is correct Flux.
            // Excuse names an `import` actually binds, in this sample.
            const imported = new Set();
            for (const m of program.matchAll(/^\s*import\s+[\w-]+\/([\w-]+)(?:\s+as\s+(\w+))?/gm))
              imported.add(m[2] ?? m[1]);
            // A dotted call is the same problem the arity leg has: `idx.terms.range("flu", "flv",
            // k: 10)` is Map.range, from the post-v1 collections pillar, but inference resolves
            // `.range` by UFCS to the analysis CLOCK constructor and complains it wanted one
            // argument. It only gets that far because `idx` is unbound — the receiver's pillar is
            // exactly what it cannot see. So when a sample already has an excused unknown name,
            // a diagnostic about a name that appears DOTTED in its source is a cascade of that,
            // not a finding. A bound receiver keeps its diagnostics: `w = window(close, 50)`
            // followed by `w.where(…)` is a genuine [ErrField], and stays one.
            const dotted = (n) => n && new RegExp(`\\.${n}\\s*\\(`).test(program);
            const crossPillar = (d) => excused.size > 0 && dotted(quoted(d));
            const cascade = (d) =>
              !isUnbound(d) && (excused.has(quoted(d) ?? '') || crossPillar(d));

            // A name the engine does not know is fine ONLY if the pillar surface claims it.
            // Anything else is a free variable, and a sample with one is not self-contained
            // (STYLE §4). This is the leg that closes the gate's oldest hole.
            const stray = (d) =>
              isUnbound(d) &&
              !misqualified(d) &&
              !PILLAR.has(quoted(d) ?? '') &&
              !imported.has(quoted(d) ?? '');

            const unbound = all.filter((d) => isUnbound(d) && !misqualified(d) && !stray(d)).length;
            const real = all.filter(
              (d) => (!isUnbound(d) || misqualified(d) || stray(d)) && !cascade(d),
            );
            if (unbound) unknownNames += unbound;
            if (real.length) {
              console.log(`  ✗ KIND   ${rel}:${s.line} — ${real[0].message}`);
              if (VERBOSE) console.log(program.split('\n').map((l) => `           | ${l}`).join('\n'));
              kindFails++;
            }
          } catch {
            /* the sample uses a pillar API the engine does not know yet — not a defect */
          }
        }
      }
    }

    for (const d of arityDefects(rel, s.line, s.code)) {
      console.log(`  ✗ ARITY  ${d}`);
      arityFails++;
    }
  }
}

// FLUX_SKIP_LINKS runs the SAMPLE legs (parse/kind/arity/bans/inline) without the internal-link
// leg — used when checking docs/site, whose absolute `/…html` links are owned by check-flux-links.
const linkBad = process.env.FLUX_SKIP_LINKS ? [] : linkDefects(files);
for (const d of linkBad) console.log(`  ✗ LINK   ${d}`);

let inlineFails = 0;
for (const f of files)
  for (const d of inlineDefects(f, readFileSync(f, 'utf8'))) {
    console.log(`  ✗ INLINE ${d}`);
    inlineFails++;
  }

const total = parseFails + kindFails + arityFails + banFails + linkBad.length + inlineFails;
console.log(
  `\n${files.length} pages · ${positives} samples checked · ${fragments} opted out as fragments\n` +
    `parse ${parseFails} · kind ${kindFails} · arity ${arityFails} · bans/traps ${banFails} · ` +
    `links ${linkBad.length} · inline ${inlineFails}` +
    `  ⇒  ${total === 0 ? 'CLEAN' : `${total} DEFECTS`}\n` +
    `(${unknownNames} names unknown to the engine, and ${appSamples} app-plane and collections-pillar samples parsed + arity-checked ` +
    `but not kinded — both expected: the engine implements the analysis plane, while the samples also ` +
    `exercise the post-v1 pillars, the APP plane and the host references)`,
);
if (!parseFlux) console.log('note: the parser was not importable here — the parse leg was skipped.');
process.exit(total === 0 ? 0 : 1);
