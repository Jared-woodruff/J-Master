// Generates the demo track used for the README media: a 110 BPM synthwave
// cue of about 80 s in clean 8-bar sections (intro, drop, breakdown, drop,
// outro) with a deliberately wide stereo image, so the waveform, section
// markers, meters and vectorscope all have something to show.
// Deterministic: the same bytes on every run.
//
// This is not the test fixture. scripts/make-test-song.mjs stays the track
// the verification numbers in the README were measured on.
//
// --drift speeds the finished cue up after 0:20 (4.5% by the end, like a
// generated extension running away), for showing drift detection.
// --dull takes some of the top end off the second drop, as long generated
// songs lose theirs, for showing what Part by part suggests.
// --voice adds a singer. --stems writes the song's parts beside it, one file
// each and dry: the room they share is in the song alone, as something
// always is that a generator's stems leave out.
// --you writes a second voice by itself, for the made-up microphone that
// the film of recording over the song listens to.
//
// Usage: node scripts/make-demo-song.mjs [out.wav] [--drift] [--dull]
//        [--voice] [--stems <folder>] [--you <out.wav>]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const asked = { out: 'midnight-static.wav', drift: false, dull: false, voice: false, stems: null, you: null };
for (let i = 2, args = process.argv; i < args.length; i++) {
  if (args[i] === '--drift') asked.drift = true;
  else if (args[i] === '--dull') asked.dull = true;
  else if (args[i] === '--voice') asked.voice = true;
  else if (args[i] === '--stems') asked.stems = args[++i];
  else if (args[i] === '--you') asked.you = args[++i];
  else asked.out = args[i];
}

const SR = 44100;
const BPM = 110;
const BEAT = 60 / BPM;
const BAR = 4 * BEAT;
const BARS = 36;
const DUR = BARS * BAR + 0.25;
const N = Math.ceil(DUR * SR);

// The song's parts, each with its own mono reverb send. What is played goes
// into the one that is on.
const PARTS = new Map();
let L, R, SEND;
function part(name) {
  if (!PARTS.has(name)) PARTS.set(name, { l: new Float64Array(N), r: new Float64Array(N), send: new Float64Array(N) });
  ({ l: L, r: R, send: SEND } = PARTS.get(name));
}

// Arrangement, in bars.
const DROP1 = 8, BREAK = 16, DROP2 = 24, OUTRO = 32;
const inDrop = (bar) => (bar >= DROP1 && bar < BREAK) || (bar >= DROP2 && bar < OUTRO);
// The last two bars before each drop lift: hats come in, the filter opens.
const lifting = (bar) => (bar >= DROP1 - 2 && bar < DROP1) || (bar >= DROP2 - 2 && bar < DROP2);
// Half-beat stops on the quiet side of each change (before a drop, after
// one ends), with only the echoes and reverb sounding. Besides being the
// classic move, they pin every section change to its bar line.
const GAP = BEAT / 2;
const STOPS = [[DROP1 * BAR - GAP, DROP1 * BAR], [DROP2 * BAR - GAP, DROP2 * BAR],
  [BREAK * BAR, BREAK * BAR + GAP], [OUTRO * BAR, OUTRO * BAR + GAP]];
const END = BARS * BAR;
function play(t) {
  const ramp = 0.005;
  let g = Math.min(1, t / ramp, Math.max(0, (END - t) / BEAT));
  for (const [a, b] of STOPS) {
    if (t > a - ramp && t < b + ramp) g = Math.min(g, Math.max(0, (a - t) / ramp, (t - b) / ramp));
  }
  return g;
}
const stopped = (t) => STOPS.some(([a, b]) => t >= a && t < b);

let seed = 0x2545f491;
const rand = () => {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return ((seed >>> 0) / 4294967296) * 2 - 1;
};
const hz = (semisFromA4) => 440 * 2 ** (semisFromA4 / 12);

// Piecewise-linear automation over bars; `log` interpolates in log space.
function lane(points, log = false) {
  return (bar) => {
    if (bar <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [b1, v1] = points[i];
      if (bar <= b1) {
        const [b0, v0] = points[i - 1];
        const u = (bar - b0) / (b1 - b0);
        return log ? Math.exp(Math.log(v0) + u * (Math.log(v1) - Math.log(v0))) : v0 + u * (v1 - v0);
      }
    }
    return points[points.length - 1][1];
  };
}

// Zavalishin state-variable filter; stable under per-sample cutoff moves.
function svf() {
  let ic1 = 0, ic2 = 0;
  return (x, f, q, mode) => {
    const g = Math.tan((Math.PI * Math.min(f, SR * 0.45)) / SR);
    const k = 1 / q;
    const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
    const v3 = x - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    return mode === 'bp' ? v1 : mode === 'hp' ? x - k * v1 - v2 : v2;
  };
}

// Band-limited saw (polyBLEP) on a phase accumulator in cycles.
function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}
function saw() {
  let ph = rand() * 0.5 + 0.5;
  return (f) => {
    const dt = f / SR;
    ph += dt; if (ph >= 1) ph -= 1;
    return 2 * ph - 1 - blep(ph, dt);
  };
}

// Fm7, Dbmaj7, Abmaj7, Eb(add9): one chord per bar. Semitones from A4.
const CHORDS = [
  { root: -28, notes: [-16, -13, -9, -6] },
  { root: -32, notes: [-20, -16, -13, -9] },
  { root: -37, notes: [-13, -9, -6, -2] },
  { root: -30, notes: [-18, -14, -11, -4] },
];
const chordAt = (bar) => CHORDS[Math.floor(bar) % 4];

// Kick-driven pump for the drops.
const duck = (t, bar) => (inDrop(bar) ? 1 - 0.55 * Math.exp(-(t % BEAT) / 0.11) : 1);

// ── pads: three detuned saws per chord tone, spread across the field ──
part('Synth');
{
  const voices = [];
  for (let n = 0; n < 4; n++) {
    for (const [det, pan] of [[-0.09, -1], [0, 0.25 * (n % 2 ? 1 : -1)], [0.09, 1]]) {
      voices.push({ n, det, osc: saw(), gl: Math.sqrt((1 - pan) / 2), gr: Math.sqrt((1 + pan) / 2) });
    }
  }
  const fl = svf(), fr = svf();
  const cutoff = lane([[0, 600], [DROP1 - 2, 900], [DROP1, 3200], [DROP1 + 0.01, 5200], [BREAK, 5200], [BREAK + 0.01, 1300],
    [DROP2 - 2, 1500], [DROP2, 3400], [DROP2 + 0.01, 5600], [OUTRO, 5600], [OUTRO + 0.01, 2400], [BARS, 400]], true);
  const gain = lane([[0, 0.85], [DROP1, 0.9], [BREAK, 1], [DROP2, 0.9], [OUTRO, 0.9]]);
  for (let i = 0; i < N; i++) {
    const t = i / SR, bar = t / BAR;
    const ch = chordAt(Math.min(bar, BARS - 0.001));
    let l = 0, r = 0;
    for (const v of voices) {
      const s = v.osc(hz(ch.notes[v.n] + v.det));
      l += s * v.gl; r += s * v.gr;
    }
    const g = 0.045 * gain(bar) * duck(t, bar) * play(t);
    const c = cutoff(bar);
    const ol = fl(l, c, 0.8) * g, or = fr(r, c, 0.8) * g;
    L[i] += ol; R[i] += or;
    SEND[i] += (ol + or) * 0.35;
  }
}

// ── bass: sub everywhere, pumped saw eighths in the drops ─────────────
part('Bass');
{
  const osc = saw();
  const f = svf();
  let sub = 0;
  const OCT = [0, 12, 0, 0, 12, 0, 7, 0];
  const level = (t) => 0.8 * play(t);
  for (let i = 0; i < N; i++) {
    const t = i / SR, bar = t / BAR;
    if (bar >= BARS) break;
    const ch = chordAt(bar);
    const et = t % (BEAT / 2);
    const eighth = Math.floor(t / (BEAT / 2));
    sub += (2 * Math.PI * hz(ch.root)) / SR;
    let s = Math.sin(sub) * 0.55;
    const drv = osc(hz(ch.root + (inDrop(bar) ? OCT[eighth % 8] : 0)));
    if (inDrop(bar)) {
      const cut = 900 * (0.6 + 1.4 * Math.exp(-et / 0.06));
      s += f(drv, cut, 0.9) * 0.5 * Math.min(1, et / 0.004) * Math.exp(-et / 0.22);
    }
    const v = Math.tanh(s * 1.4) * 0.26 * duck(t, bar) * level(t);
    L[i] += v; R[i] += v;
  }
}

// ── arp: plucked saw/square through a ping-pong delay ─────────────────
part('Synth');
{
  const PATTERN = [0, 1, 2, 3, 2, 1, 3, 2];
  const osc = saw();
  const f = svf();
  let sq = 0;
  const dry = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR, bar = t / BAR;
    if (bar >= BARS) continue;
    const sixteenths = inDrop(bar);
    const step = sixteenths ? BEAT / 4 : BEAT / 2;
    const k = Math.floor(t / step);
    const st = t % step;
    const ch = chordAt(bar);
    const note = ch.notes[PATTERN[k % 8]] + 12 + (k % 16 >= 8 && sixteenths ? 12 : 0);
    const fq = hz(note);
    sq += fq / SR; if (sq >= 1) sq -= 1;
    const tone = osc(fq) * 0.6 + (sq < 0.5 ? 0.4 : -0.4);
    const env = Math.min(1, st / 0.003) * Math.exp(-st / (sixteenths ? 0.09 : 0.16));
    const level = sixteenths ? 0.55 : bar >= BREAK && bar < DROP2 ? 0.65 : 0.45;
    dry[i] = f(tone, 900 + 5200 * Math.exp(-st / 0.05), 1.1) * env * level * 0.2 * play(t);
  }
  const D = Math.round(0.75 * BEAT * SR);
  const dl = new Float64Array(D), dr = new Float64Array(D);
  let lp = 0;
  for (let i = 0; i < N; i++) {
    const j = i % D;
    const outL = dl[j], outR = dr[j];
    lp += 0.35 * (outR - lp);
    dl[j] = dry[i] + lp * 0.5;
    dr[j] = outL;
    L[i] += dry[i] * 0.8 + outL * 0.75;
    R[i] += dry[i] * 0.8 + outR * 0.75;
    SEND[i] += dry[i] * 0.6;
  }
}

// ── drums and effects ─────────────────────────────────────────────────
part('Drums');
function kick(t0, gain = 1) {
  let ph = 0;
  const i0 = Math.round(t0 * SR);
  for (let n = 0; n < 0.42 * SR && i0 + n < N; n++) {
    const t = n / SR;
    ph += (2 * Math.PI * (46 + 120 * Math.exp(-t * 32))) / SR;
    const v = Math.sin(ph) * Math.min(1, t / 0.0015) * Math.exp(-t / 0.17) * 0.74 * gain;
    L[i0 + n] += v; R[i0 + n] += v;
  }
}
function clap(t0, gain = 1, tail = 0.09) {
  const fl = svf(), fr = svf();
  const i0 = Math.round(t0 * SR);
  for (let n = 0; n < 0.35 * SR && i0 + n < N; n++) {
    const t = n / SR;
    let env = Math.exp(-t / tail) * 0.6;
    for (let k = 0; k < 3; k++) if (t >= k * 0.011) env += Math.exp(-(t - k * 0.011) / 0.005) * 0.5;
    const l = fl(rand(), 1400, 0.9, 'bp') * env * 0.5 * gain;
    const r = fr(rand(), 1400, 0.9, 'bp') * env * 0.5 * gain;
    L[i0 + n] += l; R[i0 + n] += r;
    SEND[i0 + n] += (l + r) * 0.8;
  }
}
function hat(t0, gain, pan, open = false) {
  const f = svf();
  const i0 = Math.round(t0 * SR);
  const dec = open ? 0.13 : 0.02;
  const gl = Math.sqrt((1 - pan) / 2), gr = Math.sqrt((1 + pan) / 2);
  for (let n = 0; n < dec * 6 * SR && i0 + n < N; n++) {
    const t = n / SR;
    const v = f(rand(), 7500, 0.7, 'hp') * Math.exp(-t / dec) * 0.07 * gain;
    L[i0 + n] += v * gl; R[i0 + n] += v * gr;
  }
}
function crash(t0, gain = 1) {
  const fl = svf(), fr = svf();
  const i0 = Math.round(t0 * SR);
  let ph = 0;
  for (let n = 0; n < 2.4 * SR && i0 + n < N; n++) {
    const t = n / SR;
    const env = Math.exp(-t / 0.7) * 0.16 * gain;
    L[i0 + n] += fl(rand(), 5000, 0.6, 'hp') * env;
    R[i0 + n] += fr(rand(), 5000, 0.6, 'hp') * env;
    ph += (2 * Math.PI * (34 + 30 * Math.exp(-t * 6))) / SR;
    const boom = Math.sin(ph) * Math.exp(-t / 0.55) * 0.4 * gain;
    L[i0 + n] += boom; R[i0 + n] += boom;
  }
}
for (let bar = 0; bar < BARS; bar++) {
  const b = (beat) => (bar * 4 + beat) * BEAT;
  if (inDrop(bar)) {
    for (let q = 0; q < 4; q++) kick(b(q));
    clap(b(1)); clap(b(3));
    for (let s = 0; s < 16; s++) {
      const accent = [1, 0.4, 0.65, 0.4][s % 4];
      hat(b(s / 4), accent, s % 2 ? 0.7 : -0.7);
    }
    for (let q = 0; q < 4; q++) hat(b(q + 0.5), 0.8, 0, true);
  }
  if (lifting(bar)) {
    const late = bar === DROP1 - 1 || bar === DROP2 - 1;
    for (let e = 0; e < 8; e++) {
      if (!stopped(b(e / 2 + 0.25))) hat(b(e / 2 + 0.25), late ? 0.55 : 0.35, e % 2 ? 0.6 : -0.6);
    }
  }
}
crash(DROP1 * BAR);
crash(DROP2 * BAR);

// ── a singer: a buzz with vibrato through the resonances of a mouth ───
// Eight bars, in beats: when, how long, the note, the vowel.
const LINE = [
  [0.5, 1, -9, 'a'], [1.5, 0.5, -6, 'e'], [2, 1.5, -9, 'o'], [4, 1.5, -13, 'a'], [5.5, 0.5, -16, 'e'], [6, 1.4, -13, 'o'],
  [8, 2, -9, 'a'], [10.5, 0.5, -11, 'i'], [11, 0.7, -13, 'e'], [12, 2.4, -11, 'o'], [14.5, 0.9, -14, 'u'],
  [16, 0.5, -9, 'a'], [16.5, 0.5, -6, 'e'], [17, 2, -4, 'a'], [20, 1, -4, 'i'], [21, 1, -6, 'e'], [22, 1.4, -9, 'a'],
  [24, 1.5, -6, 'o'], [25.5, 0.5, -9, 'e'], [26, 1.5, -9, 'a'], [28, 3, -11, 'o'],
];
// Each vowel's first resonances: Hz, how wide, how loud.
const VOWELS = {
  a: [[800, 80, 1], [1150, 90, 0.5], [2900, 140, 0.12], [3900, 180, 0.07]],
  e: [[430, 90, 0.62], [1900, 100, 0.3], [2600, 140, 0.16], [3500, 180, 0.08]],
  i: [[300, 90, 0.5], [2100, 100, 0.24], [2900, 140, 0.18], [3700, 180, 0.09]],
  o: [[450, 70, 1], [820, 80, 0.45], [2700, 140, 0.05], [3600, 180, 0.03]],
  u: [[340, 60, 1], [720, 80, 0.3], [2600, 140, 0.03], [3500, 180, 0.02]],
};
const SCALE = [-16, -14, -13, -11, -9, -8, -6, -4, -2, -1, 1];
function sing(bars, higher, put) {
  // (Dice of its own: the rest of the song must not hear whether anybody sings.)
  let s2 = 0x1f123bb5 + higher;
  const noise = () => { s2 ^= s2 << 13; s2 ^= s2 >>> 17; s2 ^= s2 << 5; return ((s2 >>> 0) / 4294967296) * 2 - 1; };
  const bank = [0, 1, 2, 3].map(() => svf()), breath = svf();
  let ph = 0, pitch = null, level = 0;
  for (const bar of bars) {
    for (const [beat, beats, semis, vowel] of LINE) {
      const from = Math.round((bar * 4 + beat) * BEAT * SR), n = Math.round(beats * BEAT * SR), tail = Math.round(0.16 * SR);
      const note = SCALE[SCALE.indexOf(semis) + higher];
      if (pitch === null || level < 0.01) pitch = note - 0.6;
      const loud = 0.75 + 0.25 * Math.sin(beat * 1.7 + bar);
      for (let i = 0; i < n + tail && from + i < N; i++) {
        const t = i / SR, next = LINE.some(([b]) => b * BEAT * SR === beat * BEAT * SR + n);
        if (i >= n && next) break;                       // the next note carries on from here
        pitch += (note - pitch) * 0.0009;
        // Every syllable starts on a consonant, comes up, and sinks as the breath goes.
        const breathed = loud * (0.5 + 0.5 * Math.exp(-t / 0.42)) * (1 - 0.75 * Math.exp(-t / 0.028));
        level += ((i < n ? breathed : 0) - level) * (i < n ? 0.0016 : 0.0006);
        const f = hz(pitch + 0.28 * Math.min(1, Math.max(0, t - 0.2) / 0.3) * Math.sin(2 * Math.PI * 5.4 * t));
        ph += f / SR; if (ph >= 1) ph -= 1;
        const buzz = 2 * ph - 1 - blep(ph, f / SR) + noise() * 0.05;
        let v = breath(noise(), 5200, 0.7, 'hp') * 0.012 * (1 + 3 * Math.exp(-t / 0.05));
        VOWELS[vowel].forEach(([hzOf, wide, g], k) => { v += bank[k](buzz, hzOf, hzOf / wide, 'bp') * g * 0.16; });
        put(from + i, v * level);
      }
    }
  }
}
if (asked.voice) {
  part('Vocals');
  sing([DROP1, BREAK, DROP2], 0, (i, v) => { v *= 0.86 * play(i / SR); L[i] += v; R[i] += v; SEND[i] += v * 0.7; });
}

// ── stereo reverb on the send (Freeverb topology, spread right channel) ──
for (const p of PARTS.values()) {
  p.dry = asked.stems ? [p.l.slice(), p.r.slice()] : [];
  const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
  const APS = [556, 441, 341, 225];
  const make = (spread) => ({
    combs: COMBS.map((n) => ({ buf: new Float64Array(n + spread), i: 0, store: 0 })),
    aps: APS.map((n) => ({ buf: new Float64Array(n + spread), i: 0 })),
  });
  const chans = [make(0), make(23)];
  const out = [p.l, p.r];
  for (let i = 0; i < N; i++) {
    const x = p.send[i] * 0.015;
    chans.forEach((c, ch) => {
      let y = 0;
      for (const cb of c.combs) {
        const o = cb.buf[cb.i];
        cb.store = o * 0.75 + cb.store * 0.25;
        cb.buf[cb.i] = x + cb.store * 0.86;
        cb.i = (cb.i + 1) % cb.buf.length;
        y += o;
      }
      for (const ap of c.aps) {
        const o = ap.buf[ap.i];
        ap.buf[ap.i] = y + o * 0.5;
        ap.i = (ap.i + 1) % ap.buf.length;
        y = o - y;
      }
      out[ch][i] += y * 0.55;
    });
  }
}

if (asked.dull) {
  const from = Math.round(DROP2 * BAR * SR), to = Math.round(OUTRO * BAR * SR), pole = 1 - Math.exp((-2 * Math.PI * 4500) / SR);
  for (const p of PARTS.values()) {
    for (const x of [p.l, p.r, ...p.dry]) {
      let low = 0, amount = 0;
      for (let i = 0; i < N; i++) {
        low += (x[i] - low) * pole;
        amount += ((i >= from && i < to ? 0.45 : 0) - amount) * 0.001;
        x[i] -= (x[i] - low) * amount;
      }
    }
  }
}

const mixL = new Float64Array(N), mixR = new Float64Array(N);
for (const p of PARTS.values()) for (let i = 0; i < N; i++) { mixL[i] += p.l[i]; mixR[i] += p.r[i]; }

// Optional drift: variable-speed playback, steady to 0:20 and then speeding
// up evenly to +4.5% at the end (tempo and pitch move together).
let outL = mixL, outR = mixR;
if (asked.drift) {
  const HOLD = 20 * SR;
  const rate = (x) => (x < HOLD ? 1 : 1 + (0.045 * (x - HOLD)) / (N - HOLD));
  const l = [], r = [];
  for (let x = 0; x + 1 < N; x += rate(x)) {
    const j = Math.floor(x), u = x - j;
    l.push(mixL[j] + (mixL[j + 1] - mixL[j]) * u);
    r.push(mixR[j] + (mixR[j + 1] - mixR[j]) * u);
  }
  outL = Float64Array.from(l);
  outR = Float64Array.from(r);
}
const M = outL.length;

// Normalize to -1 dBFS sample peak and write 16-bit PCM.
let peak = 0;
for (let i = 0; i < M; i++) peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
const norm = 10 ** (-1 / 20) / peak;
function wav(path, sides, gain) {
  const ch = sides.length, n = sides[0].length, size = n * ch * 2;
  const buf = Buffer.alloc(44 + size);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + size, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(ch, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * ch * 2, 28);
  buf.writeUInt16LE(ch * 2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(size, 40);
  let off = 44;
  for (let i = 0; i < n; i++) {
    for (const x of sides) { buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * gain * 32767))), off); off += 2; }
  }
  writeFileSync(path, buf);
}
wav(asked.out, [outL, outR], norm);
console.log(`wrote ${asked.out}: ${(M / SR).toFixed(1)} s stereo 44.1k/16 at ${BPM} BPM${asked.drift ? ', drifting to +4.5% from 0:20' : ''}`);

if (asked.stems) {
  if (asked.drift) throw new Error('the stems are the steady song’s: leave --drift out');
  mkdirSync(asked.stems, { recursive: true });
  for (const [name, p] of PARTS) wav(join(asked.stems, `${name}.wav`), p.dry, norm);
  console.log(`wrote its stems: ${[...PARTS.keys()].join(', ')}`);
}
if (asked.you) {
  // Eight bars of the higher voice, over and over: a microphone starts wherever it starts.
  const n = Math.round(8 * BAR * SR), x = new Float64Array(n);
  sing([0], 2, (i, v) => { if (i < n) x[i] += v; });
  wav(asked.you, [x], 0.5 / x.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9));
  console.log(`wrote ${asked.you}: a voice of its own`);
}
