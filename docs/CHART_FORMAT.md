# Spotify Mania chart format (version 2)

Charts are JSON files, conventionally named `*.smchart.json`. Version 1 files
are still read and upgraded automatically. Unknown extra fields are kept, so the
format can grow without breaking older files.

```json
{
  "format": "spotify-mania-chart",
  "version": 2,
  "id": "my-song-normal-1k2j3h",
  "meta": {
    "trackId": "spotify:track:66KFTUgLPCEIlaqT3xUTEp",
    "title": "Song title",
    "artist": "Artist",
    "album": "Album (optional)",
    "durationMs": 160000,
    "difficulty": "Normal",
    "level": 4.2,
    "creator": "you",
    "source": "editor",
    "generated": false,
    "tags": ["optional"],
    "createdAt": "2026-11-26T18:00:00.000Z",
    "updatedAt": "2026-11-26T18:00:00.000Z"
  },
  "timing": { "offsetMs": 0, "bpm": [{ "t": 0, "bpm": 147 }] },
  "notes": [
    { "t": 1000, "lane": 0, "type": "tap" },
    { "t": 1500, "lane": 2, "end": 2250, "type": "hold" }
  ],
  "events": [{ "t": 30000, "type": "section", "value": "chorus" }]
}
```

| Field | Meaning |
| --- | --- |
| `id` | Chart identifier, unique in your library (required). |
| `meta.trackId` | Song identifier: `spotify:track:…`, `file:<fingerprint>` (local audio), `synthetic:…`, or `null`. Charts with the same `trackId` are difficulties of one song. |
| `meta.difficulty` | Name; the standard set is Beginner, Easy, Normal, Hard, Expert. Other names are allowed. |
| `meta.level` | Difficulty estimate, roughly 1–10 (0–20 accepted). Kept for compatibility; the app shows a **star rating** computed from the notes instead (see below), so `level` never needs to be accurate. |
| `meta.source` | `builtin`, `editor`, `import`, `user`, `audio-file`, `spotify-analysis` or `synthetic`. |
| `meta.generated` | `true` when the automatic generator placed the notes. Generated charts also carry `meta.generator` (name, version, parameters, analysis summary). |
| `meta.audio` | For `audio-file` charts: the file's name, size and duration. Only this fingerprint is stored, never the audio. |
| `timing.offsetMs` | Added to every note time (chart-level sync correction). |
| `timing.bpm` | Tempo points `{ t, bpm }`. Informative: used for the in-game beat pulse when the tempo is reliable. There is no chart editor. |
| `notes[].t` | Start time in ms from song start (≥ 0). |
| `notes[].lane` | 0–3, left to right (D F J K by default). |
| `notes[].end` | Present means a hold note; the end must be ≥ 20 ms after `t`. |
| `notes[].type` | Optional `tap` / `hold`; must agree with `end`. |
| `events` | Optional timed markers `{ t, type, value? }`, ignored by gameplay for now. |

## Validation

Imports are rejected, with a list of problems, for:
- corrupt JSON, the wrong `format`, or an unsupported `version`;
- missing `id`, title, artist, difficulty or duration;
- negative times, lanes outside 0–3, hold ends not after their start, or holds shorter than 20 ms;
- a `type` that doesn't match the note;
- duplicate notes, or notes that start inside a hold (or overlap the previous note) in the same lane;
- notes after `durationMs`, or malformed `bpm` or `events`.

Out-of-order notes are sorted, with a warning. Other warnings (no notes, more
than 25 notes per second, holds under 60 ms) never block play.

## Automatic generation (v2): how it works and its limits

The inputs are a local audio file you choose (`audio-file`) or Spotify's own
audio-analysis metadata for a track (`spotify-analysis`). Spotify's protected
audio is never read, captured or downloaded.

**Analysis** (`src/analysis/rhythm.ts`, `dsp.ts`). These algorithms are ported
from librosa (ISC licence) to TypeScript; there are no runtime dependencies.
- Log-power mel spectrogram (2048/512, 96 bands) and median-filter
  harmonic/percussive separation (Fitzgerald 2010).
- Superflux onset strength on the full, percussive, harmonic and
  low/mid/high-band signals, with librosa's peak picking and a latency
  correction (onset error about 4 ms on synthetic tests).
- Tempo from a tempogram with a log-normal prior. The metrical level (half or
  double, 3:2) is chosen by beat alignment, a backbeat measure (bass and snare
  alternating) and bass-aware off-beat evidence.
- The Ellis (2007) dynamic-programming beat tracker, following a local tempo
  curve when the tempo changes.
- Bar phase (4/4 assumed), straight-versus-triplet subdivision per beat, an
  energy curve, and phrase boundaries from a beat-synchronous novelty curve
  (Foote 2000).

**Generation** (`src/analysis/generator/`) is deterministic, with an optional seed.
1. *Rhythm selection.* Metrical grid slots are scored by salience: onset
   strength, percussiveness, local contrast and metrical weight. Per phrase,
   the strongest slots are kept up to a density that follows the phrase's
   intensity, with minimum gaps and a cap on fast-run length. Bars are nudged
   toward the phrase's most common rhythm, so rhythmic motifs repeat.
2. *Holds* go on new tonal events whose energy actually sustains, released on
   the grid. *Chords* go on strong on-beat bass or percussive accents in loud
   phrases, with a per-phrase budget and spacing (Easy: phrase starts only;
   Beginner: none).
3. *Lanes.* Evenly spaced fast runs become patterns: stairs, rolls, trills,
   zigzags, hand alternation, and jumptrills on Expert. The run's pitch trend
   sets the direction. A recurring rhythm reuses its pattern within a phrase
   and is mirrored in later phrases. Slower notes follow the register of the
   harmonic content. Chords use readable shapes.
4. *Quality control.* Fixes blocked or overlapping holds, too-fast same-lane
   repeats, three-in-a-row lanes, one-hand fast trills, density spikes, too
   many chords, long gaps in active music, and lane imbalance (by mirroring
   whole phrases). It prefers moving notes to deleting them. Every fix is
   counted in `meta.generator.params.qc`.

**Star rating.** The app rates every chart from its notes alone (src/charts/rating.ts), so built-in, generated and imported charts are rated the same way and nothing in the file can change the number. It follows osu!mania's classic strain model: each note adds strain to its own column (decaying fast, so jacks build up) and to an overall strain (decaying slower, so sustained density builds up), with bonuses around held notes; the hardest 400 ms sections dominate (weights 1, 0.9, 0.81, …). Ratings compare charts within spotify!mania, not with osu!.

**Generator version 3** (`meta.generator.version`). For Spotify songs it adds a melodic contour from Spotify's per-segment pitch data (lanes follow the melody), detects repeated sections (a second chorus copies the first one's rhythm and lanes; `params.repeatCopies` counts the copied notes), merges sustained notes split across analysis segments into holds, and takes bar length from the real bars (3/4 as well as 4/4). For audio files, beats, bars and melody notes come from two neural models (Beat This!, Basic Pitch) when they load; `meta.generator.analysis.method` then ends in `+beat-this-small+basic-pitch`. Charts from older versions can be rebuilt from the Charts screen.

**Generator version 4.**
- *Difficulty potential.* Each section is measured for playable material, not loudness: attacks per second, how much of the eighth/sixteenth grid actually sounds, syncopation, accent contrast, melodic movement and percussiveness, scaled down when the beat grid is unreliable. The song's potential (`params.potential`: low, moderate, high, very high) is between the average and its busiest 30 %.
- *Density.* A section's target is `(npsBase + npsRange × potential) × (0.8 + 0.3 × loudness)`, capped by the difficulty's share of the attacks that are actually there (Beginner 22 % … Hard 84 %, Expert 100 %), so a sparse ballad stays easy at every level and a dense, syncopated track can reach a much higher ceiling; harder difficulties always have material the easier ones left out. `params.utilization` is notes ÷ target (below 1 when the song simply has fewer attacks).
- *Patterns.* Families: walk (melody contour), alternate, stairs, trill, zigzag, roll, split, anchor, jumptrill, jumpstream. Choice depends on the section (percussive → trills and alternation, melodic → stairs and contour, high potential → anchors, rolls, jumpstreams), avoids repeating the last family, and needs an even stream for pulse-based shapes; uneven syncopated bursts use alternate, stairs, split or zigzag. A motif that recurs in a phrase is mirrored in the second half of each 8 bars. Chord shapes don't repeat back to back.
- *Styles* (`params.style`): balanced, rhythm (drums, accents, trills), melodic (pitch contour, holds, fewer chords), technical (denser where possible, anchors, jumpstreams), flow (stairs and small steps; hand-crossing shapes off).
- *Quality evaluation* (`params.quality`): average and peak notes per second, alignment with detected attacks, pattern variety (entropy of 4-note lane sequences) and the share of the most common one, lane imbalance, chord ratio, rhythm variety, section contrast, how density follows potential, fast jacks and long gaps. A metric without enough data is `null`. Three seeded candidates are built per difficulty and the one with the best defined score is kept (variety minus penalties for one shape dominating, lane imbalance, notes off the music and fast jacks). It ranks candidates; it doesn't measure fun.
- *Variations* (`params.variation`): the same song, style and variation always give the same chart; *Regenerate charts* makes the next variation and replaces the song's charts.

Difficulty changes several things together: grid depth (Beginner beats, Easy
eighths, Normal and up sixteenths or triplets), density, minimum gaps, run
length, pattern vocabulary, chord rate and size, and hold length.

**Inspecting a chart.** Charts screen → *Inspect* shows the notes against the
detected onsets, downbeats and phrase boundaries, plus the pattern families,
motif repeats, seed and QC fixes. Generated charts store these markers in `events`.

**What the automated tests do and don't show.** On synthetic music they verify
tempo (7 of 8 styles exact; a slow ballad reads at double tempo), onset timing,
triplet detection, following a tempo change, chart validity, playability,
lane balance, notes on detected rhythm, difficulty progression,
reproducibility, and holds only on sustained sounds. They cannot judge whether
a chart is fun or musical; that needs playing real songs.

**Known limitations**
- Slow songs with eighth-note hi-hats may be read at double tempo, which charts
  fine but is busier. Free-tempo or rubato music and abrupt tempo changes can still drift.
- 4/4 is assumed for bar positions on local files. Spotify's analysis provides real bars.
- The "register" used for lane direction is the centre of the harmonic
  content, not pitch tracking. Instruments aren't identified. Phrases are
  texture and energy changes, not labelled sections.
- Dense mixes give more onsets than a human mapper would use. Salience
  ranking reduces this but doesn't eliminate it.
- No machine-learning models are used. Model-based mappers (ManiaMapper,
  Mapperatorinator) need Python and PyTorch plus model weights, which can't
  run inside Spotify. ManiaMapper's pattern-class and refinement ideas informed
  this design.
