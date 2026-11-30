# DESIGN — Flux : HOST SERVICES (generalist platform capabilities) — ADDITIVE

> **Status: DESIGN/PLAN.** The effectful layer of the generalist re-scope: user files, OS
> notifications & scheduled wake, offline, BYO-backend auth, payments, sensors & capture,
> print/PDF, custom fonts, clipboard, runtime app embedding. Every item instantiates **one
> mould** — intent out as an inert `Cmd` under a default-deny `namespace:verb` capability,
> outcome back as a journalized `msg` (completion-ctor), bytes host-side behind handles, epoch
> tokens absorb staleness, revocation via the membrane — and adds **rows to the capability
> table** (`DESIGN-flux-app-plane.md §3`) plus `Sub`/`Cmd`/`ui` entries via their sanctioned
> extension mechanisms. **0 lattice sort, 0 grammar symbol, 0 arrow, firewall unchanged.**
> Companion docs: app-plane §3/§4 (capabilities, ui, slots), `DESIGN-flux-net.md` (transport,
> auth tiers, offline), `DESIGN-flux-display.md` (render membrane, lifecycle),
> `DESIGN-flux-server.md` (push delivery, receipts).

## 0. The resource-handle doctrine (normative, cross-cutting)

Any byte-carrying resource — image, file, archive, font, media — is referenced by an **opaque,
capability-scoped handle key**; transformations are **named host ops**
(`Cmd Op(handleIn, params, C) → msg(handleOut | metadata)`), a **closed catalogue per family**.
Bytes never enter the script; results are `msg`s (replayable data). The boundary with pure code:
a **declared bounded buffer** (`buf(N) ≜ vec<u8>[N]`, the `bits.*` substrate of `DESIGN-flux-lang.md §4.6.3` — no new sort) is in-script and pure; **user files and assets are handles + host ops**. Every section below obeys this.

## 1. Files & user data exchange — `file:*`

**Why:** editors open/save documents; forums attach files; dashboards import/export.
- `Cmd FilePick(accept, maxBytes, C)` → host-native picker → `msg record{ handle, name, mime,
  size }` (or `Cancelled`). `accept` = closed mime/extension allowlist per grant.
- `Cmd FileSave(handle | contentRef, suggestedName, C)` — save-as/download; the content is a
  handle (host bytes) or an app-serialized `string`/buffer under quota.
- **OS file-drop:** a pane with `file:drop` receives drops as `msg record{ handle, name, mime,
  size }` (extends the existing drag events; the drop zone is the pane surface — `[SurfaceConfine]`
  applies).
- **Host ops on file handles** (closed catalogue): `hash:sha256(handle)`, `archive:pack/unpack`
  (zip/gzip, size-capped), `image:*` ops (§7). Text files decode **only** through declared codecs
  (CSV/Md/Json — the boundary discipline, never raw bytes in-script).
- **Upload/download transport** (multipart/resumable/Range + progress via the companion
  `Sub OnTransfer(reqKey, C)`) is net-side — specified in `DESIGN-flux-net.md §2.3`; this
  capability supplies the *handle*, net supplies the *pipe*.
- Attenuation: per-grant size caps + mime allowlist + rate limit; handles are session-scoped
  (persisting a document = the app's own serialized state, not a retained OS handle).

## 2. Clipboard — `clip:*`

- `Cmd ClipWrite(text)` (v1 text; image-by-handle later) — user-gesture-gated by the host.
- `Cmd ClipRead(C)` → `msg(string)` — **prompted** (browser permission model), pasted content
  arrives as data (sanitized at render like any string; pasting into the rich-text editor routes
  through the `EditOp` protocol, `DESIGN-flux-text.md §4`).
- Never ambient: no clipboard events without the capability; no format sniffing in-script.

## 3. Notifications, badges & scheduled wake — `notify:*`, `schedule:*`

**Why:** "someone replied", mentions, reminders — the retention loop of forums/social/messaging;
also the delivery channel local `alert` lacks.
- `Cmd Notify(template, args, clickMsg?)` — **templated** content (the `share:twitter` gabarit
  discipline — no free strings to the OS layer), host renders the OS/browser notification;
  per-app rate limits + user consent per the browser permission model.
- `Cmd SetBadge(n)` / `ClearBadge` — pane/app icon badge (LM-rendered; OS badge where supported).
- In-app `toast(…)` is a `ui` primitive (display catalogue) with an `aria-live` contract — chrome,
  not this capability.
- `Cmd ScheduleWake(at: time, payload, C)` under `schedule:*` — the host fires at `t`: app open ⇒
  ordinary `msg`; app closed ⇒ **relaunch + launch-msg**. **Delivery clause (normative):** a
  host-initiated (re)launch — notification click, scheduled wake, deep-link — delivers its
  payload as **the first journaled msg(s) of the new session**, via the declared ctor, ordered
  before any other `Sub` delivery. This is purely a *delivery* rule: the journal remains the
  sole source of truth; `update` remains the sole Model producer (the two named exceptions of
  app-plane §2 are unchanged).
- **Remote push** (server-originated, app closed, cross-device) = `DESIGN-flux-server.md`
  (`push:send` fan-out); this section is the local/client half.
- Background *continuous* execution stays out (browser reality): wake = relaunch + msg, alive-
  while-hidden stays `display:keepalive`.

## 4. Offline, cache & connectivity (capability face of the net design)

Specified in `DESIGN-flux-net.md` (cache policy per grant, offline `Cmd` queue riding
`idempotencyKey`, `Sub OnConnectivity(C)` as discrete journalized edges); surfaced here as the
capability rows `net:offline` (queue + cache) — **non-goal reaffirmed:** offline multi-writer
merge (the CRDT non-goal, app-plane §8d); the queue is single-user, replayed on reconnect,
completion msgs late-arriving under the epoch-token discipline.

## 5. App auth & identity for BYO backends — `auth:*`

**Why:** apps with accounts on their **own** backend (not just OAuth-to-known-providers).
- `Cmd AuthPasskey(action: Register|Login, rpRef, C)` — the host performs the **WebAuthn
  ceremony**; the script receives an opaque session handle + `msg` verdict. Keys never exist
  script-side (they never exist host-side either — platform authenticator).
- `Cmd AuthLogin(formRef, C)` — credentials collected in a **host-vetted form surface** (the
  wallet-picker precedent: sensitive input never transits script memory), exchanged against the
  app's declared endpoint (a `NetSpec` template), session token **host-held** (the net §7.2
  `TierB` handle model generalized beyond OAuth).
- Session lifecycle as `msg`s: `OnSession(C)` (established/refreshed/expired/logged-out); refresh
  is host-automatic under the grant; `Cmd Logout`.
- Identity exposed to the app stays **pairwise-opaque** (the social `userId` discipline) unless
  the app's own backend account is, by definition, the identity.

## 6. Payments & monetization — `pay:*`

- `Cmd Pay(sku, qty, C)` → host-mediated checkout (provider-side UI; the script never sees
  instruments) → `msg` verdict `variant{ Paid(receiptRef) | Declined | Cancelled | Pending }`.
- `Sub OnEntitlement(C)` — server-verified entitlements/subscriptions (receipt validation =
  `DESIGN-flux-server.md`); amounts are `decimal money[Q]` (A11/A9).
- Seller side: vendor-verified tier only (the `broker:execute`/`chain:send` trust bucket);
  marketplace app-purchase (`flux_app_access`) is unchanged — this capability is *in-app*
  commerce.

## 7. Media ops, capture & sensors — `image:*`, `capture:*`, `geo:*`, `motion:*`

- **Image ops (handles, closed catalogue):** `Cmd ImageOp(handle, op, C)` with
  `variant ImgOp { Resize(w,h,fit) | Crop(rect) | Rotate(quarter) | Filter(preset) | Meta }` →
  new handle / `msg` metadata (dims, mime). No pixels in-script — the only sandbox-compatible
  shape (2-D convolution/FFT in-script is a non-goal).
- **Capture:** `Cmd CapturePhoto(C)` → asset handle; `Cmd ScanQr(C)` → `msg(string)` (decoded
  payload as data) — consent-gated, distinct from the A/V *call* path (net §7.4 / display §10.8).
- **Geolocation `geo:read`:** `Cmd GeoOnce(accuracy, C)` and `Sub OnGeo(minInterval, C)` —
  coarse-by-default consent tiers; positions delivered as journalized `msg`s (replay = data).
- **Orientation/motion:** discrete-edge `Sub`s only (threshold crossings, shake gesture) per the
  `[HeldFromEdges]` discipline — a raw continuous sample never enters a Model.
- **Generic share `share:generic`:** `Cmd Share(record{ text?, urlRef?, fileHandle? })` — the Web
  Share sheet, superseding the single-network template (which remains as a preset). The free `text?` is admitted here — unlike a silent OS string — because the host share sheet is **visible and user-gesture-gated**: the user sees and can edit the payload before send.
- **Wake-lock `display:awake`:** keep-screen-on while visible — sibling of `display:keepalive`.

## 8. Print & document export — `doc:print`

- `Cmd Print(viewRef)` / `Cmd ExportPdf(viewRef, C)` — the host renders the pane's retained
  scene/UiTree to **paged media** (host-owned pagination; header/footer tokens; page-break hints
  as cosmetic strata-(b) container props). Output of `ExportPdf` = a file handle (§1) →
  save/share. Pure host render of an already-sanitized tree — no new script surface beyond the
  `Cmd` + hints.
- `Cmd ExportImage(sceneRef, format: Png|Svg, C)` — same family: the host renders a scene/canvas
  to a raster (PNG) or vector (SVG, sanitizer-emitted) file handle — the drawing-tools export
  path; script never touches pixels.

## 9. Typography — custom fonts as vetted assets — `asset:font`

- A font is a **host-loaded vetted asset** (key, quota, sanitized — the `asset:load` discipline)
  extending the typography token allowlist **per app**; no `@font-face`, no font URLs (the
  display §10.2 exclusion holds — this is its sanctioned relaxation).
- **Determinism:** each font+version lands **pinned text metrics** joining the `[TextMetric]`
  set — layout stays byte-stable across machines. Fallback chain declared (missing font ⇒ token
  default + diagnostic, never silent reflow drift).

## 10. Runtime app composition — `ui:embed` + `appView`

- `appView(appId, params?) -> ui` — the host instantiates the target app in a **child slot**:
  own WASM realm, own journal, own grants (**never inherited** from the embedder, either
  direction — ocap discipline; embedding never amplifies authority).
- Embedder ⇄ embeddee communicate only via declared `params` (initial data) and the **context
  bus** (both capability-gated) — no direct Model access, no shared journal.
- Lifecycle rides the slot PORT (mount/suspend/dispose — the `chartView` cycle generalized);
  a crashed embeddee shows the LM error card in its slot, embedder intact.
- Consumers: dashboards hosting mini-apps, course pages embedding exercises, marketplace
  "app-in-app" composition (complements package-level composition, lang §4.6.5).

## 11. Capability table additions (mirrored into app-plane §3 — SSOT there; retained here for the host-side attenuation spec)

| Capacité | Autorise | Atténuation hôte |
|---|---|---|
| `file:pick` / `file:save` / `file:drop` | picker, save-as, OS drops | mime allowlist + size caps + handles session-scoped |
| `clip:read` / `clip:write` | clipboard | gesture-gated, prompted read, text v1 |
| `notify:send` | `Notify`/badges | templated only, rate-limited, consent |
| `schedule:wake` | `ScheduleWake` | host-fired; launch-msg = first journal entry |
| `net:offline` | cache policy + offline queue | idempotency keys, quota |
| `auth:passkey` / `auth:session` | WebAuthn, BYO sessions | ceremonies host-side, tokens host-held |
| `pay:checkout` | `Pay`/`OnEntitlement` | provider UI host-side, vendor-verified sellers |
| `image:ops` / `capture:photo` / `capture:qr` | image ops, camera capture, QR | handles only, consent per capture |
| `geo:read` / `motion:edges` | position, motion edges | coarse default, discrete edges only |
| `share:generic` | Web Share sheet | host sheet, user-gesture-gated + visible before send (no silent OS string); `text?` surfaced in the sheet, url/file by ref/handle |
| `doc:print` | print / PDF export | host-paged render of sanitized tree |
| `asset:font` | vetted font assets | pinned metrics, fallback declared |
| `ui:embed` | `appView` | child realm/journal/grants isolated |
| `display:awake` | screen wake-lock | visible-only, revocable |

## 12. Constraints & additivity

Every row = the standard mould (inert `Cmd` + journalized `msg` + default-deny + host-held
resources); `Sub` additions use the `OnX(args,C)` carve-out; `toast`/`appView` join the closed
`ui` catalogue via gate-A0 mechanics; the launch-msg **delivery clause** (§3) is worded next to
the two named Model-producer exceptions without widening them. Fire-and-forget `Cmd`s under a
revoked capability follow the `[ErrCapRevoked]`/drop+audit policy unchanged. **No item touches
lattice, grammar, arrows, firewall, totality, or the memory plan.**

## 13. Open questions

1. `file:*` handle lifetime across suspend/resume (session-scoped recommended; re-pick on resume).
2. Payments provider set for v1 (`pay:*` is provider-agnostic by design; Stripe-class first?).
3. `capture:*` on desktop browsers without camera — degrade to file-pick fallback declared?
4. `appView` depth cap (embedder-in-embedder) — recommend depth 1 in v1.

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
