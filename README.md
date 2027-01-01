<p align="center">
  <img src="docs/assets/banner-hero.svg" alt="J-Master: mastering console for the AI music era" width="880"/>
</p>

<h1 align="center">J-Master: free AI music mastering for Windows</h1>

<p align="center">
  <b>Turn a raw song from Suno, Udio or your own DAW into a release-ready master.</b><br/>
  Open it, press one button, save it. Everything J-Master did has a tick you can take off again.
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
  <img src="docs/media/master.gif" alt="A song is dropped on J-Master, Master it for me is pressed, and the finished master plays, switched between Before and After" width="880"/>
  <br/><sub>Drop a song in, press <b>Master it for me</b>, and switch between <b>Before</b> and <b>After</b> to hear what it did.</sub>
</p>

## Master a song with one button, or in four steps

**Mastering** is the last step before a song goes out. It fixes what is wrong,
shapes the sound, and makes the song loud enough to stand beside others on
Spotify, Apple Music or YouTube. **J-Master** does that on your Windows PC,
with one button, or in four steps you can follow:

1. **Clean up** what is wrong with the file.
2. **Sound**: pick a style, and change what you like about it.
3. **Loudness**: say where the song will be played.
4. **Export** the finished song.

The song itself stays at the top of the window in every step, with a switch
between Before and After, and what you hear is exactly what gets saved.

J-Master was built for the output of AI music generators (Suno, Udio,
Riffusion, or local models like MusicGen and Stable Audio), whose songs tend
to have problems of their own: a metallic shimmer, a top end that stops
short, silence at the ends, a tempo that drifts. It masters any song from any
source just as well, your own studio mixes included.

Built by **[JMW Software](https://www.jmwsoftware.com.au)** for
**[Jamware Records](https://www.jamwarerecords.com)**. *Music, manufactured.*

<table>
  <tr>
    <td width="33%" valign="top"><b>One button</b><br/><sub>Master it for me listens to the song, fixes what is wrong, picks a style that suits it and sets the loudness. Untick any part of that, or undo all of it.</sub></td>
    <td width="33%" valign="top"><b>Plain words</b><br/><sub>Boomy, muddy, harsh, dull: press the word you hear. Every slider says what lies at both ends, and Search understands &ldquo;make the chorus louder&rdquo;.</sub></td>
    <td width="33%" valign="top"><b>What you hear is what you save</b><br/><sub>Playback runs the export's own code at the export's own level. Before and After play equally loud, so the louder one has no head start.</sub></td>
  </tr>
  <tr>
    <td valign="top"><b>Your hands on it</b><br/><sub>Make one part of the song louder, brighter or wider: click the part and move the slider, or record your moves while it plays.</sub></td>
    <td valign="top"><b>Your voice on it</b><br/><sub>Lay the song's stems over it, take the singer out, get counted in, and sing it yourself.</sub></td>
    <td valign="top"><b>Your sound on it</b><br/><sub>Show it your best releases once, and every new song is brought to what they have in common.</sub></td>
  </tr>
  <tr>
    <td valign="top"><b>Every format at once</b><br/><sub>WAV, FLAC, MP3 and Ogg Opus from a single render, with the cover and the song's details. And a video of it for YouTube, Shorts, Reels and TikTok.</sub></td>
    <td valign="top"><b>Whole albums</b><br/><sub>A list of songs, each in the style that suits it. Then make a record of them: order, levels, crossfades, and a CD image for the pressing plant.</sub></td>
    <td valign="top"><b>Local and open</b><br/><sub>No account, no upload, no cloud. GPL-3.0, with the DSP, sample-rate converter, FLAC encoder, Opus muxer and MP4 writer written in this repo, and 666 tests on the real code.</sub></td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/overview.png" alt="The overview of a mastered song: what was done as a row of ticks, and the four steps as cards"/></td>
    <td width="50%"><img src="docs/screenshots/light.png" alt="The Sound step in the light theme: styles on the left, sliders on the right"/></td>
  </tr>
  <tr>
    <td align="center"><sub>The overview, after <b>Master it for me</b></sub></td>
    <td align="center"><sub>The <b>Sound</b> step, in the light theme</sub></td>
  </tr>
</table>

<p align="center">
  <a href="#open">Open&nbsp;a&nbsp;song</a> ·
  <a href="#clean-up">Clean&nbsp;up</a> ·
  <a href="#sound">Sound</a> ·
  <a href="#yours">Make&nbsp;it&nbsp;yours</a> ·
  <a href="#loudness">Loudness</a> ·
  <a href="#export">Export</a> ·
  <a href="#listen">Hear&nbsp;it</a> ·
  <a href="#questions">Questions</a> ·
  <a href="#engine">Under&nbsp;the&nbsp;hood</a> ·
  <a href="#proof">Proof</a> ·
  <a href="#get">Get&nbsp;it</a> ·
  <a href="#license">License</a>
</p>

<a id="open"></a>
<img src="docs/assets/banner-open.svg" alt="00 Open a song: drop it anywhere, Master it for me, compare versions" width="880"/>

## Open a song from Suno, Udio or your DAW

Press **Open a song**, or drop one anywhere on the window. WAV, AIFF, FLAC,
MP3, Ogg (Vorbis and Opus) and M4A all open, at any sample rate: a file is
decoded at its own rate and brought to the engine's 48 kHz by the app's own
converter, not the browser's. A file that can't be read leaves the present
song untouched. The title, the artist, the album and the cover come along when
the file has them.

**The overview** shows the four steps as cards: what was found, how the song
sounds, how loud it is and what you will get. The lines on them are things
you may want to do, such as "Turn the vocals up, or sing over it", "Take out
boom, mud or harshness" or "Make just the chorus louder", and each opens the
right place. The steps' numbers are their keys as well: <kbd>1</kbd> to
<kbd>4</kbd>, and <kbd>0</kbd> for the overview.

### One button: Master it for me

**Master it for me** does the first three steps at once. It fixes the problems
it found, picks a style from the song's tempo and sound, goes easier on a song
that is dense already, and sets the loudness. What it did then stands there as
a row of ticks: *Song centred*, *Silence cut*, *Electronic style*, *5.5 dB
louder*. Untick what you don't want, or press **Undo everything**. What it
would rather ask you about first, such as a tempo that drifts, waits as **One
thing to decide**.

### Drop the stems, the cover or a whole folder

**Drop something on an open song** and the window says what will happen before
you let go:

- **Another song** opens in place of this one, and your settings stay.
- **Several songs** wait under [Several songs](#songs) and get these settings.
- **The song's own stems**, loose or in the ZIP they came in, lie over the
  song, each with a volume of its own ([Vocals, drums, bass](#yours)).
- **A picture** becomes the cover.
- **All of that together**, a song with its stems and its cover, opens as one.
  So does the folder they are in. A folder with a project in it opens the
  project.
- **On Match a song**, one song is the one to match, and several are added to
  your own releases.

<p align="center">
  <img src="docs/screenshots/drop.png" alt="Four songs dragged over the window: it says Master 4 songs, and that they wait under Several songs" width="880"/>
</p>

The last six songs open again with one click from the start screen, a
`.jmaster` project brings back a whole session (the parts you changed, stems
and recordings included; the audio stays where it is on your disk), and a
song dropped on the app's shortcut opens in it.

### Compare versions of the same song

Six versions, and one to keep? **Compare versions** (<kbd>T</kbd>) plays up to
six of them, equally loud and at the same spot, under letters instead of
names. The louder file, or the one you made last, has no head start.

- Switch with a key while they play: at the **Same time** of the song, round
  and round each one's **Loudest part**, or over its **Ending**.
- Each one is checked as it lands. **Good to go**: nothing is in the way.
  **Needs fixes**: J-Master can put it right, and says what it is. **Make it
  again**: it can't, because the song is cut off in full flow, clipped all
  the way through, or drifts too far to be steadied.
- For the ones to make again there are lines in brackets to paste into your
  generator.
- Keep or rule out each with a key, show the names when you're done, then
  master the best one, or all you kept.

<p align="center">
  <img src="docs/screenshots/versions.png" alt="Compare versions: six versions of one song under letters, each marked Good to go, Needs fixes or Make it again, with lines to paste into the generator for the one that stops dead" width="880"/>
</p>

<a id="clean-up"></a>
<img src="docs/assets/banner-clean-up.svg" alt="01 Fix what is wrong: twelve checks, fix all, start and end, steady the tempo" width="880"/>

## Fix AI music artifacts: shimmer, harsh highs, silence, tempo drift

<p align="center">
  <img src="docs/media/fix.gif" alt="Fix both centres the song and cuts the silence; Steady the tempo stretches a drifting song onto a steady 110 BPM" width="880"/>
  <br/><sub><b>Fix both</b> centres the song and cuts the silence. <b>Steady the tempo</b> then puts a song that runs away onto one speed.</sub>
</p>

Every song is looked through for twelve things that generated music gets
wrong: a silent or out-of-phase side, bass smeared into the sides, a phasey
width, a song that leans to one side, harsh highs, a metallic shimmer, a top
end that stops short, silence before or after, a start or end cut in the
middle of a sound, clipped peaks, a tempo that drifts, and a loud part that
came out duller, harsher or quieter than the others.

- **Fix all** makes the fixes, or make them one by one. Each says in a
  sentence what is wrong and what will be done, and has an **Undo** of its
  own. Nothing is changed without you, unless you tick **Fix the problems of
  every new song right away**.
- **For you to decide** holds what changes the music itself, such as a fade
  on an ending that stops dead. J-Master never does those by itself.
- **Steady the tempo:** generated songs often speed up or slow down as they
  play. The tempo is measured all through the song, so a drifting one shows
  where it starts to run, how far it goes, and what a fixed tempo would miss
  by. One press stretches the song onto a steady tempo (the one it starts
  at, its average, or your own), with its pitch and stereo unchanged, ready
  for DJ sets, video and loops. You see the new length before anything runs,
  the file on disk is never touched, and the steadied song can be saved as a
  WAV of its own.
- **Repair the highs by hand:** **Remove shimmer** finds the metallic flicker
  that generators leave on voices and cymbals, narrow stripes of the top end
  jumping up and down by themselves, and evens them out. Sound that moves
  the way sound does is left alone, and **Hear only what it takes away**
  plays just that. **Rebuild the top end** grows a new top octave where most
  generators, and every MP3, stop short of 20 kHz.

These fixes belong to the song they were made for. They stay when you pick
another style, and they never travel to the next song.

### Cut and fade the start and the end

**Start and end** shows the first and the last seconds of the song up close.
Drag the white line to cut and the square to fade, type a time, or press
<kbd>[</kbd> and <kbd>]</kbd> at the moment you want while the song plays.

<p align="center">
  <img src="docs/media/start-end.gif" alt="Start and end: the start is dragged to where the music begins, the silence at the end is cut, and a fade is dragged out" width="880"/>
</p>

<a id="sound"></a>
<img src="docs/assets/banner-sound.svg" alt="02 Pick a style: 30 styles, 9 sliders with words on them, equaliser" width="880"/>

## Shape the sound: 30 mastering styles, 9 sliders, an equaliser

<p align="center">
  <img src="docs/media/styles.gif" alt="Synthwave is picked, turned down to 80 percent, made a little warmer with the Tone slider and saved as a style of your own" width="880"/>
  <br/><sub>Pick a style, say how much of it, make it warmer, and keep the result as a style of your own.</sub>
</p>

Thirty styles to start from, each with a few words about it (*Hazy, warm, very
wide*) and a small picture of what it does to the sound. **How much of it**
takes a style from nothing to one and a half times. Then there are nine
sliders, tuned so that each does something musical and none can ruin the
song:

| Slider | From | To | What it does |
|---|---|---|---|
| **Tone** | Warm | Bright | Tilts the whole sound, ±4.5 dB around 700 Hz |
| **Shape** | Scooped | Forward | Moves the middle back or up front: presence against wall-of-sound |
| **Air** | Off | Airy | Lifts everything above 13 kHz, by up to 6 dB |
| **Smooth** | Off | Silky | Calms harsh highs, and only when they flare up |
| **Character** | Clean | Rich | The colour of tape and tubes, 4× oversampled |
| **Density** | Open | Dense | Slow compression that holds a song together, without pumping |
| **Impact** | Soft | Punchy | Rounds off or sharpens every hit, ±6 dB |
| **Width** | Narrow | Wide | Opens the highs most and keeps the bass in the centre |
| **Balance** | Left | Right | Puts a song that leans to one side back in the middle |

- **Save as your own** keeps the sliders and the loudness as a style, for the
  next song or for one in a list. Pin the styles you use, and they stay on
  top.
- **Try a second set** gives you Settings A and B, to switch between while the
  song plays.
- Drag a slider, use the arrow keys, or click its number and type. Point at
  anything to read what it does. Everything can be undone.

### Equaliser

*Does it sound like one of these?* **Boomy**, **Thin**, **Muddy**, **Nasal**,
**Harsh**, **Dull**: press the word to correct it, and once more to take that
back. Under the words are six squares to drag over the song's own spectrum, up
for more of a range and down for less. **Set a square in figures** opens the
rest: shelves, bells and cuts, on everything, on the centre alone or on the
sides alone.

<p align="center">
  <img src="docs/screenshots/equaliser.png" alt="The equaliser with Boomy and Dull pressed: less bass, more air, drawn over the song's spectrum" width="880"/>
</p>

<a id="yours"></a>
<img src="docs/assets/banner-yours.svg" alt="02 Make it yours: stems, sing over it, part by part, match a song" width="880"/>

## Make it your own: stems, vocals, single parts, a reference track

A generated song is finished before you have touched it. These three tabs of
the Sound step are where you do.

### Change one part of a song

<p align="center">
  <img src="docs/media/part-by-part.gif" alt="Part by part: the last loud part is clicked and its volume turned up, then the same part is made wider" width="880"/>
  <br/><sub>Click a part of the song, then move the slider: the last loud part gets louder, then wider, and the rest of the song stays as it is.</sub>
</p>

**Part by part** (<kbd>W</kbd>) makes just the chorus louder, the break
darker or the ending wider. Volume and every slider but Balance can change
from part to part, in the preview and in the master alike.

- **You see what you change.** The grey line is the song's own (its loudness
  for Volume, its highs for Air, its width for Width) and the orange one is
  where you take it. Drag a part up or down, drag a point, or double-click
  for a new one.
- **Record your moves:** press it, play the song and move the slider, and the
  master repeats what your hand did.
- **Suggested for this song** compares the parts with each other: a last
  chorus that lost its highs or turned harsh, one quieter than the chorus
  before it, quiet parts nearly as loud as the loud ones. Nothing changes
  until you press one.
- Volume works ahead of the limiter, so at a very loud setting the limiter
  evens part of it out again.

### Mix the stems and record your own vocals

<p align="center">
  <img src="docs/media/stems.gif" alt="Four stems are dropped on the song, Without vocals is pressed, a bar is counted in, and a new voice is recorded over the song" width="880"/>
  <br/><sub>The song's stems land on a volume each, <b>Without vocals</b> takes the singer out, and after four clicks somebody else sings it.</sub>
</p>

**Vocals, drums, bass** (<kbd>S</kbd>) works on any song: without stems, the
vocals, the drums, the bass and the highs can each go up or down by 3 dB. With
the stems, which many generators let you download, there is far more room.

- **With every volume at 0 you hear the file itself**, not a rebuild of it.
  Each stem is found in the song to a fraction of a sample, at the level it
  has there, and **The rest** is whatever the stems leave out. Stems from
  another render don't line up with the file, so they play in its place
  instead.
- **Everything**, **Without vocals** and **Vocals only** are a click each,
  and the file is named after the one you're on. Hearing one stem by itself
  is only for listening, and never ends up in a master.
- **Record** counts you in on the song's own beat and records your voice, a
  guitar or anything else you can plug in. Loop a part and every lap is a
  recording of its own. Each is saved the moment you stop, as a 32-bit WAV
  in `Music\J-Master Takes`.
- **A recording is worked in for you:** rumble cut, the hiss between phrases
  turned down, loud and soft words evened out, set a little under the song
  with some **Room** around it. Or tick **Leave it as it was recorded**.
- **It lands where you sang it.** **Check the timing** plays six clicks and
  measures your microphone's delay, once per microphone; a recording can
  also be moved by hand.

Wear headphones, or the microphone hears the song too. J-Master doesn't play
your own microphone back while you record, so use your interface's direct
monitoring to hear yourself.

### Match a reference track

**Match a song** measures a song you like against yours, in tone, loudness
and width, shows what would change, and brings yours closer when you say so,
by 6 dB at most. The other side of it is **Your own releases**: show it up to
24 of your best, and every new song is brought to what they have in common,
fully where they agree and less where they differ. With **Do this for every
new song** ticked that happens by itself, for each song you open and each one
in a list. A release is measured once; only its numbers and its name are
kept, on your computer.

<p align="center">
  <img src="docs/screenshots/releases.png" alt="Match a song, Your own releases: what six releases have in common, the open song against it, and what would change" width="880"/>
</p>

<a id="loudness"></a>
<img src="docs/assets/banner-loudness.svg" alt="03 Say where it plays: Spotify, Apple Music, YouTube, club, CD" width="880"/>

## Set the loudness (LUFS) for Spotify, Apple Music and YouTube

<p align="center">
  <img src="docs/media/loudness.gif" alt="Apple Music, a club and Spotify are picked in turn: the loudness goes there, and every card says what that place would do with the master" width="880"/>
  <br/><sub>Say where the song will be played. Every card tells you what that place would do with your master.</sub>
</p>

Pick Spotify, Apple Music, YouTube, TIDAL, Amazon Music, Deezer, SoundCloud,
a club or a CD, and the master is made as loud as it should be there. The
loudness has a word first (**Quiet**, **Normal**, **Loud**, **Very loud**),
then a slider that also shows how loud the song came in, and only then a
figure in LUFS.

- **It is solved, not guessed:** measure, gain, true-peak limit, verify, and
  again, until the master lands on its loudness with the peak limit held.
  That runs in the background while you work, so what you hear already is at
  the export's level.
- **When a song can't get that loud** under its peak limit, J-Master stops
  where more gain stops making it louder, and says so, instead of crushing it
  toward a number.
- **Fine-tune the peaks** has the peak limit, and an optional soft or hard
  clipper that takes the tallest peaks first, so that the limiter doesn't
  pump for them.

<a id="export"></a>
<img src="docs/assets/banner-export.svg" alt="04 Save the master: WAV, FLAC, MP3, Opus, cover, several songs, albums" width="880"/>

## Export WAV, FLAC, MP3, Opus and video

<p align="center">
  <img src="docs/media/export.gif" alt="Export: FLAC, with an MP3 and an Opus file besides, a cover dropped on it and the artist typed in" width="880"/>
  <br/><sub>Tick the files you need, drop a cover on them, fill in the details, save them all at once.</sub>
</p>

| Format | Made by | Notes |
|---|---|---|
| **WAV** | in-house | 44.1 or 48 kHz; 16-bit (TPDF or noise-shaped dither), 24-bit or 32-bit float; RIFF INFO and ID3 tags |
| **FLAC** | **in-house (RFC 9639)** | 44.1 or 48 kHz, 16 or 24-bit; per-frame stereo decorrelation, LPC to order 12, partitioned Rice; MD5-signed, verified bit-exact lossless |
| **MP3** | lamejs (LGPL) | 320, 256 or 192 kbps CBR, ID3v2.3 tags, an Info frame for gapless, exact-length playback |
| **Ogg Opus** | **WebCodecs + in-house RFC 7845 muxer** | 256, 192 or 128 kbps, OpusTags metadata, zero dependencies |

- **Save this as well** makes more formats from the same render: a WAV for
  your distributor and an MP3 to send around cost one loudness solve, not two.
- **Hear the difference** loops the loudest part of the song and switches
  between the master and the MP3 or Opus made from it, before you decide.
- **An MP3 or Opus file is checked after it is made:** codecs overshoot, so it
  is decoded again and its true peak measured, and J-Master says when it is
  over your limit.
- **The cover and the details** (title, artist, album or single, year, genre,
  catalogue number) go into every file in the way that format wants them. A
  picture is scaled to a 1000 px JPEG. What the song's own file says is filled
  in already; what you type goes before it, and stays for the next song.
- **A 44.1 kHz master** is converted before the loudness is solved, so the
  loudness and the peak limit hold for the very samples that ship.
- **Save a report** puts one page beside the master: what was measured, what
  was done to the song, how each service will play it, and the waveform and
  loudness of the file.

<p align="center">
  <img src="docs/screenshots/report.png" alt="The report: loudness and peaks as measured, the checks, the waveform and loudness of the file, before and after, the settings, and what each place will do with it" width="640"/>
  <br/><sub>The report: one page per master. No scripts, nothing loaded from anywhere.</sub>
</p>

<a id="video"></a>

### Make a video for YouTube, Shorts, Reels and TikTok

**Video** makes the song something to post. Choose where it goes: wide for
YouTube, tall for Shorts, Reels and TikTok, or square. Then how it looks: the
cover, a record that turns, or the waveform, moving with the music and in the
colours of your cover. For a short one, press 15, 30 or 60 seconds: J-Master
takes the first loud part that lasts, and you can move the loop on the song to
any other. The picture on the tab is the video as it will be, and its sound is
your master, to the sample. A song of three minutes takes up to a minute,
all of it on your computer.

<p align="center">
  <img src="docs/media/video.gif" alt="The Video tab: the video plays as it will look, then it is made tall, gets a record that turns, and the 30 loudest seconds of the song" width="880"/>
</p>

<a id="songs"></a>

### Master several songs at once

**Several songs** (<kbd>B</kbd>) masters a whole list in one go. Each song
gets the style that suits it, or all of them the settings you have now, and
any of them can be given another one in the list. Each gets the fixes its own
problems need. The song you have open goes out the way you have it, once you
have worked on it. One loudness, one folder, one cover; the track numbers fill
themselves in.

<p align="center">
  <img src="docs/screenshots/songs.png" alt="Several songs: eight songs, each with the style that suits it and the fixes it needs, and the loudness, format and folder for all of them" width="880"/>
</p>

### Make an album, with crossfades and a CD image

**Put an album together** turns the list into a record:

- **How loud:** every song equally loud, or **Keep the differences**: the
  loudest song lands on the loudness you set and the others stay as far under
  it as they are now, by up to 6 dB, so the ballad stays quieter than the
  single. Any song can be moved by ear.
- **Between the songs:** up to five seconds of silence, or **One flows into
  the next** for up to twelve, the same for the whole record or set one by
  one. Two songs cross at an even level and stay under the peak limit where
  they meet.
- **Suggest an order** goes by how fast, loud and bright each song is, and
  how it opens and closes: a strong opener that isn't the high point, a
  breather about a third of the way in, the high point at two thirds, a quiet
  end. Every song says why it is there, and nothing moves until you press
  **Use this order**.
- **Make the CD image** writes what a pressing plant asks for: a 44.1 kHz,
  16-bit WAV with every song mastered straight to that and aligned to CD
  frames, a CUE sheet with CD-TEXT, the ISRC of each song and the UPC of the
  album, and a manifest.

<p align="center">
  <img src="docs/screenshots/album.png" alt="Album: eight songs drawn to scale with crossfades between them, and a suggested order with a reason for every song" width="880"/>
</p>

<a id="listen"></a>
<img src="docs/assets/banner-listen.svg" alt="05 Hear it honestly: before and after, loop, mono, as on Spotify, meters" width="880"/>

## Compare before and after, equally loud

<p align="center">
  <img src="docs/media/listen.gif" alt="Before and After are switched while the song plays, a part is looped, the song is heard in mono, and the meters open" width="880"/>
  <br/><sub>Grey is the song as it came, orange is the master. Switch, loop a part, hear it as a phone would play it.</sub>
</p>

The song stays at the top of the window in every step, and so does everything
for judging it:

- **Before / After** (<kbd>R</kbd>, or hold it for a quick listen) switches
  between the song as it came and the master, at the same loudness, so the
  louder one can't win just by being louder. Grey is before and orange is
  after, everywhere in the app.
- **Loop** (<kbd>L</kbd>, or double-click the waveform) goes round the part
  you are in, without a gap. Drag along the times to go round any stretch.
- **Listen** folds the song to mono, plays only its sides, or one channel. It
  can turn the song down the way Spotify, Apple Music or YouTube will, so
  that you hear what your listeners get, play only what the limiter takes
  away, or put a click on every beat. None of it ever ends up in a file.
- **View** lays before and after over each other or apart, switches to a
  spectrogram, and adds the loudness line or the bars and beats, which follow
  a song whose tempo drifts. The mouse wheel zooms, down to a single hit.
- **Meters** are there for those who want them, and out of the way until
  then: the loudness of this moment, of the last three seconds and of
  everything played so far, true peaks with a count of how often they went
  over, what each stage turns down, how left and right go together (and the
  bass by itself, which mono can cancel), and a spectrum, a stereo picture or
  the loudness of the whole song to look at.

### Search in plain words

**Search** (<kbd>Ctrl</kbd>+<kbd>K</kbd>) asks *What do you want to do?* and
takes plain words: "make the chorus louder", "too muddy", "remove vocals",
"dark mode". Everything the app can do is in it, with its key beside it, and
so are the names from earlier versions.

<p align="center">
  <img src="docs/media/search.gif" alt="Search: &ldquo;make the chorus louder&rdquo; opens Part by part, and &ldquo;too muddy&rdquo; opens the equaliser" width="880"/>
</p>

<a id="questions"></a>

## Questions and answers

### How do I master a Suno song?

Download it from Suno, as a WAV if your plan has that (an MP3 works too), and
drop it on J-Master. Press **Master it for me**, switch between **Before** and
**After** to hear what it did, and press **Export**. If the song goes to one
place only, pick that place on the **Loudness** step first. Songs you have from
Udio or any other generator work the same way.

### Why does my AI song sound metallic, harsh or muffled?

Generators leave a fast flicker on voices and cymbals, and most of them stop
short of 20 kHz. **Clean up** finds both: **Remove shimmer** evens the flicker
out, and **Rebuild the top end** grows back what is missing. For a song that is
harsh, muddy or dull there is a word to press in the equaliser.

### How loud should a song be for Spotify, Apple Music or YouTube?

Spotify and YouTube play songs at about −14 LUFS, and Apple Music at about −16.
A louder master is turned down there, so it doesn't play any louder. Pick the
place, and J-Master brings the master to its figure and keeps the true peaks
under the limit that goes with it.

### Is it AI mastering?

No, it is mastering for AI music. J-Master measures the song and uses the tools
of a mastering studio: an equaliser, compression, saturation, stereo width and a
limiter. The same song with the same settings comes out the same every time.

### Does it work on songs that weren't made with AI?

Yes. It opens WAV, AIFF, FLAC, MP3, Ogg and M4A files from any source, your own
studio mixes included.

### Can it take the vocals out of a song?

With the song's stems, yes: **Without vocals** is one click, and you can record
your own voice in that place. Without stems, the vocals can go up or down by
3 dB. J-Master doesn't split a song into stems itself.

### Is it free, and does it upload my music?

It is free and open source, with no account, no trial and no limit on how many
songs you master. Nothing is uploaded: all the work is done on your PC, without
an internet connection. The one thing J-Master can ask the internet by itself is
whether there is a new version, and only once you turn that on.

### Does it run on a Mac or on Linux?

No. J-Master is for Windows 10 and 11, on x64 and ARM64 PCs.

<a id="engine"></a>
<img src="docs/assets/banner-architecture.svg" alt="06 Under the hood: one DSP core, preview equals export, BS.1770-4 metering" width="880"/>

## How the mastering engine works

The core guarantee is **WYSIWYG audio**: the real-time preview worklet and
the offline export renderer run the *same* TypeScript DSP code, bit for bit
at any block size, and the preview plays at the gain the export's own
loudness solve finds, so what you hear is what renders.

```mermaid
flowchart LR
    subgraph UI["React UI · zustand"]
        C["Song, steps and tabs"] --> S[Store]
    end
    subgraph RT["AudioWorklet (real-time)"]
        W["Mix of song, stems, recordings\n+ MasterChain, part by part\n+ BS.1770 meters"]
    end
    subgraph OFF["Workers (offline)"]
        R["The same mix\n+ the same MasterChain\n+ loudness solve\n+ encoders"]
        A["Analysis:\ntempo · parts\nproblems · profile"]
    end
    S -->|params| W
    S -->|params| R
    A -->|"BPM · fixes · LUFS"| S
    M[Microphone] -->|recordings| S
    W -->|meters| S
    R -->|"WAV / FLAC / MP3 / Opus"| D[(Disk)]
```

`src/audio/dsp/` is the shared engine: RBJ biquads, a 4× oversampler flat
to 20 kHz, saturator, a harmonic top-end rebuild, glue compressor, transient
shaper, tilted M/S width, dynamic de-harsh, peak clipper, lookahead true-peak
limiter, the changes from part to part, the clean-up a recording goes
through, a polyphase sample-rate converter, and a full BS.1770-4
implementation (K-weighting, gated integration, LRA, true peak). The FLAC
encoder, the Ogg Opus muxer and the AIFF reader are written from scratch in
this repo: no WASM blobs, no native modules. Deeper details live in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

<a id="proof"></a>
<img src="docs/assets/banner-verification.svg" alt="07 Measured, not claimed: every number below came from the running app" width="880"/>

## Measured results

Every claim here is measured, most of them on every commit: `npm test`
runs 666 tests on the real DSP, export path, worklet, codecs, analysis,
state and update check, and the rest come from a scriptable hook
(`window.__jmaster`) that drives the real app.

| Claim | Measured |
|---|---|
| The master gets as loud as you asked | −11.49 LUFS on a −11.5 target; ffmpeg's EBU R128 meter reads −11.5, and −14.0, −16.0 and −9.0 on those targets, at 48 and 44.1 kHz |
| The peak limit holds | ffmpeg reads −1.0 dBFS true peak on a −1.0 limit at both rates; −0.99 at 16× oversampling with the limiter 20 dB into reduction |
| You are told when a loudness is out of reach | the demo song asked for −6.4 LUFS under a −1.0 dBTP limit: the solve stops at −8.0 LUFS, where more gain stops buying loudness, and says so |
| The loudness meter is BS.1770-4 | K-weighting equal to the standard's coefficients; the EBU Tech 3341 1 kHz reference reads −23.0 LUFS at 48 and 44.1 kHz; LRA matches the EBU Tech 3342 cases |
| Preview equals export | the chain at 128-sample (preview) and 4096-sample (export) blocks: bit-identical with every stage working; playback runs at the export's solved gain |
| Changes by part play back as you made them | every slider moving at once, at 128, 77 and 4096-sample blocks: bit-identical; such a master still lands within 0.1 LU of its loudness; with the limiter at rest, 4 dB more volume comes out as 4 dB, within 0.1 |
| Stems at 0 are the file | nothing is mixed: the song goes in as it is; with volumes moved, what plays and what exports are the same samples |
| Stems are found in the song | separate stems, each at a level of its own, within 0.02 samples and back at the level they have there; in a song that starts 1,202.7 samples late, as an MP3 does, within 0.03; with the singer out, what is left matches the band alone to below −50 dB |
| A recording lands where you sang it | **Check the timing** finds a microphone's delay within 12 samples (0.25 ms) through a small speaker and two reflections, from 15 to 290 ms late, and says so when the room is too noisy to tell |
| **Remove shimmer** takes flicker, not sound | flicker laid over a clean recording drops to less than half; the clean recording itself moves by less than 0.1 dB, and steady tones in it by less than 0.5 dB |
| Sample-rate conversion | 44.1 → 48 kHz: images more than 120 dB down, flat to 20 kHz, no delay; 44.1 → 48 → 44.1 returns the signal below −110 dB |
| Nothing notches | **Vocals**, **Drums**, **Bass** and **Highs** each move their own band and never move another the other way; **Width** at 200% never narrows any frequency (its side channel used to dip 5.9 dB at 140 Hz) |
| **Clipping** takes the limiter's work | at −9 LUFS the limiter's deepest reduction drops by more than 3 dB with **Soft** in, at the same loudness and peak limit |
| FLAC is lossless | ffmpeg decodes it bit-exact at 16 and 24 bits, 44.1 and 48 kHz, odd lengths included; STREAMINFO carries the audio's MD5 |
| Several formats are one render | a WAV and a FLAC from one export differ in 0 samples; WAV, FLAC and MP3 of one render all read −11.5 LUFS in ffmpeg |
| MP3 is gapless | decoded by ffmpeg: the length that went in, to the sample, and 0 samples of offset, at 320 kbps/48 kHz and 192 and 256 kbps/44.1 kHz |
| Lossy peaks are reported | a −1.0 dBTP master as 320 kbps MP3 decodes to −0.55 dBTP, as 192 kbps Opus to −0.31: Export says so; loudness survives (−11.51 LUFS decoded against −11.5) |
| The checks find what they say | a band-limited source's cut is found within 800 Hz; silence before the music within 20 ms; flat tops counted, and a clean sine or real music never flagged |
| The tempo | 100.05 on a 100.00 BPM test track; 110.01 on the 110.00 BPM demo song; the bars and beats lie within 11 ms of every true beat |
| A drifting tempo | a +4% ramp, a +2.5% step and a ±1.2% wobble each flagged where it happens; steady songs, drumless passages included, measure within ±0.03 BPM and are never flagged |
| The click follows the beat | every click on its beat through block edges, and a loop clicks its first beat on every lap |
| **Steady the tempo** lands on the beat | the drifting demo (110.0 → 114.2 BPM) steadied at 110: its 145 true beats land within 3.6 ms of a steady 110 BPM grid (median; 9.1 ms at the 95th percentile), and it re-measures as a steady 110.0 BPM |
| **Steady the tempo** leaves the sound alone | a steady song brought to its own tempo comes back unchanged (−145 dB, from the first sample); a bass note, a chord, a cluster and partials right on the 700 Hz band split keep their pitch within 0.1 cent and level within 0.3 dB |
| The parts of a song | the demo song's boundaries at 17.5, 34.9, 52.4 and 69.8 s; its bar lines fall at 17.45, 34.91, 52.36 and 69.82 s |
| Versions are compared fairly | every version starts on the same sample at one loudness, and a switch crosses over at the same spot |
| A crossfade keeps the level and the peak limit | two songs cross within 1.6 dB of an even level; where two loud ones meet, the peak stays on a −1.0 dBTP limit to within 0.02 dB, and nothing outside the overlap moves |
| CD image | each song mastered at 44.1 kHz/16-bit and padded to whole frames; a two-second gap is exactly 150 frames; the RIFF sizes patched to match |
| The cover survives every format | APIC, PICTURE and METADATA_BLOCK_PICTURE parsed back from real renders; 657 KB of art spans 13 Ogg pages and still decodes |
| Settings cost nothing while idle | 200 meter frames write the saved settings 0 times (it used to be once per frame, 46 a second); dragging a slider writes once |

<a id="get"></a>
<img src="docs/assets/banner-start.svg" alt="08 Get it: Windows installer and portable, or build from source" width="880"/>

## Download J-Master for Windows

**Download** the installer or the portable build, for x64 or ARM64, from the
[latest release](https://github.com/Jared-woodruff/J-Master/releases/latest).

<a id="verify"></a>

### Check your download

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
(Get-AuthenticodeSignature .\J-Master-Setup-3.5.0-x64.exe).SignerCertificate.Thumbprint
```

The signatures use ML-DSA, a post-quantum algorithm. Windows 11 24H2 and
later, updated since November 2025, can check them; older Windows lists
the signature but can't check it. Anywhere, you can compare a file's
SHA-256 (`Get-FileHash`) with the one GitHub shows beside it on the
release page.

### Updates

J-Master can check for new versions by itself, but only once
you turn it on: open **Help**, then **About, updates, report a problem**, and
tick **Check every day**. A check is one request to GitHub for the latest
release's file list, and sends nothing about you or your music. A new version
is offered only when that list is signed by the Jamware Records key built
into J-Master, and a download is kept only when it matches the list byte
for byte, on any Windows, whether or not it knows the certificate. With
the check off, nothing leaves your machine. **Report a problem**, in the same
window, opens a GitHub issue with your J-Master and Windows versions filled
in.

### Build from source

With Node 24.8 or newer:

```bash
npm install
npm test           # 666 tests on the real DSP, codecs, analysis, state and update check
npm run dev        # renderer in a browser (http://localhost:5183)
npm run dev:app    # full Electron app against the Vite dev server
npm run dist       # Windows x64 installer + portable exe → release/
npm run dist:arm64 # Windows ARM64 builds (no native modules, same JS)
```

The renderer also runs standalone in a Chromium browser (file input and a
download fallback), which is how the automated verification drives it.

<details>
<summary><b>Keyboard shortcuts</b> (press <kbd>?</kbd> in the app for the same list)</summary>
<br/>

| Play | |
|---|---|
| Play or pause | <kbd>Space</kbd> |
| Back to the start | <kbd>Home</kbd> |
| 5 seconds back or on | <kbd>←</kbd> <kbd>→</kbd> |
| 30 seconds back or on | <kbd>Shift</kbd> + <kbd>←</kbd> <kbd>→</kbd> |
| Loop this part | <kbd>L</kbd>, or double-click the waveform |
| Loop any part | drag along the times |

| Listen | |
|---|---|
| Before or after | <kbd>R</kbd>; hold it for a quick listen |
| Settings A or B | <kbd>A</kbd> |
| Mono | <kbd>M</kbd> |

| Go to | |
|---|---|
| Overview | <kbd>0</kbd> |
| Clean up, Sound, Loudness, Export | <kbd>1</kbd> to <kbd>4</kbd> |
| Problems / Export | <kbd>D</kbd> / <kbd>E</kbd> |
| Vocals, drums, bass | <kbd>S</kbd>, again to record |
| Part by part | <kbd>W</kbd>, again to record your moves |
| Search | <kbd>Ctrl</kbd> + <kbd>K</kbd> |
| Close a window | <kbd>Esc</kbd> |

| Settings | |
|---|---|
| Undo / redo | <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Y</kbd> |
| Move a slider | <kbd>←</kbd> <kbd>→</kbd>, or drag it; with <kbd>Shift</kbd> in fine steps |
| Reset a slider | <kbd>Home</kbd>, or double-click it |
| Type a value | click the number |
| Start / end the master here | <kbd>[</kbd> / <kbd>]</kbd> |

| Waveform | |
|---|---|
| Zoom / move along | mouse wheel / <kbd>Shift</kbd> + mouse wheel |
| Bars and beats | <kbd>G</kbd> |
| Follow the song | <kbd>F</kbd> |

| Compare versions | |
|---|---|
| Open it | <kbd>T</kbd> |
| Hear a version | <kbd>A</kbd> to <kbd>F</kbd> |
| Same time, loudest part, ending | <kbd>S</kbd> <kbd>H</kbd> <kbd>N</kbd> |
| Keep it / rule it out | <kbd>K</kbd> / <kbd>X</kbd> |
| Show the names | <kbd>R</kbd> |

| Files | |
|---|---|
| Open a song | <kbd>Ctrl</kbd> + <kbd>O</kbd>, or drop it in |
| Save the project | <kbd>Ctrl</kbd> + <kbd>S</kbd> |
| Several songs | <kbd>B</kbd>, or drop them in |

</details>

<details>
<summary><b>Regenerating the README media</b></summary>
<br/>

Every picture and film on this page comes from the app itself, playing a demo
song synthesized by `scripts/make-demo-song.mjs` (a 110 BPM cue in clean
8-bar sections). The same script can sing, drift, dull its last loud part and
hand out its stems, and `scripts/lib/demo-songs.mjs` makes everything else
from it: a song with problems to fix, the versions, the releases and the
album. The capture scripts drive the production build with real drops, clicks
and keystrokes, on a throwaway profile with audio muted. The voice that is
recorded over the song is synthesized as well, and comes in through a
microphone that Chromium makes up: your own microphone and Music folder are
never touched.

```bash
node scripts/make-banners.mjs      # animated banners; type set as vector paths
npm run build
node scripts/capture-screens.mjs   # pictures (needs ffmpeg on PATH; the report needs Microsoft Edge)
node scripts/capture-media.mjs     # films, as GIFs (needs ffmpeg on PATH)
node scripts/make-social-preview.mjs  # the repository's social preview card (needs ffmpeg and Edge)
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
<img src="docs/assets/banner-license.svg" alt="09 License: GPL-3.0, JMW Software and Jamware Records" width="880"/>

## License

**GPL-3.0:** see [LICENSE](LICENSE).

Copyright © 2026 **JMW Software** and **Jamware Records**. J-Master is
genuinely open source; copyleft keeps derivatives open, while all copyright
in the software, its design language, and the J-Master, JMW Software and
Jamware Records names and marks remains with the companies. The GPL covers
the code; it does not grant rights to the brand.

Third-party notice: MP3 encoding uses
[@breezystack/lamejs](https://www.npmjs.com/package/@breezystack/lamejs)
(LGPL-3.0). All other DSP, the sample-rate converter, the FLAC encoder, the
Ogg Opus muxer and the AIFF reader are original to this repository. The marks
of the services on the Loudness step come from [Simple
Icons](https://simpleicons.org) (CC0) and belong to their owners; J-Master
isn't made by or connected with any of them, nor with Suno, Udio or another
generator. UI set in the Jamware Records design language (Archivo and IBM Plex
Mono, bundled under the Open Font License).

<p align="center">
  <sub>JMW SOFTWARE · JAMWARE RECORDS · MUSIC, MANUFACTURED.</sub>
</p>
