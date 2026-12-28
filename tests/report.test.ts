// The master's spec sheet: one self-contained page that says what was measured.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport } from '../src/lib/report';
import { defaultAdvEq } from '../src/audio/dsp/params';
import { NO_CORRECTIONS, NEUTRAL_MACROS } from '../src/state/console';

function lastExport(over: Record<string, unknown> = {}, stats: Record<string, unknown> = {}): any {
  return {
    fileName: 'song - Master 48k24.wav', dir: 'C:\\out', title: 'Song <One> & "Two"', sourceName: 'song.wav',
    when: '2026-11-12T03:04:05.000Z',
    stats: {
      integratedLufs: -14.02, truePeakDb: -1.0, samplePeakDb: -1.3, appliedGainDb: 4.5, limiterMaxGrDb: 4.8,
      clipMaxGrDb: 0, loudnessMeasured: true, targetReached: true, targetLufs: -14, ceilingDb: -1,
      lra: 5.4, plr: 13.0, maxMomentary: -9.8, maxShortTerm: -11.2, durationSec: 78.5, sampleRate: 48000,
      bitDepth: 24, format: 'wav', bytes: 22_600_000, ...stats,
    },
    report: {
      wave: { mins: Array.from({ length: 400 }, (_, i) => -Math.abs(Math.sin(i / 20)) * 0.8), maxs: Array.from({ length: 400 }, (_, i) => Math.abs(Math.sin(i / 20)) * 0.8) },
      lane: Array.from({ length: 150 }, (_, i) => (i < 3 ? -80 : -14 + Math.sin(i / 9) * 2)), laneStepSec: 0.5,
    },
    console: {
      ...NO_CORRECTIONS, macros: { ...NEUTRAL_MACROS, tone: 0.2, width: 1.15 }, targetLufs: -14, ceilingDb: -1,
      presetId: 'rock', lastPresetId: 'rock', presetAmount: 0.75, platformId: 'spotify', clipMode: 'off',
      advEq: defaultAdvEq(), stems: { bass: 0, drums: 0, vocal: 0, air: 0 },
    },
    presetName: 'Rock',
    source: { lufs: -18.4, truePeakDb: -0.7, lra: 6.0, sampleRate: 44100, bitDepth: 16, durationSec: 78.5 },
    tempoBpm: 110.01, repaired: false,
    meta: { artist: 'Artist', album: 'Album', year: '2026', genre: 'Rock', catalog: 'JW-001', comment: '' },
    ...over,
  };
}

test('report: a whole page, with the figures that were measured', () => {
  const html = buildReport(lastExport());
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.trimEnd().endsWith('</html>'));
  for (const s of ['−14.0', '−1.00', 'Rock at 75%', 'All checks passed', 'on the target of −14.0', 'WAV, 24-bit, 48 kHz', 'Spotify, −14 LUFS', 'Plays it as it is', 'JW-001', '110.0 BPM']) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  // Two plots: the waveform and the loudness lane. Their figures have a minus sign that is one, their coordinates a plain one.
  assert.equal(html.match(/<svg /g)?.length, 2);
  assert.ok(html.includes('Target −14.0'));
  assert.ok(!/ (d|points|[xy][12]?)="[^"]*−/.test(html));
  // Nothing loads from anywhere, and nothing runs.
  assert.ok(!/<script|https?:\/\/|<link|@import|url\(/i.test(html));
});

test('report: names are escaped, never markup', () => {
  const html = buildReport(lastExport());
  assert.ok(html.includes('Song &lt;One&gt; &amp; &quot;Two&quot;'));
  assert.ok(!html.includes('<One>'));
});

test('report: what went wrong is said, and counted', () => {
  const short = buildReport(lastExport({}, { targetReached: false, integratedLufs: -10.8, targetLufs: -8 }));
  assert.ok(short.includes('2.8 LU short of −8.0'));
  assert.ok(short.includes('1 to look at'));
  const lossy = buildReport(lastExport({}, { format: 'mp3', mp3Kbps: 320, codecPeakDb: -0.4 }));
  assert.ok(lossy.includes('True peak as MP3'));
  assert.ok(lossy.includes('0.6 dB over the limit'));
  const quiet = buildReport(lastExport({}, { loudnessMeasured: false }));
  assert.ok(quiet.includes('Too quiet to measure'));
});

test('report: corrections and the chain are listed as they were', () => {
  const c = lastExport().console;
  const html = buildReport(lastExport({
    repaired: true,
    console: {
      ...c, clipMode: 'soft', bassMono: true, balanceDb: -1.2, sourceFix: 'flip', airRestore: 0.4, airRestoreHz: 16000,
      trimStartSec: 2, trimEndSec: 70, fadeInSec: 0.01, fadeOutSec: 4,
      advEq: c.advEq.map((b: any, i: number) => (i === 2 ? { ...b, gainDb: -2.5, ch: 'side' } : i === 0 ? { ...b, type: 'highpass', freq: 30 } : b)),
      stems: { bass: 1.5, drums: 0, vocal: -0.5, air: 0 },
    },
  }, { clipMaxGrDb: 3.1 }));
  for (const s of ['Steadied at 110.0 BPM', 'Soft clipping', '3.1 dB off the tallest peak', 'In the centre below 140 Hz', 'Moved 1.2 dB to the left',
    'One side turned over', '40% above 16 kHz', '0:02 to 1:10 of 1:19', '10 ms (', '4.0 s (', 'High-pass at 30 Hz', 'Bell at 800 Hz, −2.5 dB', 'sides only',
    'Bass +1.5 dB', 'Vocals −0.5 dB']) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
});

test('report: no plots without a render to draw, and still a page', () => {
  const html = buildReport(lastExport({ report: null }));
  assert.ok(!html.includes('<svg '));
  assert.ok(html.includes('Before and after'));
});
