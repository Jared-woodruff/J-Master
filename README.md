<p align="center">
  <img src="docs/assets/banner-hero.svg" alt="J-Master: mastering console for the AI music era" width="880"/>
</p>

<p align="center">
  <b>Turn a raw AI-generated track, or any mix, into a release-ready master.</b><br/>
  Every decision shown. Loudness solved exactly. Nothing leaves your machine.
</p>

<p align="center">
  <a href="https://github.com/Jared-woodruff/J-Master/releases/latest"><img alt="Download J-Master for Windows (x64 and ARM64)" src="https://img.shields.io/badge/Download_for_Windows-x64_%C2%B7_ARM64-FF4D00?style=for-the-badge&labelColor=0D0E10"/></a>
</p>

<p align="center">
  <a href="https://github.com/Jared-woodruff/J-Master/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Jared-woodruff/J-Master?style=flat-square&label=release&labelColor=0D0E10&color=FBFAF7"/></a>
  <img alt="License: GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-FF4D00?style=flat-square&labelColor=0D0E10"/>
  <img alt="Loudness: BS.1770-4" src="https://img.shields.io/badge/loudness-BS.1770--4-FBFAF7?style=flat-square&labelColor=0D0E10"/>
  <img alt="FLAC encoder and Ogg Opus muxer written in-house" src="https://img.shields.io/badge/FLAC%20%2B%20Opus%20muxer-in--house-FF4D00?style=flat-square&labelColor=0D0E10"/>
</p>

<p align="center">
  <img src="docs/media/drop.gif" alt="A track is dropped onto J-Master, analysed in about a second, and plays with live meters" width="880"/>
  <br/><sub>Drop a track in. It's decoded, measured, and split into sections in about a second.</sub>
</p>

**J-Master** is a desktop mastering console for Windows. It was built for the
output of AI music generators (SUNO, Udio, Riffusion, or local models like
MusicGen and Stable Audio), and it masters any track from any source, DAW
bounces included. Compare the takes you made blind and keep the best one.
Load it and the console reads its tempo and its sections, and checks it for
the problems generated music tends to have: a metallic flicker, a top end
that stops short, bass smeared into the sides, dead air, a tempo that
drifts. Shape it with eight macro processors, or press one button and let
the analysis do it, with every decision shown. Then make it yours: ride the
knobs while it plays, put its stems on faders, sing over the top. The whole
master is solved in the background as you work, so you hear the export's own
level and see where it will land before you render. Export for any streaming
platform, tagged and with cover art, in several formats at once, with a
spec-sheet report, or assemble a whole album, crossfades and all, into a
replication-ready CD image.

Built by **[JMW Software](https://www.jmwsoftware.com.au)** for
**[Jamware Records](https://www.jamwarerecords.com)**. *Music, manufactured.*

<table>
  <tr>
    <td width="33%" valign="top"><b>Exact loudness</b><br/><sub>Measure, gain, true-peak limit, verify. Every export lands on its target with the ceiling held, and the console says where before you render.</sub></td>
    <td width="33%" valign="top"><b>Every decision shown</b><br/><sub>AUTO masters in one click and prints its reasoning. One more click undoes all of it.</sub></td>
    <td width="33%" valign="top"><b>Honest monitoring</b><br/><sub>Playback at the export's own gain. Source and master on one timeline, a loudness-matched switch between them, loops over any stretch, mono and side checks, platform playback levels, a full meter rack.</sub></td>
  </tr>
  <tr>
    <td valign="top"><b>Your hands on it</b><br/><sub>Press REC and move the knobs while the song plays: the master plays your moves back. Or take the moves the song itself suggests.</sub></td>
    <td valign="top"><b>Your voice on it</b><br/><sub>The song's stems become faders. Take the singer out, get counted in, and record over the top, on the grid.</sub></td>
    <td valign="top"><b>Your sound on it</b><br/><sub>Show it your best releases once, and every new song is matched to what they have in common.</sub></td>
  </tr>
  <tr>
    <td valign="top"><b>One render, every format</b><br/><sub>WAV, FLAC, MP3 and Ogg Opus at 44.1 or 48 kHz, with release tags, cover art and a spec-sheet report, several from a single pass.</sub></td>
    <td valign="top"><b>Whole albums</b><br/><sub>Drop a stack of tracks into BATCH, or assemble a CD image: levels, crossfades and a running order that make a record of it, with a CUE sheet, ISRCs and CD-TEXT.</sub></td>
    <td valign="top"><b>Local and open</b><br/><sub>No account, no upload, no cloud. GPL-3.0, with the DSP, sample-rate converter, FLAC encoder and Opus muxer written in this repo, and 505 tests on the real code.</sub></td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/01-console.png" alt="The console in the PLATE theme, playing, with the source above the master"/></td>
    <td width="50%"><img src="docs/screenshots/05-paper.png" alt="The console in the PAPER theme"/></td>
  </tr>
  <tr>
    <td align="center"><sub><b>PLATE</b> · the mastering floor at night</sub></td>
    <td align="center"><sub><b>PAPER</b> · the spec sheet</sub></td>
  </tr>
</table>

<p align="center">
  <a href="#drop">Drop it in</a> ·
  <a href="#shape">Shape it</a> ·
  <a href="#yours">Make it yours</a> ·
  <a href="#listen">Hear it</a> ·
  <a href="#analysis">Let it listen</a> ·
  <a href="#ship">Ship it</a> ·
  <a href="#engine">Under the hood</a> ·
  <a href="#proof">Proof</a> ·
  <a href="#get">Get it</a> ·
  <a href="#license">License</a>
</p>

<a id="drop"></a>
<img src="docs/assets/banner-drop.svg" alt="01 Drop it in: any WAV, FLAC or MP3, dropped anywhere; takes compared blind" width="880"/>

Drop a track anywhere on the window. Before you let go, a veil says exactly
what the drop will do:

- **One track** loads into the console, and your console settings carry over
  to it.
- **Several tracks** queue in BATCH, mastered with the console as it stands.
  If the console is empty, the first one opens there too.
- **The song's own stems**, loose or in the ZIP they came in, get a fader
  each in [SIT IN](#yours).
- **On TAKES**, tracks are versions to compare. **On MATCH**, one track is the
  reference and several are your house sound. **On EXPORT or BATCH**, an
  image becomes the cover art.

Loading shows the file name and each analysis phase as it runs, and a file
that can't be decoded leaves the current track untouched. WAV, AIFF, FLAC,
MP3, Ogg (Vorbis and Opus) and M4A all load, at any sample rate: a file is
decoded at its own rate and brought to the engine's 48 kHz by the app's own
converter, not the browser's. The last six tracks reopen with one click from
the start screen, a `.jmaster` project restores a whole session, and a track
dropped on the app's shortcut opens in it.

<p align="center">
  <img src="docs/screenshots/06-drop.png" alt="Four tracks dragged over the console: the veil says they will queue in BATCH" width="880"/>
</p>

**Six versions of the same song, and one to keep?** **TAKES** (<kbd>T</kbd>)
plays up to six of them blind: letters instead of names, all brought to the
same loudness, all at the same spot, so the louder file or the one you made
last has no head start.

- Switch with a key while they play, at the **SAME TIME** of the song, round
  and round each one's **HOOK**, or over its **ENDING**.
- Each take is checked as it lands and stamped. **MASTER IT**: nothing in
  the way. **FIX IT**: J-Master can repair what's wrong, and says with what.
  **SEND IT BACK**: it can't, because the song is cut off in full flow,
  clipped all the way through, or drifts too far to straighten.
- What goes back goes with a **NOTE TO THE BAND**: directions in brackets,
  ready to copy into the generator for the next try.
- Keep or kill each with a key, reveal the names when you're done, then
  master the best one, or queue every take you kept in BATCH.

<p align="center">
  <img src="docs/screenshots/11-takes.png" alt="TAKES: six versions of one song under letters, each stamped MASTER IT, FIX IT, SEND IT BACK or KILLED, with a note to the band for the one that stops dead" width="880"/>
</p>

<a id="shape"></a>
<img src="docs/assets/banner-console.svg" alt="02 Shape it: eight macros, your presets, 6-band EQ, de-shimmer, A/B, undo" width="880"/>

<p align="center">
  <img src="docs/media/presets.gif" alt="Picking a preset, dragging a knob, reverting, and saving your own preset" width="880"/>
  <br/><sub>Pick a genre, tweak it (the rack marks it MODIFIED and offers REVERT), then keep it as your own.</sub>
</p>

Eight macro processors, in the order the sound meets them, tuned so that
every knob does something musical and none of them can ruin your track:

| Macro | What it does |
|---|---|
| **TONE** | Warm to bright spectral tilt, ±4.5 dB around 700 Hz |
| **SHAPE** | Scooped to forward mid contour (presence against wall-of-sound) |
| **AIR** | 13 kHz shelf, up to +6 dB of sheen |
| **SMOOTH** | *Dynamic* high-band tamer that cuts harsh AI-generation zing only when it appears; transparent otherwise |
| **CHARACTER** | 4× oversampled tanh saturation with even-harmonic bias for tape and tube colour at unity small-signal gain |
| **DENSITY** | Slow glue compression with auto-makeup: thickness, not pumping |
| **IMPACT** | Transient contour from soften to punch, ±6 dB on attacks |
| **WIDTH** | Stem-aware tilted M/S: bass anchored below 140 Hz, mids widened gently, highs opened most |

Thirty genre presets start you off. **AMOUNT** dials a preset in from none
of it to 150%, **+ SAVE** keeps the console (macros, target, ceiling, genre)
as a preset of your own, selectable per track in BATCH, and a pin keeps the
ones you use at the top of the rack. The lamp over each dial switches that
module out and back in, so you can hear what it alone is doing. Around the
macros:

- **CURVE:** what TONE, SHAPE, AIR, a MATCH and the EQ add up to, always on
  show under the dials and worked out by the same filters the chain runs.
- **LANE TRIMS:** bass, drums, vocal and air trims of ±3 dB, built from
  shelves so a trim moves its band and never notches its neighbours.
- **DE-SHIMMER:** the metallic flicker that generators leave on voices and
  cymbals is narrow stripes of the top end jumping up and down by
  themselves. This finds those stripes and evens them out, and leaves sound
  that moves the way sound does alone, where SMOOTH turns the whole harsh
  band down. Strong flicker comes down to about half, and **HEAR IT** plays
  just what is being taken away.
- **AIR RESTORE:** most generators, and every MP3, stop short of 20 kHz. The
  check sheet finds where a source stops, and RESTORE grows a new top octave
  from the band below it, starting at the cut.
- **Advanced EQ:** six bands, each a shelf, a bell, a high-pass or a
  low-pass, acting on both channels, the MID only or the SIDE only. Click
  the curve to open it, drag the handles over the live spectrum, or type
  frequency, gain and Q in the band's inspector.
- **CLIP:** an optional soft or hard peak clipper ahead of the limiter, 4×
  oversampled. It takes the tallest peaks so the limiter doesn't pump for
  them.
- **A/B console slots** and full **undo and redo** (a step is undone in the
  slot it was made in).

One strip holds the fixes that belong to this track alone: top and tail
**TRIM**, the fades and **BALANCE**. They never carry over to the next track
and no preset holds them. Click any knob's readout to type an exact value,
hover one to learn what it does, or press <kbd>Ctrl</kbd>+<kbd>K</kbd> and
type what you want.

<p align="center">
  <img src="docs/screenshots/03-adv-eq.png" alt="The advanced EQ drawer: a high-pass, a cut in the SIDE only and a bell, with MID and SIDE curves drawn apart over the live spectrum" width="880"/>
</p>

<p align="center">
  <img src="docs/media/palette.gif" alt="The command palette: Ctrl+K, a few letters, Enter" width="880"/>
  <br/><sub><kbd>Ctrl</kbd>+<kbd>K</kbd> lists every action by name, with the key that does the same thing.</sub>
</p>

<a id="yours"></a>
<img src="docs/assets/banner-yours.svg" alt="03 Make it yours: ride the knobs, stems on faders, record over the top" width="880"/>

A generated song is finished before you've touched it. This is where you do.

<p align="center">
  <img src="docs/media/ride.gif" alt="RIDE: REC is on and the LEVEL fader is pulled down into the break and pushed up at the drop; played back, the fader moves by itself, and a click lays the AIR ride the song suggests" width="880"/>
  <br/><sub>REC, then a hand on the fader: down before the drop, up when it lands. Played back, it moves by itself. The last click lays a move the song asked for.</sub>
</p>

**RIDE** (<kbd>W</kbd>) turns a knob into a performance. Press **REC**, play
the song and move the knobs: every move is written into the song, and the
master plays it back, in the preview and the export alike.

- **LEVEL and all eight macros ride.** A ride is an offset on its knob, so
  turn the knob later and the ride comes along.
- **You see what you're riding.** The strip draws the song's own line in
  grey (loudness for LEVEL, top end for AIR, harshness for SMOOTH) and where
  the ride takes it in orange. Drag a part of the song up or down, drag a
  point, or double-click for a new one.
- **SUGGESTED** compares the parts of the song with each other and offers a
  move for what it finds: a peak that lost its top end or turned harsh, a
  last peak quieter than an earlier one, quiet parts nearly as loud as the
  peaks, peaks no wider than the rest. Each comes with its measured number,
  and a click lays it or takes it off. Nothing is ridden until you say so.
- LEVEL works ahead of the limiter, so at a loud target the limiter evens
  part of a LEVEL ride out again.

<p align="center">
  <img src="docs/media/sit-in.gif" alt="SIT IN: four stems dropped on the song become faders, INSTRUMENTAL mutes the vocals, a bar is counted in, and a voice is recorded over the song and played back in it" width="880"/>
  <br/><sub>The song's stems land on faders, INSTRUMENTAL takes the singer out, and after a bar of counting in, someone else sings it.</sub>
</p>

**SIT IN** (<kbd>S</kbd>) puts the song's stems on faders, and you on top of
them. Drop in the stems your generator gives you, as files or as its ZIP.

- **With every fader at 0 you hear the file itself**, not a rebuild of it.
  Each stem is found in the song to a fraction of a sample, at the level it
  has there, and **REST** is whatever the stems leave out. Stems from another
  render don't line up with the file, so they play in its place instead.
- **FULL, INSTRUMENTAL, ACAPELLA** are a click each, and the master is named
  after the one you're on. Solo is for listening and never ends up in a
  master.
- **REC** counts you in on the bar and records your voice, guitar or
  anything else you can plug in. Loop a part and every lap is a take of its
  own. Each is saved the moment you stop, as a 32-bit WAV in
  `Music\J-Master Takes`.
- **A take is worked in for you:** rumble cut, the hiss between phrases
  turned down, loud and soft words evened out, set a little under the song
  with some **ROOM** around it. **RAW** leaves the recording as it is and
  only sets its level.
- **It lands where you sang it.** **TIMING** plays six clicks and measures
  your microphone's delay, once per microphone; **NUDGE** moves a take by
  hand.

Wear headphones, or the microphone hears the song too. J-Master doesn't play
your own microphone back while you record, so use your interface's direct
monitoring to hear yourself.

<a id="listen"></a>
<img src="docs/assets/banner-listen.svg" alt="04 Hear it honestly: split compare, loop, reference, monitor matrix, platform levels, vectorscope" width="880"/>

<p align="center">
  <img src="docs/media/split-loop.gif" alt="SPLIT slides the source and the master apart; LOOP cycles the section under the playhead" width="880"/>
  <br/><sub>Grey is your source, orange is the master. SPLIT slides them apart; LOOP cycles the section you're working on.</sub>
</p>

<table>
  <tr>
    <td width="300" valign="top"><img src="docs/media/monitor.gif" alt="The meters rack: vectorscope, mono fold-down, and Spotify playback level" width="300"/></td>
    <td valign="top">

**Listen the way your audience will.**

- **What you hear is the export's level.** Each time the console settles,
  the whole track is solved in the background and playback takes that gain.
  The line over EXPORT shows where the master will land, and says so when a
  target can't be reached under the ceiling.
- **Grey is the source, orange is the master**, everywhere. The waveform
  shows both, one above the other, and redraws the master as you adjust.
  **OUT** hides the master and **SPLIT** lays one over the other.
- **LOOP** (<kbd>L</kbd>, or double-click the waveform) cycles the detected
  section under the playhead, sample-seamless. Click a section's tab to go
  to its start. <kbd>Shift</kbd>+drag loops
  any stretch.
- **SOURCE / MASTER** switches what you hear between the two at matched
  loudness: click a side or tap <kbd>R</kbd>, or hold <kbd>R</kbd> for a
  momentary compare.
- **LIM Δ**, by the gain reduction meters, plays only what the limiter
  removes.
- **MON** folds to mono, solos the side, or plays one channel, and the
  meters read exactly what you hear.
- **NORM** turns playback down as Spotify, Apple Music or YouTube would at
  your target, so a louder master and a more dynamic one can be judged at
  the level listeners get. Playback only; exports are untouched.
- **METERS** read momentary, short-term and integrated loudness with PSR,
  PLR and live LRA; true peak per channel with a latched maximum and an
  over-ceiling counter; gain reduction for every stage; and correlation for
  the whole band and for the bass alone, where a mono fold-down loses its
  low end.
- **SPECTRUM** is a real analyser (dB scale, peak hold, the source behind
  the master, a hover readout with note names), **SCOPE** plots the stereo
  image, and **LOUDNESS** draws the loudness history against the track with
  the target and where the export will land.

</td>
  </tr>
</table>

The waveform is a workspace too: wheel-zoom to transient level, drag the
**trim brackets** to cut dead air from either end (or press <kbd>[</kbd> and
<kbd>]</kbd> at the playhead), drag the fade handles (four curve shapes,
running from the trim points), overlay the bar and beat **GRID** with a
**CLICK** metronome (both follow the beats when a track drifts, until you
repair it), and flip to a log-frequency **spectrogram** that shares the same
zoom, grid, playhead and loudness lane. **FOLLOW** keeps the playhead in
view and steps aside while you look around.

<p align="center">
  <img src="docs/media/trim-loop.gif" alt="Trim brackets dragged in from both ends, then Shift+drag loops a stretch of the track" width="880"/>
  <br/><sub>Top and tail with the brackets; <kbd>Shift</kbd>+drag loops any stretch.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/02-spectrogram.png" alt="The spectrogram view, zoomed in on the first drop" width="880"/>
</p>

<a id="analysis"></a>
<img src="docs/assets/banner-intelligence.svg" alt="05 Let it listen: tempo, sections, diagnosis, auto-master, house sound" width="880"/>

<p align="center">
  <img src="docs/media/auto.gif" alt="AUTO masters the track in one click and shows its reasoning" width="600"/>
  <br/><sub>One click on AUTO: a preset chosen from the analysis, a target set, and every reason on the card.</sub>
</p>

Every load runs a full analysis pass:

- **Tempo detection:** spectral-flux onsets and autocorrelation, phase-locked
  to kick and bass, then beats tracked through the whole song. It drives the
  bar and beat **GRID** and the **CLICK** metronome (mixed in after metering
  and never exported). If the reading is an octave from how you feel the
  song, **÷2** and **×2** re-read it.
- **Tempo drift:** generated tracks often speed up or slow down as they
  play, so the tempo is measured through the song, not once. A drifting
  track is flagged with where the drift starts, how far it goes and how far
  a fixed grid slides off the beat; a **BPM** lane on the waveform shades
  exactly the stretch that drifts, and the GRID and CLICK follow the real
  beats instead of a grid that would slide off them.
- **Drift repair:** **REPAIR DRIFT** stretches the whole track onto one
  steady tempo (where the song sets out, its average, or any tempo you
  type), with pitch and stereo image unchanged, ready for DJ sets, video
  sync and tempo-synced effects. The dialog shows the new length and how far
  any part will stretch before anything runs. The repair then plays, masters
  and exports in place of the file, **REVERT** brings the file back, **SAVE
  WAV** writes the repair as a 32-bit float WAV, and a project re-runs it
  when it opens. The file on disk is never touched.
- **Section detection:** checkerboard novelty over band energies finds the
  boundaries, snaps them to bars (which also anchors bar 1 to the music), and
  labels each section by energy: INTRO, LOW, MID, PEAK, OUTRO.
- **Track diagnosis:** a twelve-row check sheet tuned to what generated
  music gets wrong: a silent or out-of-phase side, bass smeared into the
  sides, phasey width, image lean, harsh highs, metallic shimmer, a top end
  that stops short, dead air before or after, a start or end cut mid-sound,
  clipping baked in before the file got here, tempo drift, and a peak that
  came out duller, harsher or quieter than the others. Each issue opens with
  its measured value and a one-click fix. Fixes that change the music itself
  (a fade-out) arrive unticked, and nothing is applied silently unless you
  arm **AUTO-FIX ON LOAD**.
- **Dynamics report:** PLR, EBU R128 loudness range, and a delivery table
  showing what Spotify, Apple Music, YouTube and Tidal normalization will do
  at your target.
- **AUTO →:** the one-button master. It picks a genre preset from tempo and
  spectral signature, dials it back on a source that arrives already dense,
  applies the diagnosed fixes, sets a target, and shows its complete
  reasoning, with one button to undo the lot.
- **MATCH:** load a reference track you trust; its tonal balance, loudness
  and width are measured against your source and a capped ±6 dB correction
  curve is applied in one click.
- **HOUSE SOUND:** the other side of MATCH. Show it up to 24 of your best
  releases, and every new song is matched to what they have in common: fully
  where they agree, less where they differ. With **EVERY NEW TRACK** on, each
  song you load gets its own curve by itself, and so does every song in
  BATCH and ALBUM. A release is measured once; only its numbers and its name
  are kept, on your machine.

<p align="center">
  <img src="docs/screenshots/12-house-sound.png" alt="HOUSE SOUND: the average balance of six releases, the loaded song against it, and the curve that brings it there" width="560"/>
  <br/><sub>HOUSE SOUND: six releases, what they have in common, and what this song needs to sit beside them.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/04-diagnosis.png" alt="The track diagnosis sheet flagging tempo drift on an extended take, with its drift chart and the repair" width="880"/>
  <br/><sub>An extended take that runs away: steady at 110.0 BPM, then drifting from 0:17, flagged, charted and one click from a repair.</sub>
</p>

<p align="center">
  <img src="docs/media/repair.gif" alt="REPAIR DRIFT stretches the drifting take onto a steady 110 BPM; the grid is fixed again" width="880"/>
  <br/><sub>REPAIR DRIFT: the same take, stretched onto a steady 110 BPM in a few seconds. One fixed grid again, and the file on disk untouched.</sub>
</p>

<a id="ship"></a>
<img src="docs/assets/banner-formats.svg" alt="06 Ship it: WAV, FLAC, MP3, Opus, cover art, crossfades, CD image" width="880"/>

<table>
  <tr>
    <td width="440" valign="top"><img src="docs/media/export.gif" alt="EXPORT: two extra formats ticked and a cover image dropped on the cover tile" width="440"/></td>
    <td valign="top">

**One render, everything you deliver.**

The export pipeline solves loudness *exactly*: measure, gain, true-peak
limit, verify, iterating until the master lands on its target with the
ceiling held in dBTP. When a target can't be had under the ceiling, it stops
where more gain stops buying loudness and tells you, instead of crushing the
track toward a number.

- **ALSO SAVE** encodes extra formats from the same render and saves them
  beside the master: a WAV for distribution plus an MP3 for sharing is one
  loudness solve, one pass.
- **Cover art:** click or drop an image (scaled to a 1000 px JPEG) and it's
  embedded natively in every format.
- **Release tags:** title, artist, album, year, genre and catalog number,
  written in each container's own tag format.
- **Codec audition:** loop the loudest section and A/B the encoded result
  against the lossless master before you commit.
- **Lossy files are checked after encoding:** an MP3 or Opus file is decoded
  again and its true peak measured, because codecs overshoot. The export
  says when the file peaks over your ceiling.
- **REPORT:** a one-page spec sheet saved beside the master: what was
  measured, what the console did, how each platform will play it, and the
  waveform and loudness of the file.

</td>
  </tr>
</table>

| Format | Engine | Notes |
|---|---|---|
| **WAV** | in-house | 44.1 or 48 kHz; 16-bit (TPDF or noise-shaped dither), 24-bit or 32-bit float; RIFF INFO and ID3 tags |
| **FLAC** | **in-house (RFC 9639)** | 44.1 or 48 kHz, 16 or 24-bit; per-frame stereo decorrelation, LPC to order 12, partitioned Rice; MD5-signed, verified bit-exact lossless |
| **MP3** | lamejs (LGPL) | 320, 256 or 192 kbps CBR, ID3v2.3 tags, an Info frame for gapless, exact-length playback |
| **Ogg Opus** | **WebCodecs + in-house RFC 7845 muxer** | 256, 192 or 128 kbps, OpusTags metadata, zero dependencies |

A 44.1 kHz master is converted before the loudness solve, so the target and
the ceiling are solved on the very samples that ship.

<p align="center">
  <img src="docs/screenshots/10-report.png" alt="The master report: measured loudness and peaks, checks, the waveform and loudness of the file, source against master, the console, and what each platform will do" width="640"/>
  <br/><sub>REPORT: one self-contained page per master. No scripts, nothing loaded from anywhere.</sub>
</p>

- **Cover art everywhere:** an ID3v2.3 APIC frame, a FLAC PICTURE block, Ogg
  Opus METADATA_BLOCK_PICTURE (the muxer spans pages when the art demands
  it), and a WAV `id3 ` chunk. Covers travel with projects and batch exports.
- **Batch albums:** queue tracks, reorder them, override presets per track,
  and number the tags automatically. Every track gets the console's sound
  and only the fixes its own scan found.
- **Projects:** save the whole session, rides, stems and takes included, as
  a `.jmaster` file (the audio stays where it is on your disk) and
  double-click it to pick up exactly where you left off.

**ALBUM** turns the queue into a record:

- **Levels:** each song to the target, or **KEEP THE RECORD'S LEVELS**: the
  loudest song lands on the target and the others stay as far under it as
  they are now, up to 6 dB, so the ballad stays quieter than the single.
  A trim per song has the last word.
- **Joins:** a gap of up to five seconds, or a crossfade of up to twelve,
  the same for the whole record or set join by join. Two songs cross at an
  even level and stay under the ceiling where they meet.
- **SUGGEST AN ORDER** goes by each song's pace, level, tone, and how it
  opens and closes: a strong opener that isn't the peak, a breath about a
  third of the way in, the peak at two thirds, a quiet end. Every song says
  why it's there, and nothing moves until you apply it.
- **ASSEMBLE** writes a replication-ready 44.1 kHz/16-bit image WAV (each
  track mastered straight to that rate and depth, frame-aligned, streamed to
  disk) with a CUE sheet carrying CD-TEXT, per-track ISRCs and the album
  UPC, plus a manifest.

<p align="center">
  <img src="docs/screenshots/13-album.png" alt="ALBUM: eight songs drawn to scale with crossfades between them, and a suggested running order with a reason for every song" width="720"/>
</p>

<a id="engine"></a>
<img src="docs/assets/banner-architecture.svg" alt="07 Under the hood: one DSP core, preview equals export, BS.1770-4 metering" width="880"/>

The core guarantee is **WYSIWYG audio**: the real-time preview worklet and
the offline export renderer run the *same* TypeScript DSP code, bit for bit
at any block size, and the preview plays at the gain the export's own
loudness solve finds, so what you hear is what renders.

```mermaid
flowchart LR
    subgraph UI["React UI · zustand"]
        C[Console] --> S[Store]
    end
    subgraph RT["AudioWorklet (real-time)"]
        W["Mix of song, stems, takes\n+ MasterChain with rides\n+ BS.1770 meters"]
    end
    subgraph OFF["Workers (offline)"]
        R["The same mix\n+ the same MasterChain\n+ loudness solve\n+ encoders"]
        A["Analysis:\ntempo · sections\ndiagnosis · profile"]
    end
    S -->|params| W
    S -->|params| R
    A -->|"BPM · fixes · LUFS"| S
    M[Microphone] -->|takes| S
    W -->|meters| S
    R -->|"WAV / FLAC / MP3 / Opus"| D[(Disk)]
```

`src/audio/dsp/` is the shared engine: RBJ biquads, a 4× oversampler flat
to 20 kHz, saturator, harmonic air restore, glue compressor, transient
shaper, lanes, tilted M/S width, dynamic de-harsh, peak clipper, lookahead
true-peak limiter, the rides that move the macros, the clean-up a recorded
take goes through, a polyphase sample-rate converter, and a full BS.1770-4
implementation (K-weighting, gated integration, LRA, true peak). The FLAC
encoder, the Ogg Opus muxer and the AIFF reader are written from scratch in
this repo: no WASM blobs, no native modules. Deeper details live in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

<a id="proof"></a>
<img src="docs/assets/banner-verification.svg" alt="08 Measured, not claimed: every number below came from the running app" width="880"/>

Every claim here is measured, most of them on every commit: `npm test`
runs 505 tests on the real DSP, export path, worklet, codecs, analysis,
state and update check, and the rest come from a scriptable hook
(`window.__jmaster`) that drives the real app.

| Claim | Measured |
|---|---|
| Export hits its loudness target | −11.49 LUFS on a −11.5 target; ffmpeg's EBU R128 meter reads −11.5, and −14.0, −16.0 and −9.0 on those targets, at 48 and 44.1 kHz |
| True-peak ceiling held | ffmpeg reads −1.0 dBFS true peak on a −1.0 ceiling at both rates; −0.99 at 16× oversampling with the limiter 20 dB into reduction |
| You are told when a target is out of reach | the demo track asked for −6.4 LUFS under a −1.0 dBTP ceiling: the solve stops at −8.0 LUFS, where more gain stops buying loudness, and says so |
| Loudness meter is BS.1770-4 | K-weighting equal to the standard's coefficients; the EBU Tech 3341 1 kHz reference reads −23.0 LUFS at 48 and 44.1 kHz; LRA matches the EBU Tech 3342 cases |
| Preview equals export | the chain at 128-sample (preview) and 4096-sample (export) blocks: bit-identical with every stage working; playback runs at the export's solved gain |
| A ride plays back as you made it | every knob riding at once, at 128, 77 and 4096-sample blocks: bit-identical; a ridden master still lands within 0.1 LU of its target; with the limiter at rest, 4 dB of ride comes out as 4 dB, within 0.1 |
| Stems at 0 are the file | nothing is mixed: the song goes in as it is; with faders moved, what plays and what exports are the same samples |
| Stems are found in the song | separate stems, each at a level of its own, within 0.02 samples and back at the level they have there; in a song that starts 1,202.7 samples late, as an MP3 does, within 0.03; with the singer out, what is left matches the band alone to below −50 dB |
| A take lands where you sang it | TIMING finds a microphone's delay within 12 samples (0.25 ms) through a small speaker and two reflections, from 15 to 290 ms late, and says so when the room is too noisy to tell |
| DE-SHIMMER takes flicker, not sound | flicker laid over a clean recording drops to less than half; the clean recording itself moves by less than 0.1 dB, and steady tones in it by less than 0.5 dB |
| Sample-rate conversion | 44.1 → 48 kHz: images more than 120 dB down, flat to 20 kHz, no delay; 44.1 → 48 → 44.1 returns the signal below −110 dB |
| Nothing notches | each lane trim moves its own band and never moves another the other way; WIDTH at 200% never narrows any frequency (its side channel used to dip 5.9 dB at 140 Hz) |
| CLIP takes the limiter's work | at a −9 LUFS target the limiter's deepest reduction drops by more than 3 dB with SOFT in, at the same loudness and ceiling |
| FLAC is lossless | ffmpeg decodes it bit-exact at 16 and 24 bits, 44.1 and 48 kHz, odd lengths included; STREAMINFO carries the audio's MD5 |
| ALSO SAVE is one render | a WAV and a FLAC from one export differ in 0 samples; WAV, FLAC and MP3 of one render all read −11.5 LUFS in ffmpeg |
| MP3 is gapless | decoded by ffmpeg: the length that went in, to the sample, and 0 samples of offset, at 320 kbps/48 kHz and 192 and 256 kbps/44.1 kHz |
| Lossy peaks are reported | a −1.0 dBTP master as 320 kbps MP3 decodes to −0.55 dBTP, as 192 kbps Opus to −0.31: the export sheet says so; loudness survives (−11.51 LUFS decoded against −11.5) |
| The check sheet finds what it says | a band-limited source's cut is found within 800 Hz; silence before the music within 20 ms; flat tops counted, and a clean sine or real music never flagged |
| BPM detection | 100.05 on a 100.00 BPM test track; 110.01 on the 110.00 BPM demo track; the grid lands within 11 ms of every true beat |
| Tempo drift detection | a +4% ramp, a +2.5% step and a ±1.2% wobble each flagged where it happens; steady tracks, drumless passages included, measure within ±0.03 BPM and are never flagged |
| CLICK follows the beat | every click on its beat through block edges, and a loop clicks its first beat on every lap |
| Drift repair lands on the grid | the drift demo (110.0 → 114.2 BPM) repaired to 110: its 145 true beats land within 3.6 ms of a steady 110 BPM grid (median; 9.1 ms at the 95th percentile), and it re-measures as a steady 110.0 BPM |
| Drift repair leaves the sound alone | a steady song repaired to its own tempo comes back unchanged (−145 dB, from the first sample); a bass note, a chord, a cluster and partials right on the 700 Hz band split keep their pitch within 0.1 cent and level within 0.3 dB |
| Section detection | demo track boundaries at 17.5, 34.9, 52.4 and 69.8 s; its bar lines fall at 17.45, 34.91, 52.36 and 69.82 s |
| TAKES are compared fairly | every version starts on the same sample at one loudness, and a switch crosses over at the same spot |
| A crossfade keeps the level and the ceiling | two songs cross within 1.6 dB of an even level; where two loud ones meet, the peak stays on a −1.0 dBTP ceiling to within 0.02 dB, and nothing outside the overlap moves |
| CD image | each track mastered at 44.1 kHz/16-bit and padded to whole frames; a two-second gap is exactly 150 frames; the RIFF sizes patched to match |
| Cover art survives every container | APIC, PICTURE and METADATA_BLOCK_PICTURE parsed back from real renders; 657 KB of art spans 13 Ogg pages and still decodes |
| Settings cost nothing while idle | 200 meter frames write the saved settings 0 times (it used to be once per frame, 46 a second); a knob drag writes once |

<a id="get"></a>
<img src="docs/assets/banner-start.svg" alt="09 Get it: Windows installer and portable, or build from source" width="880"/>

**Download** the installer or the portable build, for x64 or ARM64, from the
[latest release](https://github.com/Jared-woodruff/J-Master/releases/latest).

<a id="verify"></a>
**Releases are signed** by Jamware Records: the installers and portable
apps you download, and J-Master inside them with its libraries and its
uninstaller. The certificate comes from JMW Software's own certificate
authority:

| Certificate | SHA-1 thumbprint |
|---|---|
| Jamware Records (signs the builds) | `8B7DB0092780E002ACD87FB8F457E82480361760` |
| JMW Software Root CA | `6070EE306D6D56AD566179473E676D1EEDE27F71` |

Inside a download, two kinds of file aren't signed by Jamware Records.
Microsoft's Direct3D compiler (`d3dcompiler_47.dll`) keeps Microsoft's
own signature. The setup helpers (NSIS plugins) that the installers and
portable apps unpack to a temporary folder while they run have no
signature of their own; the download's signature covers them.

Windows doesn't know the JMW Software root, so SmartScreen may still warn
on first launch (choose **More info**, then **Run anyway**) and the
installer may call the publisher unknown. To check a download, right-click
it and open **Properties** › **Digital Signatures**: the signer is
Jamware Records, and its certificate's thumbprint is the one above. Or in
PowerShell:

```powershell
(Get-AuthenticodeSignature .\J-Master-Setup-3.3.0-x64.exe).SignerCertificate.Thumbprint
```

The signatures use ML-DSA, a post-quantum algorithm. Windows 11 24H2 and
later, updated since November 2025, can check them; older Windows lists
the signature but can't check it. Anywhere, you can compare a file's
SHA-256 (`Get-FileHash`) with the one GitHub shows beside it on the
release page.

**Updates.** J-Master can check for new versions by itself, but only once
you turn it on: click the version in the title bar for About, then
**CHECK DAILY**. A check is one request to GitHub for the latest release's
file list, and sends nothing about you or your music. A new version is
offered only when that list is signed by the Jamware Records key built
into J-Master, and a download is kept only when it matches the list byte
for byte, on any Windows, whether or not it knows the certificate. With
the check off, nothing leaves your machine. **Report a problem**, in About,
opens a GitHub issue with your J-Master and Windows versions filled in.

**Build from source** with Node 24.8 or newer:

```bash
npm install
npm test           # 505 tests on the real DSP, codecs, analysis, state and update check
npm run dev        # renderer in a browser (http://localhost:5183)
npm run dev:app    # full Electron app against the Vite dev server
npm run dist       # Windows x64 installer + portable exe → release/
npm run dist:arm64 # Windows ARM64 builds (no native modules, same JS)
```

The renderer also runs standalone in a Chromium browser (file input and a
download fallback), which is how the automated verification drives it.

<details>
<summary><b>Keyboard map</b> (press <kbd>?</kbd> in the app for the same sheet)</summary>
<br/>

| Action | Keys |
|---|---|
| Every action, by name | <kbd>Ctrl</kbd> + <kbd>K</kbd> |
| Play / pause | <kbd>Space</kbd> |
| Return to start | <kbd>Home</kbd> |
| Seek 5 s / 30 s | <kbd>←</kbd> <kbd>→</kbd> / <kbd>Shift</kbd> + <kbd>←</kbd> <kbd>→</kbd> |
| Loop the section | <kbd>L</kbd> or double-click the waveform |
| Loop any stretch | <kbd>Shift</kbd> + drag on the waveform, or drag along the ruler |
| Trim start / end at the playhead | <kbd>[</kbd> / <kbd>]</kbd> |
| Reference (untouched source) | <kbd>R</kbd>; hold for a momentary compare |
| A/B console | <kbd>A</kbd> |
| Mono fold-down | <kbd>M</kbd> |
| Beat grid / follow the playhead | <kbd>G</kbd> / <kbd>F</kbd> |
| Source check sheet | <kbd>D</kbd> |
| Ride the knobs, then REC on / off | <kbd>W</kbd> |
| Sit in, then record / stop | <kbd>S</kbd> |
| Compare takes | <kbd>T</kbd> |
| On TAKES: switch / keep / kill / reveal | <kbd>A</kbd> to <kbd>F</kbd> / <kbd>K</kbd> / <kbd>X</kbd> / <kbd>R</kbd> |
| On TAKES: same time / hook / ending | <kbd>S</kbd> / <kbd>H</kbd> / <kbd>N</kbd> |
| Export / batch | <kbd>E</kbd> / <kbd>B</kbd> |
| Close the open sheet | <kbd>Esc</kbd> |
| Save / open a project | <kbd>Ctrl</kbd> + <kbd>S</kbd> / <kbd>Ctrl</kbd> + <kbd>O</kbd> |
| Undo / redo | <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Y</kbd> |
| Fine knob drag | <kbd>Shift</kbd> + drag |
| Reset a knob | double-click, or <kbd>Home</kbd> |
| Type a knob value | click its readout |
| Walk the presets | <kbd>↑</kbd> <kbd>↓</kbd> in the rack |
| Zoom / pan the waveform | wheel / <kbd>Shift</kbd> + wheel |
| Load a track | drop it anywhere |
| Queue an album | drop several tracks |

</details>

<details>
<summary><b>Regenerating the README media</b></summary>
<br/>

Every screenshot and GIF on this page comes from the app itself, playing a
demo track synthesized by `scripts/make-demo-song.mjs` (a 110 BPM cue in
clean 8-bar sections). The same script can sing, drift, dull its last peak
and hand out its stems, and `scripts/lib/demo-songs.mjs` makes the takes, the
releases and the album from it. The capture scripts drive the production
build with real drops, clicks and keystrokes, on a throwaway profile with
audio muted. The voice recorded in SIT IN is synthesized as well, and comes
in through a microphone that Chromium makes up: your own microphone and
Music folder are never touched.

```bash
node scripts/make-banners.mjs      # animated banners; type set as vector paths
npm run build
node scripts/capture-screens.mjs   # screenshots (10 needs Microsoft Edge, 11 to 13 need ffmpeg)
node scripts/capture-media.mjs     # GIFs (needs ffmpeg on PATH)
node scripts/make-social-preview.mjs  # the repository's social preview card (needs Edge)
```

The scripts open the app without taking the keyboard focus, so you can keep
working while they run.

GitHub serves repository SVGs under a policy that blocks fonts, so the
banners set their type as paths from `scripts/banner-glyphs.json`, which
`scripts/build-glyph-atlas.py` extracts from the app's bundled fonts (only
needed when a banner uses a new character). Banner motion is CSS only and
stops for anyone with reduced motion turned on.

</details>

> **Windows packaging note:** if electron-builder fails with `EPERM` renaming
> `win-unpacked.tmp`, something (usually an editor's file watcher) is holding
> directory handles in the project tree. Build to an outside folder:
> `npx electron-builder --win --x64 "-c.directories.output=%TEMP%\jm-release"`

<a id="license"></a>
<img src="docs/assets/banner-license.svg" alt="10 License: GPL-3.0, JMW Software and Jamware Records" width="880"/>

**GPL-3.0:** see [LICENSE](LICENSE).

Copyright © 2026 **JMW Software** and **Jamware Records**. J-Master is
genuinely open source; copyleft keeps derivatives open, while all copyright
in the software, its design language, and the J-Master, JMW Software and
Jamware Records names and marks remains with the companies. The GPL covers
the code; it does not grant rights to the brand.

Third-party notice: MP3 encoding uses
[@breezystack/lamejs](https://www.npmjs.com/package/@breezystack/lamejs)
(LGPL-3.0). All other DSP, the sample-rate converter, the FLAC encoder, the
Ogg Opus muxer and the AIFF reader are original to this repository. UI set in the Jamware Records design language
(Archivo and IBM Plex Mono, bundled under the Open Font License).

<p align="center">
  <sub>JMW SOFTWARE · JAMWARE RECORDS · MUSIC, MANUFACTURED.</sub>
</p>
