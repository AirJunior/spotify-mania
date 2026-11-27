# Spotify Mania: architecture plan

> **This is the original Phase 1 plan, kept for reference.** The principles,
> engine design (sections on timing, judging, scoring and sync) and the
> platform split still describe the code. These parts differ from what was built:
>
> - **No chart editor** was built (no `editor/`, no undo/redo, no "Open editor").
>   Chart sources are built-in charts, JSON import, Spotify-analysis generation
>   and local audio-file generation.
> - **No osu!mania importer.**
> - The UI became a full Spotify client ("shell", `src/shell/`) plus a theme
>   (`theme/SpotifyMania`, `src/theme/entry-theme.ts`) that opens it at startup.
>   The game screens live in `src/ui/app/` (select, results, charts,
>   diagnostics) with shared state in `src/ui/app/context.ts`. The controller
>   is `src/ui/game-app.ts`.
> - Note skins: `src/render/skins/`. Lyrics: `src/integration/lyrics.ts` (LRCLIB)
>   and `src/shell/lyrics-view.ts`.
> - The phase plan's later numbering changed (Phase 6 was skipped; Phases 8–10
>   became UI polish, QA, and installation and docs).
>
> The current folder layout is in the README. Environment findings are in
> [SPICETIFY_COMPATIBILITY.md](SPICETIFY_COMPATIBILITY.md).

## 1. Principles

1. **The core is pure.** Chart model, judgement, scoring and session logic
   have no DOM, no Spicetify and no wall clock. They take time as an input,
   which makes them deterministic and unit-testable under Node.
2. **Spotify is a plug-in.** All Spotify access goes through one adapter that
   implements a `PlaybackSource` interface. The same engine runs against an
   `HTMLAudioElement` source (standalone, user files) and a fake source (tests).
3. **One clock, one loop.** A single `Conductor` answers "what song time is
   it?", and a single `requestAnimationFrame` loop drives rendering. Input is
   event-driven and timestamped, not polled per frame.
4. **Logic is separate from rendering.** The renderer reads a snapshot of the
   game state and never mutates it.
5. **Everything is disposable.** Every listener, timer, observer and loop is
   registered with a `Disposer`, and unmounting the app releases all of it.
6. **No fake features.** Unavailable capabilities are detected and explained
   in the UI, never simulated.

## 2. Technology decisions

| Decision | Choice | Why |
| --- | --- | --- |
| Language | TypeScript (strict), erasable syntax only | Type safety. Node 24 runs the tests directly with no transpile step |
| Bundler | esbuild | One dependency; emits the IIFE that Spicetify needs |
| Runtime dependencies | **None** | React comes from `Spicetify.React`; everything else is hand-written |
| UI framework | Framework-free DOM (`ui/dom.ts`); React only as the mount shell | No dependency on Spotify's internal React version; the standalone build works without React; no re-render cost in gameplay |
| Playfield | Canvas 2D | Four lanes of rectangles and sprites are well within 2D canvas limits at 144 Hz or more. WebGL would add complexity for no visible gain. Glow comes from pre-rendered sprites, not per-frame `shadowBlur` |
| Tests | `node:test` + `node:assert` | Built in; no test framework dependency |
| Persistence | `Spicetify.LocalStorage` for settings; IndexedDB for charts and scores | localStorage is shared with Spotify and capped at about 5 MB |

## 3. Layers

```
┌──────────────────────────────────────────────────────────────────┐
│ app/          composition root: entry-spicetify.ts, entry-standalone.ts │
├──────────────────────────────────────────────────────────────────┤
│ ui/           screens (home, play HUD, pause, results, settings,        │
│               editor, calibration), router, focus/keyboard nav          │
├───────────────┬─────────────────┬────────────────────────────────┤
│ render/       │ input/          │ charts/ + analysis/             │
│ canvas,       │ key mapping,    │ repository, import/export,      │
│ sprites, fx   │ timestamped     │ generators (Spotify analysis,   │
│               │ lane events     │ user audio, synthetic)          │
├───────────────┴─────────────────┴────────────────────────────────┤
│ core/   chart model · timing/Conductor · gameplay/Session ·           │
│         judgement · scoring · state machine        (pure, no DOM)     │
├──────────────────────────────────────────────────────────────────┤
│ platform/     PlaybackSource interface + adapters:                       │
│               SpicetifyPlayback · HtmlAudioPlayback · FakePlayback       │
│               Storage interface + adapters                                │
└──────────────────────────────────────────────────────────────────┘
```

Dependencies point **down only**. `core/` imports nothing from the other
layers, and only `platform/spicetify/` touches the `Spicetify` global. (The
Phase 1 probe lives in `integration/spicetify/`; Phase 5 moves it to
`platform/spicetify/diagnostics`.)

## 4. Directory layout (target)

```
src/
  app/            entry-spicetify.ts, entry-standalone.ts, App.ts (wiring)
  core/
    chart/        types.ts, validate.ts, serialize.ts, timing-points.ts
    timing/       conductor.ts, clock.ts
    gameplay/     session.ts (note states, hit resolution, holds), phases.ts
    judgement/    windows.ts, judge.ts
    scoring/      score.ts, accuracy.ts, grade.ts
    util/         disposer.ts, emitter.ts, rng.ts (seeded)
  platform/
    playback.ts   PlaybackSource interface
    spicetify/    playback.ts, metadata.ts, diagnostics.ts
    html-audio/   playback.ts (standalone + user files)
    fake/         playback.ts (tests, synthetic runs)
    storage/      kv.ts (settings), idb.ts (charts/scores)
  input/          keyboard.ts, bindings.ts
  render/         playfield.ts, sprites.ts, effects.ts, hud.ts, layout.ts
  charts/         repository.ts, import.ts, export.ts, sources.ts
  analysis/       spotify-analysis.ts, onset-detect.ts (+ worker), synthetic.ts
  editor/         editor-state.ts, editor-view.ts, commands.ts (undo/redo)
  settings/       schema.ts, defaults.ts, migrate.ts, store.ts
  ui/             dom.ts, router.ts, screens/*, components/*
  styles/         app.css, tokens.css
test/             one *.test.ts per core module + adapter fakes
dev/              standalone harness page (Phase 2)
docs/
scripts/          build, install, sync-types
```

## 5. Core contracts

```ts
// platform/playback.ts: everything the engine needs from a music source.
interface PlaybackSource {
  readonly kind: "spotify" | "html-audio" | "fake";
  getAnchor(): PlaybackAnchor | null;          // latest known position fix
  getTrack(): TrackInfo | null;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(ms: number): Promise<void>;
  on(event: "anchor" | "track" | "ended" | "unavailable", cb: (...a: any[]) => void): () => void;
  dispose(): void;
}
interface PlaybackAnchor {
  positionMs: number;        // song position at `atPerfMs`
  atPerfMs: number;          // performance.now() domain (converted from Date.now)
  rate: number;              // 1 while playing, 0 while paused or buffering
  durationMs: number;
}
interface TrackInfo {
  id: string;                // spotify:track:… | file:<hash> | synthetic:<seed>
  title: string; artists: string[]; album?: string; artUrl?: string;
  durationMs: number; isLocal: boolean; analysisAvailable: "unknown" | boolean;
}

// core/chart/types.ts
interface Chart {
  format: "spotify-mania-chart"; version: 1;
  meta: { trackId: string; title: string; artist: string; durationMs: number;
          difficulty: string; level?: number; creator?: string;
          source: "editor" | "import" | "spotify-analysis" | "audio-file" | "synthetic";
          createdAt: string; updatedAt: string };
  timing: { offsetMs: number; bpm: { t: number; bpm: number; meter?: number }[] };
  notes: Note[];             // sorted by t, then lane
}
type Note = { t: number; lane: 0 | 1 | 2 | 3; end?: number };  // end → hold note

// input/keyboard.ts → core
interface LaneInput { lane: 0 | 1 | 2 | 3; down: boolean; perfMs: number }
```

## 6. Timing and synchronisation (the critical path)

**What Spotify gives us (verified statically):** a state anchor
(`positionAsOfTimestamp` at wall-clock `timestamp`), `isPaused`, `isBuffering`
and `speed`; an `onprogress` event every 100 ms; and state-change events. It
does not give its audio output latency.

**Conductor design:**

1. Convert each Spotify anchor to the `performance.now()` domain once
   (`perfMs = anchor.timestamp - Date.now() + performance.now()`), so all game
   math uses one monotonic clock.
2. `songTime(perfNow) = anchor.positionMs + (perfNow - anchor.atPerfMs) * rate + userOffsetMs`.
3. Each time a new anchor or `onprogress` sample arrives, compare it with the
   prediction:
   - |error| ≤ 4 ms: ignore (noise).
   - 4–60 ms: **slew** by correcting about 10% of the error per sample. Notes
     never visibly jump, and song time never runs backwards while playing.
   - > 60 ms, or a new track, seek or pause: **hard resync**. During play this
     counts as an interruption (section 8).
4. Input is judged at the key event's own `KeyboardEvent.timeStamp`, mapped
   through the Conductor, **not** at the next frame. Frame rate therefore never
   affects judgement accuracy.
5. Two user offsets: **audio offset** (shifts judgement, compensating for the
   output device and Bluetooth latency) and **visual offset** (shifts drawing
   only, compensating for display latency). Phase 6 adds a calibration screen.
   It uses tap-along on a track whose beat grid is known (Spotify analysis when
   available, or the user's own beat-marked chart) rather than a Web Audio
   click, because Web Audio output latency differs from Spotify's audio path.

The probe already measures `onprogress` jitter and the difference between
`getProgress()` and our extrapolation. Phase 6 tunes the thresholds above from
those numbers rather than from guesses.

## 7. Gameplay rules (initial values, tunable in settings later)

| Judgement | Window (±ms) | Accuracy weight |
| --- | --- | --- |
| Perfect | 25 | 100% |
| Great | 50 | 80% |
| Good | 90 | 50% |
| Bad | 130 | 20% (breaks combo) |
| Miss | beyond Bad, or unhit after the late edge | 0% (breaks combo) |

- **Hit resolution:** a key-down in lane *L* judges the earliest unjudged note
  in *L* whose window contains the input time. A press outside every window is
  a "ghost tap": no penalty by default, configurable.
- **Miss detection:** each frame (and at session end), any note whose late
  window has passed is marked missed. This is deterministic given song time.
- **Hold notes:** the head is judged like a tap. The hold must be kept until
  `end - releaseLeniency` (default 70 ms). Releasing earlier makes the tail a
  Miss and breaks combo. Releasing after the end is fine. The tail scores as
  its own judgement.
- **Score:** `1,000,000 × Σ weight / (notes + holdTails)`. That is
  accuracy-based and independent of combo, so a long song is not dominated by
  combo multipliers. Max combo is tracked and shown separately. Grades:
  SS 100%, S ≥ 95, A ≥ 90, B ≥ 80, C ≥ 70, D below that.
- **Fail / game over:** a health bar (drains on Miss and Bad, recovers on
  hits). A "No-fail" setting disables it. Game over pauses Spotify and shows
  the results screen with "Failed".

## 8. Session state machine

```
Idle ─select chart─► Ready ─start─► Countdown ─► Playing ⇄ Paused
                                                   │  │       │
                                    track end/last note  │   quit
                                                   ▼  ▼       ▼
                                                 Results ◄──── Interrupted
```

| Event while Playing | Response |
| --- | --- |
| User pauses (Esc) | Game pause → `PlaybackSource.pause()` |
| Spotify paused externally (media key, other device) | Game enters Paused. Resume button, then a 3-2-1 countdown |
| Buffering | Freeze song time; no misses accrue; resume when the anchor moves |
| Seek detected | Interrupted (ranked play); practice mode re-syncs instead |
| Track changed / skipped | Interrupted with partial results |
| Track ended / last note + 1.5 s | Results |
| Window blur | Release all held lanes; auto-pause (configurable) |
| Ad, episode, local file without chart | Blocked with a clear message; "practice with synthetic chart" offered |
| Playback on another device (Connect) | Warning: timing is unreliable. Allowed only in practice mode, if detection works (Runtime-pending) |

Restart = `seek(0)`, wait for the anchor, countdown, start a new Session.

## 9. Input

- `keydown`/`keyup` on `window`, **capture phase**, attached only while a
  playfield is active. Bindings use `KeyboardEvent.code` (layout-independent);
  defaults are `KeyD KeyF KeyJ KeyK`.
- Bound keys call `preventDefault()` and `stopPropagation()` during play, so
  Spotify's Mousetrap shortcuts never fire. Other keys pass through.
- `event.repeat` is ignored. Per-lane down state makes duplicate downs
  harmless.
- Ignored while focus is in a text input. Rebinding UI captures the next key
  and rejects duplicates and reserved keys (Esc, Tab).

## 10. Rendering

- One canvas, sized by a `ResizeObserver`, with a `devicePixelRatio`-scaled
  backing store. Layout is recomputed only on resize.
- Draw order: background (dimmed album art, pre-blurred once), lanes,
  judgement line, notes (visible window only, found by binary search from a
  per-lane cursor), hold bodies, effects, HUD.
- Note, glow and particle sprites are pre-rendered to offscreen canvases when
  the theme or size changes. Hot paths make no per-frame allocations (pooled
  particles, reused arrays).
- The loop stops when the app unmounts or the session is not in a running
  state, and pauses on `visibilitychange`.
- Scroll speed is in lane-heights per second, independent of refresh rate.
  Visual offset is applied here.

## 11. Charts

- **Format:** JSON (section 5), versioned, with a validator that returns
  human-readable errors and line items: unsorted notes, overlapping notes in a
  lane, holds with `end ≤ t`, out-of-range lanes, notes past the duration.
- **Storage:** IndexedDB `charts` store keyed by `trackId + difficulty`;
  `scores` store keyed by chart. Export/import as `.smchart.json`.
- **Sources:**
  1. Built-in editor (Phase 8).
  2. Imported file or pasted JSON (Phase 7). An osu!mania 4K `.osu` importer
     is a possible extra, for files the user owns.
  3. Spotify analysis generator (Phase 7, only when `getAudioData` works):
     beats and tatums as a time grid, segments' loudness and onset strength
     choosing which grid points get notes, sections controlling density per
     difficulty, and a seeded RNG (trackId + difficulty) so output is
     deterministic. Playability rules: no jacks above a speed cap, limited
     chords on Easy, and holds on sustained segments.
  4. User-provided audio file: decoded with `AudioContext.decodeAudioData`,
     spectral-flux onset detection plus tempo estimation in a Worker, played
     through `HtmlAudioPlayback`. It is never mixed with or substituted for
     Spotify's stream.
  5. Synthetic charts: patterns at a chosen BPM for testing, calibration and
     practice.
- **Missing chart for the current track:** the home screen offers
  "Generate" (if analysis is available), "Open editor", "Import" or
  "Practice (synthetic)".

## 12. Settings and persistence

A versioned schema with defaults and migrations; invalid stored values fall
back to defaults with a console warning. Covers: key bindings, scroll speed,
audio and visual offset, judgement display, hit sounds on/off and volume (Web
Audio, played with latency awareness), background dim, effects level
(full/reduced/off, honouring `prefers-reduced-motion`), health/no-fail, ghost
tap penalty, auto-pause on blur. Stored under the `spotify-mania:` prefix in
`Spicetify.LocalStorage`.

## 13. UI and visual direction

- **Screens:** Home (now-playing card with art, chart status per difficulty,
  best score, start), Play (playfield + minimal HUD: score, accuracy, combo,
  progress bar), Pause overlay, Results (grade, judgement breakdown, hit-error
  histogram, max combo), Settings, Calibration, Editor.
- **Look:** near-black base, one neon accent derived from the album art via
  `colorExtractor` (fallback teal `#4df0d0`, secondary violet), restrained
  glow on notes, receptors and hit bursts only. Typography inherits Spotify's
  UI font, with tabular numerals for counters and a heavy, tracked wordmark.
  Motion: short (120–200 ms) eased transitions, scale-and-fade hit bursts, and
  a combo counter that pulses rather than bounces.
- **Accessibility:** full keyboard navigation of menus (arrow keys, Enter,
  Esc), visible focus rings, a reduced-motion mode, and judgement colours that
  are also distinguished by text.
- All CSS is scoped under `.smania-root`; nothing styles Spotify's own DOM.

## 14. Errors and lifecycle

- Typed `AppError { code, userMessage, detail }`, shown in an inline banner;
  `showNotification` for transient events.
- Startup waits for `Spicetify.Player.origin._state` (with a timeout and a
  clear message) before wiring the adapter.
- Navigating away from the app unmounts the shell, which disposes the session,
  input, loop, observers and Player listeners. Re-entering builds fresh
  instances, so listeners are never duplicated.

## 15. Testing strategy

| Level | What | How |
| --- | --- | --- |
| Unit | chart validation, judgement, scoring, holds, conductor slew/resync, settings migration | `node:test` with a fake clock and `FakePlayback` |
| Simulation | full sessions from synthetic charts with scripted inputs (perfect, late, mashing, missing) | Deterministic; asserts final score and judgement counts |
| Bundle smoke | built `index.js` exposes `render()` and the manifest is valid | `node:vm` (exists now) |
| Standalone manual | renderer, input and feel without Spotify | `dev/` harness with `HtmlAudioPlayback` (Phase 2) |
| In-client manual | sync, interruptions, cleanup | Checklist per phase; the diagnostics probe stays available in a debug panel |

## 16. Phase plan

| Phase | Deliverable | Done when |
| --- | --- | --- |
| **1** | Research, this plan, build scaffold, in-client compatibility probe | Probe report collected from the real client *(waiting on Spicetify being re-applied)* |
| 2 | Standalone prototype: `dev/` harness, canvas playfield, D/F/J/K, taps from a synthetic chart against `HtmlAudioPlayback` | Playable in a browser with no Spotify |
| 3 | Gameplay engine: chart model + validator, Conductor, Session (holds, misses), judgement, scoring, health, state machine, full unit tests | Simulation tests pass; prototype uses the engine |
| 4 | Interface and visual polish: screens, router, HUD, results, effects, theming, keyboard nav | All screens navigable by keyboard; reduced-motion respected |
| 5 | Spotify integration: `SpicetifyPlayback` adapter, metadata, art, track and pause events, interruption handling | Every state-machine row in section 8 verified in the client |
| 6 | Timing sync: drift slew/resync tuned on probe data, offsets, calibration screen | Measured hit-error mean within ±5 ms after calibration |
| 7 | Chart creation and import: repository (IndexedDB), import/export, Spotify-analysis generator, user-file generator, synthetic library | A chart can be produced by each source and played |
| 8 | Chart editor: timeline, snap to BPM grid, place/drag/delete notes and holds, undo/redo, playtest from cursor | Round-trip edit → save → play |
| 9 | Advanced settings and customisation: rebinding UI, themes, note skins, judgement tuning, practice tools (speed, section loop if supported) | Settings persist and migrate |
| 10 | Testing, performance and docs: profiling (no GC spikes during play), cross-refresh-rate checks, installation and troubleshooting guide | Install from scratch by following the README |

## 17. Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| `getAudioData` endpoint removed or restricted | No auto-generated charts for Spotify tracks | Optional by design; editor, import and user-file generation remain |
| `Player.origin._state` internals change in a Spotify update | Sync degrades | Adapter falls back to `getProgress()` plus `onprogress`; the probe flags it |
| Unknown output latency (Bluetooth, Connect) | Late-feeling hits | Calibration; Connect warning |
| Spotify updates wipe Spicetify (already happened once in this session) | App disappears | Documented re-apply steps; no code changes needed |
| SpotX + Spicetify coexistence | Patching conflicts | Out of scope for the code; documented in troubleshooting |
| localStorage shared with Spotify | Quota errors | Charts in IndexedDB; settings are tiny |

## 18. Open questions for you

1. Should playing a chart **require** the matching Spotify track to be
   playing, or may the game start the track itself via `Player.playUri`?
   Recommendation: the game may start it, after confirmation.
2. Are scores/ranking strictly local? Recommendation: yes, no network
   services.
3. Should the diagnostics probe stay reachable after Phase 1 (as a hidden
   debug panel)? Recommendation: yes.
