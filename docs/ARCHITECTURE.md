# J-Master architecture

A technical map of the codebase for contributors. The product intent, a
mastering console where what you hear is exactly what renders, drives every
structural decision here.

## Names

The app speaks to somebody who has never mastered a song. The code was
written for people who have, and keeps its shorter names, in its types and in
project files too:

| In the app | In the code |
|---|---|
| Before, After | `bypass`; the engine's REF path |
| Style, How much of it | preset (`presetId`), `presetAmount` |
| The sliders of a style | `macros` |
| Settings A and B | slots, `snapshots` |
| Loudness, Peak limit, Clipping | `targetLufs`, `ceilingDb`, `clipMode` |
| Problems, What was checked | `diagIssues`, `diagChecks` (`src/state/diagnosis.ts`) |
| Steady the tempo | drift repair (`driftRepair`) |
| Rebuild the top end, Remove shimmer | `airRestore`, `deshimmer` |
| Vocals, drums, bass: of the finished song | `stems`, the lane trims (`src/audio/dsp/stemlanes.ts`) |
| Vocals, drums, bass: stems and recordings | the desk (`src/state/desk.ts`): `deskStems`, `deskTakes`, `faders` |
| Part by part, its Volume | rides (`src/audio/dsp/ride.ts`), their `level` |
| Match a song, Your own releases | match, house sound (`src/lib/house-sound.ts`) |
| Compare versions | takes (`src/state/takes.ts`) |
| Several songs | batch |
| Listen: speakers, as on Spotify | `monitor`, `normPreview` |
| Search | commands (`src/lib/commands.ts`) |

## The WYSIWYG contract

There is one DSP implementation, in `src/audio/dsp/`, and it runs in two
places:

- **Real time:** `src/audio/worklet/processor.ts`, an `AudioWorkletProcessor`
  that *is* the playback source: it holds the full song and whatever is laid
  over it, tracks the playhead sample-accurately, mixes the two, runs the
  `MasterChain`, applies the monitor matrix (mono, sides only, one channel)
  after the chain and *before* metering so the meters read what you hear,
  handles sample-seamless looping, mixes the metronome click in after the
  meter taps, records the microphone in step with the song, and posts meter
  frames (~46 Hz) to the UI. The monitor matrix, a stem heard by itself and
  what Remove shimmer takes away are read only in this file, never by the
  chain or the render worker, so none of them can reach a render.
- **Offline:** `src/audio/render/render-worker.ts`, a worker that runs the
  identical chain for exports, previews, calibration and analysis. Exports
  and the master drawn on the waveform share one function, `renderMaster()`
  in `src/audio/render/master.ts`, so the preview is the export.

Both are bundled by `scripts/build-audio.mjs` (esbuild) into
`public/audio/`, from the same sources. Any DSP change automatically applies
to both paths.

Block size must never change the sound: the preview runs 128-sample blocks
and the export 4096. Every stage is sample-by-sample, or decides on a fixed
grid (Smooth every 32 samples counted from the stream start, a ride every
128 counted from the start of the song), so the two are bit-identical. The
oversampled stages (Character, the top-end rebuild, the clipper) rest when
they have nothing to do, and they too decide that per sample: each keeps a
dry delay line of its own latency, so resting is a pure delay, and waking
primes the oversampler from that line so the first working sample carries on
from the resting ones. Keep it that way when adding a stage:
anything decided "per block" breaks the contract, and `tests/dsp.test.ts`
will say so (it nulls a 128-block render against a 4096-block one).

### Signal flow

```
the song, mixed with what is laid over it (stems, recordings, and
  the shimmer that was found, which goes in negative)
→ source fix (a silent side filled, an inverted side turned back)
→ staging gain (source → −18 LUFS nominal)
→ 18 Hz HPF → Rebuild the top end (a new top octave for band-limited sources)
→ Tone (tilt) → Shape (contour) → Air (shelf)
→ Match a song (10-band correction)
→ Equaliser (6 bands: shelves, bells, high-pass, low-pass; each on both
  channels, the centre only or the sides only)
→ Vocals, Drums, Bass, Highs (the lane trims)
→ Smooth (dynamic high-band tamer)
→ Character (4× oversampled saturation)
→ Density (glue compressor) → Impact (transient shaper)
→ Balance → Width (tilted M/S, bass anchored)
→ start and end + fades + the Volume of each part → output gain
→ Clipping (optional, 4× oversampled) → true-peak lookahead limiter
```

The chain's latency is the same at every setting (Character and the top-end
rebuild are 39 samples each whether working or resting, the clipper another
39 when it is in, then the limiter's lookahead), and the REF path, what
Before plays, runs through the same delays, so switching a stage or comparing
never moves the music in time. The trim and fades read the track position
through a matching delay, so a fade lands on the same samples at any latency.

Continuous parameters are slewed per 128-sample block (~15 ms) for a
zipperless console. The match and equaliser banks keep one biquad per band
for the chain's life and retune it in place when its spec changes, so a
drag never resets the other bands' filter state. A band is tuned by
`tuneBand()` in `src/audio/dsp/eqband.ts`, beside the functions that tune
Tone, Shape, Air and the match curve. `src/lib/tone-curve.ts` adds up the
responses of those same filters for the curve the equaliser draws, and
`tests/curve.test.ts` holds the drawing to the chain within 0.1 dB.

The 4× oversampler (`oversampler.ts`) is two halfband stages with a block
API (`up()` returns a 4× view, `down()` writes back) and a whole-sample
latency; it is flat to 20 kHz and gives the same samples at any block
size.

### Rides

What Part by part changes is a ride (`src/audio/dsp/ride.ts`): one line per
slider, points at seconds of the song, each an offset on top of wherever the
slider stands, straight from point to point and held outside them. Volume has
no slider anywhere else and rides in dB, along with the trim and fades and
ahead of the clipper and the limiter.

The chain reads the lines at fixed places in the song. Every ridden slider
turns once per 128-sample cell counted from the song's first sample, and
the volume is exact every 64 samples with a straight line between. A
block that runs over a cell's edge, or in which a loop wraps, is worked
through stretch by stretch, so blocks of 128, 4096 or 77 samples give the
same master bit for bit (`tests/ride.test.ts`). With nothing riding, none of
this runs. When the ride changes while the song plays, the difference goes
into the slider's own glide: the sound carries on from where it was.

Moving the slider for one part of the song (`partTo()` in
`src/lib/ride-strip.ts`) moves the line between that part's edges, with a
0.12 s ramp at each, and keeps whatever it does within them. Recorded moves
come in as a pass (`src/state/ride-pass.ts`), which is not in the ride yet:
each slider is written down from the moment it is touched, the live chain
simply follows the sliders, and the pass is laid into the ride when it lands:
on pause, at the end of a lap, with recording off, or when something else
wants the console. A lap is one undo step.

### What is laid over the song

`src/audio/layers.ts`. The shimmer that was found, the generator's stems and
your own recordings are all the same thing to the engine: a `Layer`, 16-bit
samples with a scale of their own (a dozen stems of a long song have to fit in
memory) and a place in the song. `mixFor()` says how much of each goes in, and
`mixInto()` is the only code that adds them up: in double precision, rounded
once, in the order the mix names them. The worklet and the render worker both
call it, so the mix obeys the same contract as the chain. With nothing to mix,
the source goes in untouched, bit for bit.

A stem is already *in* the song, so its fader mixes in only the difference:
the song goes in at the gain of The rest and each stem at its own gain less
that. Every fader at 0 is therefore the file itself, a flaw in a stem can't be
heard until its fader moves, and what the stems leave out of the song has a
fader without anybody having to make a file of it. Faders glide for 20 ms in
the worklet and stand still in a render.

The layers live in `SharedArrayBuffer`s: the page, the worker and the audio
thread read one copy.

### Sample rates

The engine runs at 48 kHz. A file at any other rate is decoded at its own
rate (an `OfflineAudioContext` at the file's rate, so the browser converts
nothing) and brought to 48 kHz by the app's own converter,
`src/audio/dsp/resample.ts`: a polyphase Kaiser-windowed sinc with a 130 dB
stopband, flat to 20 kHz, no delay and no change of duration, the two
channels converted in parallel in the two workers. The same converter
delivers 44.1 kHz masters: the conversion happens BEFORE the loudness
solve, so the target and the true-peak ceiling are solved on the very
samples that ship.

Offline, the chain runs without its output limiter (`{ limiter: false }`):
there it would be transparent, and the loudness solve limits afterwards.
Each offline stage pads its input by its latency and reads from that
offset, so the master lines up with the source sample for sample.

### Loudness

`src/audio/dsp/loudness.ts` implements ITU-R BS.1770-4: K-weighting
derived for any rate as libebur128 does (at 48 kHz it equals the
standard's coefficient table), 400 ms gating blocks at 75 % overlap,
absolute −70 gate and relative −10 LU gate for integrated loudness, EBU
R128 LRA as Tech 3342 defines it (short-term values gated at −70 LUFS
absolute and at 20 LU under the mean of what passed that gate, then
p95 − p10), and true peak. The live meter in the
worklet never allocates: the last 3 s of hops sit in a ring and the
integrated value gates a 0.1 LU histogram.

True peak (`src/audio/dsp/limiter.ts`) is found at 8× with 48-tap
Kaiser-windowed sinc phases, accurate enough that the limiter holds its
ceiling within about 0.01 dB on programme band-limited to 20 kHz (the
24-tap detector it replaced let bright material through 0.25 to 0.44 dB
over). A sliding-maximum bound skips the interpolation wherever the
samples around a point can't reach the ceiling, which is most of a
track. The
limiter holds the required gain over its lookahead (sliding minimum),
releases it exponentially, then averages it over the lookahead, so every
attack is a ramp that is fully down when the peak leaves the delay.
Offline passes share a `TruePeakEnvelope`, which computes the exact
interpolation only where a cheap bound says the ceiling is in reach.

The export renderer solves loudness exactly: run the chain core once, then
*gain → clip → limit → measure* with secant steps (the limiter makes a dB
of gain worth less than a LU once it works), up to 8 passes, exit within
0.05 LU, keeping the closest. When more gain stops buying loudness (the
limiter and ceiling have nothing left to give) the solve stops early and
reports `reached: false` with where it landed, instead of crushing the
track toward a number it can't have; the UI says so before and after an
export. A source too quiet or short to measure (−70 LUFS) renders at unity
gain. With something laid over the song it is the mix that is measured and
staged, not the file.

The same solve keeps the PREVIEW honest. Each time the console settles,
the engine renders the whole track in the batch worker (debounced, on a
copy of the source the worker keeps) and the live chain plays at the gain
that solve found: the export's own. Until it lands, a quick estimate from
the loudest excerpt carries. The solve's result is the `masterEstimate`
the UI shows (where an export would land, how hard the limiter works,
whether the target can be reached). The solved audio is also the orange
lane on the waveform. Songs over 20 minutes open with Show the master as
well off, and are solved only once it is switched on, or on export.

### Phase lessons (learned the measured way)

Two bugs during development are worth knowing about because they're classic:

1. **Don't split what you can shelve.** Extracting a band with a filter,
   scaling it and summing it back cancels near the crossover unless the
   split is phase-coherent, and even a subtractive split leaves the two
   halves' slopes fighting: the lane trims and Width each left a notch at
   their crossovers (Width's side channel was 5.9 dB down at 140 Hz when
   widening). Both are now minimum-phase shelves and one wide bell: a trim
   moves its band and never moves another band the other way.
2. **The limiter eats naive measurements.** Transient boosts vanish from
   crest-factor measurements at normal loudness targets because the limiter
   catches exactly those peaks. Verify dynamics processing with limiter
   headroom.
3. **A decision per block is a different decision per block size.** Smooth
   once chose its cut per processing block, and the clipper's first draft
   slept and woke per block: preview and export differed. Decide per sample, or
   on a grid counted from the stream start.
4. **An oversampler is a delay.** Its two branches must line up to the
   sample (one out of line rolled the top octave off), and a stage that
   switches it in and out must delay its dry path by the same amount, or
   switching it is a click and a comb.

## Codecs

- **FLAC** (`src/audio/flac.ts`): RFC 9639 from scratch. Per frame, four
  channel assignments (L/R, L/S, R/S, M/S) are fully planned and the
  cheapest wins by exact bit count. Subframes choose between fixed
  predictors and LPC (Hann-windowed autocorrelation → Levinson–Durbin,
  order ≤ 12, precision-15 quantization with error feedback). Residuals use
  partitioned Rice with per-partition parameters found via mergeable
  Σ(u≫k) tables. STREAMINFO carries the MD5 of the audio (`src/audio/md5.ts`),
  so `flac -t` and archive tools can verify the file. Decoded bit-exact by
  ffmpeg in the test suite and by Chromium in the app.
- **Ogg Opus** (`src/audio/ogg-opus.ts`): Chromium's native WebCodecs
  `AudioEncoder` produces the packets; the RFC 7845 container (OpusHead from
  the encoder's own `decoderConfig.description`, OpusTags with metadata,
  page lacing, Ogg CRC-32) is written by hand. Zero dependencies. Opus is
  always 48 kHz; packets that fall wholly after the track's end are
  dropped so the final granule position never runs backwards.
- **WAV** (`src/audio/wav.ts`): 16 or 24-bit PCM, or 32-bit IEEE float
  (for more work in a DAW, and for a steadied song that is saved, which is
  still a source and can peak past full scale). Tags go in RIFF LIST/INFO in
  Windows-1252 when the text fits (so Explorer shows them right) and always
  in a full `id3 ` chunk as well. WAV and FLAC share one quantization pass
  so both lossless outputs of a render are bit-identical.
- **Dither** (`quantizeStereo()` in `flac.ts`): 16-bit output is dithered
  with TPDF, or TPDF through a 5-tap Lipshitz error filter that moves the
  noise out of the ear's most sensitive band. The noise is seeded, so the
  same render gives the same bytes every time.
- **MP3:** lamejs (LGPL), with an in-house ID3v2.3 writer (`src/audio/id3.ts`).

Front-cover art is embedded natively per container: an ID3v2.3 APIC frame
for MP3 (and, wrapped in an `id3 ` RIFF chunk, for WAV), an RFC 9639
PICTURE metadata block for FLAC, and the same PICTURE payload base64-encoded
into an Opus METADATA_BLOCK_PICTURE comment. When the art pushes the
OpusTags packet past a single Ogg page (65,025 body bytes), the muxer
splits it across pages with continuation flags and granule −1, per the Ogg
framing spec.

## Videos

**Export, Video** draws a song as an MP4 (`src/state/video.ts` runs it,
`src/audio/video.ts` makes it). The sound is the master, rendered by the same
call as an export, as 32-bit float, and only then cut to the part that was
chosen: it is the exported master to the sample, with a 10 ms start and a one
second end where a part begins or stops inside the song. WebCodecs encodes the
pictures (H.264) and the sound (AAC); `src/lib/mp4.ts` writes the file.

- **What the preview shows is what is saved.** `src/lib/video-picture.ts` draws
  one moment on any canvas. The tab gives it the meters' spectrum of what
  plays, the video a spectrum of the master at that picture's time
  (`video-bars.ts`).
- **It is written as it is made,** a second at a time, so an hour needs no more
  memory than a minute. The index goes in front, where a browser looks for it:
  room for it is set aside first, from the length alone, and it is filled in at
  the end. The file carries its real name only once it is whole; called off or
  broken off, nothing is left (`tests/video.test.ts` reads such a file back
  sample by sample).
- **The colours are the cover's** (`video-colours.ts`): a dark ground in its
  tint, and its liveliest colour for what moves, brightened until it can be
  read. A cover without colour is drawn in white, no cover in the app's own.

## What a file says about itself

`src/audio/tags.ts` reads title, artist, album and cover from ID3 (2.2 to 2.4,
also inside WAV and AIFF), Vorbis comments, RIFF INFO and MP4 atoms, before the
decoder takes the bytes. It takes nothing else, and a damaged file gives what
could be read of it. `src/state/from-file.ts` keeps what a file said apart from
what was typed: the first goes when the song goes and is never kept in the
settings, the second stays for every song and always comes first. A picture
dropped along with a song, or with its stems, goes with that song as well; one
that is chosen by itself is for every song.

## Analysis

All in the render worker (`render-worker.ts`):

- **analyze:** LUFS/LRA/true-peak/sample-peak, the loudest 400 ms and 3 s,
  L/R balance offset, the multi-resolution waveform peak pyramid, the
  short-term loudness lane, and the diagnosis measurements (side-bass
  ratio, windowed correlation, HF share, a silent or inverted side).
- **source checks** (`src/audio/analysis/source-checks.ts`): what the file
  says about how it was made. Bandwidth (a cliff in the long-term spectrum:
  where a lossy codec or a generator stopped), silence before and after the
  music, a start or end cut mid-sound, and flat tops (runs of identical
  samples at the file's own peak, counted on the samples as decoded, before
  any rate conversion smooths them). `src/state/diagnosis.ts` turns the
  measurements into the rows of What was checked and the fixes Problems
  offers.
- **tempo** (`src/audio/analysis/tempo.ts`): spectral-flux onset envelope
  → mean-removed autocorrelation, scored with a comb at fractional lags
  (the period and its multiples, the kick band weighted up) so a dotted or
  triplet relative of the beat never outscores the beat itself; the two
  octaves of a tempo are settled explicitly (how much of the pulse the
  kick carries at each, then a prior centred on 130 BPM); the whole-track
  read is sought near the tempo that 20 s windows vote for (a drifting
  tempo smears the whole-track peak); beat phase from squared
  low-band onsets (kick/bass own the downbeat); section detection via
  checkerboard novelty on 8-band features, each change moved to the
  sharpest half-second turn near it (a riser draws the 2 s novelty early),
  snapped to bars; bar phase chosen so bars start on section boundaries.
  Everything is measured on the music alone: columns more than 60 dB below
  the loudest are silence, silence at the ends is cut away before the tempo
  work and becomes its own SILENCE section, and windows that touch silence
  don't set the novelty threshold. No periodicity at all means bpm 0 (the
  sections still stand).
- **tempo over time:** a tempo curve (12 s windows every second: beat lag
  first, then refined on the four-beat lag), beats tracked through it by
  dynamic programming (after Ellis 2007, stiff enough to hold the beat
  through drumless passages) on the same kick-led onsets, and the best fixed
  grid through those beats. A steady track adopts that grid (within ~11 ms
  of every true beat on the generated fixtures). A track is **drifting**
  when its curve moves at least 0.35% and either the beats slide an eighth
  of a beat (or 60 ms) off the best fixed grid or the curve moves 1% or
  more; drift regions are measured against the tempo the track sets out at.
  A drifting track's bar lines and click follow the tracked beats (the
  worklet takes them in a `beats` message).
- **repair** (`src/audio/analysis/repair.ts`): Steady the tempo, a time stretch
  onto one tempo with the pitch left alone (generated tracks drift
  in tempo only). The warp comes from the tempo curve, not the tracked
  beats, which jitter too much to steer a stretch: the curve is smoothed
  with a Gaussian-weighted local line (a plain average would bend a ramp at
  the ends of the song), integrated into a running beat count, and each
  output sample maps to the source sample whose count puts it on the target
  grid. A phase vocoder plays the source along that warp, both channels in
  one complex FFT. Phases come from phase gradient heap integration (Průša
  & Holighaus 2017): bins are visited loudest first across this frame and
  the last, a spectral peak carries on at its own frequency (measured from
  both channels' phase advance, so side-only content tracks as well as
  mid), and every other bin takes its rotation from a louder neighbour, so
  partials stay locked and a transient, loud only in the new frame, keeps
  its shape. One rotation per bin serves both channels, so the stereo image
  can't move. No single frame length suits a mix, so a linear-phase split
  at 700 Hz (8191-tap windowed sinc; the bands sum back exactly) is heard
  through 4096-point frames below (bass partials a few hertz apart stay
  apart) and 2048 above (drum attacks stay sharp), but the phases come from
  one field: a heap over the full signal's 4096-point bins below 700 Hz and
  its 2048-point bins above, analysed at the same frame centres every 512
  samples and joined at the split. Both bands synthesize with it, so a note
  on the split adds back in phase (with a field per band it came back at a
  random level, down to silence). At unity the output is the input
  (−145 dB) from the first sample. The limit is resolution: two partials
  closer than about 30 Hz (two low bass notes at once) share bins even at
  4096 points, and one of them can waver (24.5 cents and −1.4 dB on a
  55 + 82.5 Hz test). The stretch, and the analysis of its result, run in
  a worker of their own, terminated when it lands, is cancelled or a new
  track loads, so a load never queues behind it. Every take change (a
  load, a repair, a revert) happens in one synchronous step after its
  analysis, so nothing ever sees half of one take: the engine keeps the
  decoded file and its analysis for an instant Undo, and each repair's
  warp to map the playhead and loop onto the new take. Batch and album
  renders of the loaded track take the repair, and wait for one in flight.
  A project keeps cuts and rides where they are in the file, whatever plays
  (`track.repair.times`), and the repair that is run again when it opens
  moves them along. Before 3.4 they were saved as they lay in the repair:
  `momentsOf()` works that warp out once more to put them back first.
- **measures** (`src/audio/analysis/measures.ts`): how much bottom, middle,
  top end, harshness and width the song has, every half second. They are the
  grey lines Part by part draws. `ride-tips.ts` compares the song's own parts
  with them and offers a change for what it finds (Suggested for this song);
  the check called Loud parts is the same comparison. Parts are compared
  without their first and last 1.5 s: a crash on a downbeat says nothing about
  the part it opens, and it once made a healthy peak read as a dull one.
- **shimmer** (`src/audio/analysis/shimmer.ts`): what Remove shimmer takes,
  found once for the whole song, looking both ways in time. Between 4.3 and
  16.5 kHz each narrow tile's level is held against what its stripe usually
  does just before and after, less what the top end does as a whole; what is
  left is a stripe jumping by itself. Noise and beating partials do some of
  that too, so each stretch of song first says how much of its movement is
  natural, and only the rest counts. The result is a signal, laid under the
  song as a negative layer: the slider takes away as much of it as it says,
  and at 0 nothing has touched the song. It evens out jumps. By design it
  leaves steady patterns alone, so it doesn't disguise where a song came
  from.
- **profile:** 30-band average spectrum + side/mid ratio, used by Match a
  song, by Your own releases, and to pick a style that suits a song
  (`src/audio/analysis/suits.ts`, for Master it for me and for each song of a
  list). `src/lib/house-sound.ts` averages the profiles of up to 24 releases,
  each with its own level taken out first, and weights the correction down in
  every band by how far the releases differ there. A house of one release is
  exactly the fit to one song.
- **preview:** full-chain render reduced to overlay peaks + loudness lane.
  The source is primed into the batch worker on the first preview request
  (and released when a new track loads), so repeated previews send only
  parameters instead of a full-track copy per adjustment.
- **spectrogram:** STFT 2048/1024 mapped to 256 log-frequency bands.

The batch worker is a second instance of the same script with request-id
multiplexing, so long album renders never block preview calibration.

## Stems and recordings

**Laying stems over the song** (`src/audio/analysis/stem-fit.ts`). For a
fader to turn a part of the song down, the stem has to be the part that is in
the song: at the same moment and at the same level. Files don't always arrive
that way, so where they belong is measured. The set's lag comes from the
cross-correlation of all the stems together with the song, at the loudest
place in each sixth of it, read between the samples; the stems are then moved
by a windowed sinc. The levels come from least squares over the whole set at
once. A stem that isn't in the song just as it is (another render, another
mix) can't be turned down in it: a set like that plays in the song's place,
with The rest silent. A project keeps the lag and gain of each stem, so nothing
has to be found twice, and a mark of how every stem and take sounds (sixteen
levels along its length): one that was moved or renamed is known again when
it comes back, and a file that was written over is not taken for the one that
was there.

**Recording** (`src/audio/recorder.ts`). The audio thread records what comes
in at the microphone and writes down which moment of the song went out with
it: a pair of positions at the start and at every jump. `cutRecording()` turns
those into one take per lap of a loop. What was recorded is late by the way
out and back: the chain's latency, the output's, and the input's. Drivers
can be wrong about theirs (with a Bluetooth pair by a fifth of a second), so
Check the timing plays six clicks through the headphones, hears them at the
microphone, and finds the lag by correlation
(`src/audio/analysis/click-lag.ts`); the same lag has to show for most of
the clicks or it says they weren't heard. What the driver was off by is kept
per microphone. The microphone is opened without echo cancelling, noise
suppression or automatic gain, which are for calls and ruin a voice. There
is no input monitoring: the round trip through the chain would be heard as
an echo.

A take is written to disk as recorded, 32-bit float, before anything is done
to it, with its place in the song in the broadcast chunk (EBU Tech 3285).
What plays is worked from that: `src/audio/dsp/sit.ts` finds the recording's
lowest note and cuts the rumble under it, turns the hiss between phrases
down, evens out the phrases and then the words, sets the level about 5 dB
under the song where it is sung, and adds a small room. It works on the whole
take at once, so the gain is there before the word is. Leave it as it was
recorded skips all of it but the level.

A drift repair would move the song out from under its stems and takes, so
the two exclude each other.

## Versions and albums

**Compare versions** (`src/state/takes.ts`, `src/audio/takes-player.ts`) has a
store and a player of its own and never touches the console. Every version
plays all the time, all from one start on one clock, and only one is let
through: a switch is a 15 ms crossfade between two sounds already running, so
it lands on the same spot at once. All of them play at the loudness of the
quietest, never louder than they came. What it says of each comes from the
same checks as Problems (`src/lib/take-verdict.ts`): a version is only to be
made again for what there is no fix for, and the lines to paste into a
generator are written from that.

**An album** is a plan and its execution. `src/lib/album-join.ts` works out,
from numbers alone, where every song lands in level, what lies between two of
them, and where each track starts on the disc; the sheet draws that plan and
the assembler carries it out. Songs that cross over are rendered as 32-bit
float, laid over each other at equal power, and dithered once afterwards.
Their peaks can land on top of one another up to 3 dB past the ceiling; there
the overlap alone gives way, only as far as it must. A track starts halfway
through its crossfade, on a CD frame.

`src/lib/running-order.ts` puts an album in order: each order costs what its
joins cost (two songs of one pace or one colour side by side, a crawl into a
sprint, a whisper into full tilt) plus how far it strays from an arc of
energy that opens strong, peaks two thirds in and ends quietly. Up to 14
songs the cheapest order is found exactly, by dynamic programming over the
sets of songs already played; beyond that, songs are swapped and runs of
them moved until nothing gets cheaper. A tempo and its double count as one
pace where the analysis can't be sure which it heard.

## Interface

The song is always on top and never moves: `Waveform.tsx` with `SongBar.tsx`,
which hold play, before and after, looping, listening and the view. Under it
is one place at a time, `place` in the store. `src/lib/places.ts` is the map
of them: the overview, and four steps with their tabs, each with its name, a
line of help and a wish ("Make just the chorus louder"), which is how the
overview's cards and the search know it too. `Overview.tsx` draws the cards;
any other place is `StepBar.tsx` and `Stage.tsx`, which shows the tab
(`Problems`, `Edges`, `StyleTab`, `Parts`, `Equaliser`, `OverTime`,
`MatchTab`, `Loudness`, `ExportTab`, `VideoTab`). `MetersPanel.tsx` is a column beside all
of it when it is open. What isn't about the one song, or makes a new version
of all of it, is a window over the app (`Sheet.tsx`): versions, several songs,
an album, a steady tempo, the search, shortcuts, About.

What keeps it easy to use, and is worth keeping when you add to it:

- **One orange button on a screen,** and it is the way on. Everything else is
  a quiet button; `Stage.tsx` decides which one has the colour.
- **Words before figures.** Everything somebody reads is a sentence or a name
  in sentence case, nothing under 12 px, and figures come after the word for
  them. The words have a home each: `settings.ts` (what lies at both ends of a
  slider), `eq-words.ts` (Boomy, Thin, Muddy…), `level-text.ts` (Quiet to Very
  loud, and what a service would do), `sections.ts` (the parts of a song),
  `what-was-done.ts`, all in `src/lib/`. `tests/plain-words.test.ts` holds
  them to what they claim.
- **A name is written once,** in `places.ts` or the file above, and everything
  that mentions it reads it from there.
- **Everything is in the search,** under its name, under what somebody would
  call it who doesn't know the name, and under what it was called before
  (`commands.ts`, `tests/search.test.ts`).
- **A step fits a laptop's window,** without a scroll: the smallest are 1280 by
  672 (Full HD at 150%) and 1366 by 720, less the task bar. The rules that
  close the gaps up for them are at the end of `tabs.css`. Only a list that is
  as long as the song makes it, such as its problems, may run over.
- **What the app does by itself can be taken back by itself.** Whether a fix, a
  style or a loudness is in the master is read from the console as it stands
  (`src/state/changes.ts`), never from a list of what was pressed.

The styles are `src/styles/`: `theme.css` (colours, type, buttons),
`controls.css` (sliders, tabs, menus), `shell.css` (title bar, song, steps),
`tabs.css`, `sheets.css` and `meters.css`. Whatever is drawn along the song
keeps to its two columns, so one moment is at one x in all of it.

## State

`src/state/store.ts` (zustand + persist) owns the console, transport
mirror, places and sheets, batch queue, history and project I/O. Its pure
parts live beside it and have no store in them: `console.ts` (the console as
data, and the cleaners), `changes.ts` (what Master it for me put in),
`diagnosis.ts` (the rules behind Problems), `files.ts` (file names, CUE text,
error wording), `ride-pass.ts` (a ride being recorded), `storage.ts` (the
settings storage). `desk.ts` is the part of the store for the stems that were
read, the recordings and the microphone.
Anything read from disk (a project, the saved settings) passes through
`cleanConsole()` and friends first: every value typed, clamped and known.

- **Two layers.** The SOUND (macros, preset and its amount, target,
  ceiling, clip, equaliser, lane trims) is how you want masters to come
  out: it travels between tracks, into presets and A/B slots, and through
  restarts. The CORRECTIONS (balance, bass mono, channel repair, air
  restore, de-shimmer, match fit, trim, fades, the rides and the desk's
  faders) belong to one track: they reset when a track loads and never
  travel in a slot, a preset or the saved settings. A fix that moves one of
  the macros (Smooth for harsh highs, Width for a picture that jumps) is
  remembered beside them (`sliderFixes`): it stands in whichever style is
  picked and stays behind with its song. Batch tracks get the console's sound,
  or the style that suits each (`batchSuits`), and only the fixes their own
  scan found (`trackParams()`), plus their own fit to the house sound when
  that is on for every new song. The loaded track is one of them until
  somebody works on it (a curve that went onto it by itself is its own
  already, and stays). From then on it goes out as the console has it,
  rides, stems and takes included (`asItStands()`). `work` says what has been
  done: to the song itself, and to the sound in each of the A/B slots. Every
  step in the undo history carries it, and so does a project (`track.work`;
  a project from before 3.4 has none, and counts as worked on).
- **A run** takes the console once, when it starts, and each song's row as it
  is when its turn comes. No master starts while the loaded track is about to
  change (`heldBack()`), and nothing puts a curve on it by itself while it is
  going out (`goesOutAsItWas()`).
- **Undo/redo** snapshots the whole console (both layers), collapses a
  continuous gesture into one step, clears when a track loads, and tags
  each step with the A/B slot it was made in: undoing a step made in the
  other slot switches back there first. A step carries what Master it for me
  reported as well, so its list of changes goes and comes with the change.
- **Projects** (`.jmaster`, version 2; version 1 still opens) embed the
  console, both slots, metadata, cover art (base64), the export format,
  the batch queue, the album (barcode, levels, joins, and each song's trim
  and join), the user presets the session refers to, a drift repair to
  re-run, the tempo reading, and where the stems and takes lie (the files
  themselves stay where they are). A project opened without its audio
  keeps its corrections aside until that track (by name) is loaded. Nothing
  of a project is on the console before its track has been read: until then
  the one that is open stays as it is. Whatever is opened last wins, song or
  project (`loadToken`), and what it overtakes leaves nothing behind. A stem
  or take whose file is gone, or holds another sound by now, keeps its lane
  and its fader, and until it is back Export, the list, the album and the
  report say what the master goes out without. No master is made while stems
  are being read or a take is being worked over, and while a batch or an album
  runs nothing can change how a take sounds, not even an undo.
- **Preferences** persist via localStorage through `debouncedStorage()`:
  the store changes with every meter frame, so a hand-over whose persisted
  values are unchanged is dropped, and a real change is written once,
  400 ms later (and when the window closes).

## Electron shell

`electron/main.ts`: frameless window (its size and place remembered),
native dialogs, file association for `.jmaster`, and a single instance: a
project or an audio file given at launch (double-click, a drop on the
shortcut) waits in the main process until the window asks for it
(`takeOpenPath`), so none is lost to a window that wasn't listening yet.
CD images stream to disk (`writeFileNew` / `appendFile` / `patchFile`,
written as `.partial` and committed by rename; if the previous image is
open in another app, the new one takes a numbered name instead of being
thrown away). The renderer runs sandboxed with `contextIsolation`, no
`nodeIntegration` and no navigation; the preload exposes a narrow typed
bridge.

There is no application menu: on a frameless window it was invisible, but
its accelerators were live (Ctrl+W closed the app mid-render, Ctrl+R threw
the session away). The window tells the main process when it is rendering
(`setBusy`), and closing then asks first. The content security policy is
added at build time (`vite.config.ts`), because the dev server's React
refresh preamble is an inline script that policy refuses.

Every path the renderer hands over is checked. Local paths are fine;
network (UNC) and device paths only once the user chose them this session
(a dialog, a drop, the launch arguments), because Windows signs in to a
network path with the user's credentials and a shared project must not
trigger that. Saving into a folder never replaces an existing file: names
are numbered " (2)", " (3)"…

What is saved lands whole or not at all (`electron/write.ts`). A file that
replaces another is written beside it, brought to the disk itself, and only
then moved over it. Windows keeps what it was given in memory for some
seconds but notes a file's name and length at once, so without the step in
the middle a power cut could leave a blank file in place of both.

Dialogs open in the folder that was used last (`electron/folders.ts`). Whether
it is still there is asked on the side, and the answer waited for a second at
most: a network drive whose server is gone takes most of a minute to say so,
and while the main process stands still, so does the window.

`guardPermissions()` answers what the page may ask of the system: the
microphone, and putting text on the clipboard, for the app's own window.
Everything else is refused, the camera included. Recordings go to
`J-Master Takes` in the Music folder. `SharedArrayBuffer` is switched on by
name, because a page opened from a file is never cross-origin isolated.

## Verification

`npm test` bundles `tests/*.test.ts` with esbuild and runs them under
node's own test runner (no framework to install; `npm test -- limiter`
runs the suites whose file name contains "limiter"). The suites run the
real code, not copies of it:

- **DSP and render** (`dsp`, `stages`, `render`, `resample`): synthetic
  signals with known ground truth through the real chain and the real
  export path. Preview blocks against export blocks, every stage's
  frequency response and latency, the loudness solve on every target, the
  ceiling under drive.
- **Worklet** (`worklet`): the real `AudioWorkletProcessor` class driven
  block by block: seeks, loops, the click, trim playback, the end of the
  track.
- **Codecs** (`codecs`): every writer read back by an independent decoder
  (ffmpeg, when it is installed; those cases are skipped without it), MD5
  reference vectors, dither statistics.
- **Analysis** (`analysis`, `checks`): tempo, drift, sections and the
  source checks on generated songs with exact answers.
- **Rides** (`ride`, `ride-strip`, `ride-tips`, `ride-store`): the same
  master from 128, 77 and 4096-sample blocks, a pass written and played
  back, what the strip draws, and what is and isn't suggested.
- **Stems and recordings** (`layers`, `desk`, `sit`, `desk-store`,
  `desk-worker`): stems laid over songs with a known lag and level, a singer
  turned out down to the band alone, laps cut into takes, clicks heard back
  late by a known number of samples, the preview's mix against the export's.
- **Remove shimmer** (`shimmer`, `shimmer-store`): flicker added to clean
  sound and taken out again, and clean sound left as it was.
- **Versions, releases and albums** (`takes`, `takes-store`, `house-sound`,
  `album`, `running-order`): the clock every version shares, what is said of
  each and the lines for the generator, fits to one release and to many,
  crossfades and their ceiling, and the order search against every order
  there is.
- **State** (`store`, `settings`, `changes`, `suits`, `list-fixes`,
  `steadied`): the real store under node with browser globals stubbed and the
  engine's audio replaced by stand-ins (`tests/lib/store-harness.ts`): undo,
  A/B, projects, batch, saved settings from older versions, each change of
  Master it for me out and back in, the style and the fixes each song of a
  list gets, and projects of a steadied song, old ones included.
- **Words** (`plain-words`, `search`): that what the app says of a loudness,
  a problem or a part is so, and that the search finds everything by its
  name, by everyday words and by its old name.
- **UI maths** (`meters`, `wave-math`, `curve`): the pure helpers behind the
  meters, the waveform and the equaliser's curve.
- **What is typed and what is saved** (`entry`): numbers, times and
  frequencies however they are written, and files that replace each other
  whole, also on a drive that fills up or fails.

`window.__jmaster` exposes `{ store, engine, chainParams, flac }` for the
other half: driving the real app, loading synthetic tracks with known
ground truth (exact BPM, known spectral content, deliberately broken
stereo) and measuring rendered output. Automated runs never press a save
or render button (they open a native dialog on whoever's screen it is).

The recorder is driven the same way, with a microphone Chromium makes up:
pass `launchApp()` the arguments `--use-fake-device-for-media-stream` and
`--use-file-for-fake-audio-capture=<wav>`, and set `JMASTER_MUSIC` to a
scratch folder so its takes don't land in anybody's Music folder (a packaged
app ignores the variable, so don't record in one). Leave out
`--use-fake-ui-for-media-stream`, which is often passed along with them: it
grants every request itself, and `guardPermissions()` is never asked.

The README media come from the same hook. `scripts/lib/drive-app.mjs`
launches the production build over CDP on a throwaway profile with audio
muted and operates it with real input (OS-style file drops, mouse moves,
clicks, drags, keys); `scripts/capture-screens.mjs` and
`scripts/capture-media.mjs` use it to shoot the screenshots and record the
GIFs while playing the demo song from `scripts/make-demo-song.mjs`, which
also makes its stems, its faulty versions and the rest of its album.
