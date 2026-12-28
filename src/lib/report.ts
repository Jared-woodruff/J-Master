// The master's spec sheet: one self-contained HTML page (no scripts, no
// network) saved beside an export. What was measured, what the chain did
// to get there, how each platform will play it, and the waveform and
// loudness lane of the file itself. Pure: a LastExport in, a string out.
import { PLATFORMS, eqBandActive, type AdvEqBand, type MacroValues } from '../audio/dsp/params';
import { riddenKeys, rideMoves, type RideKey, type RideLane } from '../audio/dsp/ride';
import { houseInText } from './house-sound';
import { RIDE_NAME, rideText } from './ride-view';
import { signedDb, signedPct } from './settings';
import type { LastExport } from '../state/store';

declare const __APP_VERSION__: string | undefined;

const esc = (t: string): string =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A figure as it is read, with a minus sign that is one. (Coordinates in the drawings keep the plain one.) */
const fig = (v: number, d = 1): string => v.toFixed(d).replace('-', '−');
const n1 = (v: number): string => (Number.isFinite(v) ? fig(v) : '--');
const signed = (v: number, d = 1): string => `${v >= 0 ? '+' : ''}${fig(v, d)}`;
const lufs = (v: number): string => (Number.isFinite(v) && v > -70 ? `${fig(v)} LUFS` : 'Under −70 LUFS');
const dbtp = (v: number): string => (Number.isFinite(v) && v > -150 ? `${fig(v, 2)} dBTP` : 'Silent');

function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function sizeText(bytes: number): string {
  return bytes >= 1 << 20 ? `${(bytes / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function hz(f: number): string {
  return f >= 1000 ? `${+(f / 1000).toFixed(f >= 10000 ? 1 : 2)} kHz` : `${Math.round(f)} Hz`;
}

const formatName = (f: string): string => (f === 'opus' ? 'Opus' : f.toUpperCase());

function formatText(s: LastExport['stats']): string {
  const rate = `${+(s.sampleRate / 1000).toFixed(1)} kHz`;
  if (s.format === 'mp3') return `MP3, ${s.mp3Kbps ?? 320} kbps, ${rate}`;
  if (s.format === 'opus') return `Opus, ${s.opusKbps ?? 192} kbps, ${rate}`;
  const depth = s.bitDepth === 32 ? '32-bit float' : `${s.bitDepth}-bit`;
  const dither = s.bitDepth === 16 ? `, ${s.dither === 'shaped' ? 'shaped' : 'plain'} dither` : '';
  return `${formatName(s.format)}, ${depth}, ${rate}${dither}`;
}

interface Check { label: string; value: string; flag: boolean }

function row(label: string, value: string, flag = false): string {
  return `<div class="row"><span class="k">${esc(label)}</span><span class="leader"></span>`
    + `<span class="v${flag ? ' flag' : ''}">${esc(value)}</span></div>`;
}

function waveSvg(wave: { mins: number[]; maxs: number[] }, ceilingLin: number): string {
  const n = Math.min(wave.mins.length, wave.maxs.length);
  if (n === 0) return '';
  const W = 896, H = 120, mid = H / 2;
  let d = '';
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * W;
    const y1 = mid - Math.max(-1, Math.min(1, wave.maxs[i])) * (mid - 2);
    const y2 = mid - Math.max(-1, Math.min(1, wave.mins[i])) * (mid - 2);
    d += `M${x.toFixed(1)} ${y1.toFixed(1)}V${Math.max(y2, y1 + 0.6).toFixed(1)}`;
  }
  const c = Math.min(1, ceilingLin) * (mid - 2);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Waveform of the master" preserveAspectRatio="none">`
    + `<line x1="0" x2="${W}" y1="${mid}" y2="${mid}" class="axis"/>`
    + `<path d="${d}" class="wave" stroke-width="${Math.max(0.6, (W / n) * 0.8).toFixed(2)}"/>`
    + `<line x1="0" x2="${W}" y1="${(mid - c).toFixed(1)}" y2="${(mid - c).toFixed(1)}" class="ceil"/>`
    + `<line x1="0" x2="${W}" y1="${(mid + c).toFixed(1)}" y2="${(mid + c).toFixed(1)}" class="ceil"/>`
    + `</svg>`;
}

function laneSvg(lane: number[], stepSec: number, targetLufs: number, durationSec: number): string {
  const vals = lane.filter((v) => Number.isFinite(v) && v > -70);
  if (vals.length < 2) return '';
  const W = 896, H = 96, padT = 6, padB = 16;
  const hi = Math.max(targetLufs + 4, Math.max(...vals) + 1);
  const lo = Math.max(-48, Math.min(targetLufs - 14, Math.min(...vals) - 1));
  const y = (v: number) => padT + (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (H - padT - padB);
  const total = Math.max(durationSec, lane.length * stepSec);
  let pts = '';
  let open = false;
  lane.forEach((v, i) => {
    if (!Number.isFinite(v) || v <= -70) { open = false; return; }
    const x = ((i * stepSec) / total) * W;   // each point is centred on its own time
    pts += `${open ? 'L' : 'M'}${x.toFixed(1)} ${y(v).toFixed(1)}`;
    open = true;
  });
  const ty = y(targetLufs).toFixed(1);
  let ticks = '';
  const every = total > 600 ? 120 : total > 240 ? 60 : 30;
  for (let t = every; t < total - every / 3; t += every) {
    const x = ((t / total) * W).toFixed(1);
    ticks += `<line x1="${x}" x2="${x}" y1="${H - padB}" y2="${H - padB + 4}" class="axis"/>`
      + `<text x="${x}" y="${H - 2}" text-anchor="middle">${clock(t)}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Short-term loudness of the master">`
    + `<line x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}" class="axis"/>${ticks}`
    + `<line x1="0" x2="${W}" y1="${ty}" y2="${ty}" class="target"/>`
    + `<text x="2" y="${(+ty - 4).toFixed(1)}" class="t-target">Target ${fig(targetLufs)}</text>`
    + `<path d="${pts}" class="lane"/>`
    + `<text x="${W - 2}" y="${padT + 8}" text-anchor="end">${fig(hi, 0)} LUFS</text>`
    + `<text x="${W - 2}" y="${H - padB - 4}" text-anchor="end">${fig(lo, 0)}</text>`
    + `</svg>`;
}

const MACROS: [keyof MacroValues, boolean][] = [
  ['tone', true], ['shape', true], ['air', false], ['smooth', false],
  ['character', false], ['density', false], ['impact', true], ['width', false],
];

/** The parts of the finished song, as they are called on their tab. */
const PART_NAME = { bass: 'Bass', drums: 'Drums', vocal: 'Vocals', air: 'Highs' } as const;
/** How a fade moves, as its tab says it. */
const FADE_NAME = { linear: 'straight', smooth: 'S-curve', exp: 'slow, then fast', log: 'fast, then slow' } as const;

function bandText(b: AdvEqBand): string {
  const type = { lowshelf: 'Low shelf', peak: 'Bell', highshelf: 'High shelf', highpass: 'High-pass', lowpass: 'Low-pass' }[b.type];
  const where = b.ch && b.ch !== 'stereo' ? `, ${b.ch === 'mid' ? 'centre' : 'sides'} only` : '';
  const gain = b.type === 'highpass' || b.type === 'lowpass' ? '' : `, ${signed(b.gainDb)} dB`;
  const q = b.type === 'peak' ? `, Q ${b.q.toFixed(2)}` : '';
  return `${type} at ${hz(b.freq)}${gain}${q}${where}`;
}

/** "10 ms (straight)", "4.0 s (S-curve)". */
const fadeText = (sec: number, curve: keyof typeof FADE_NAME): string =>
  `${sec < 1 ? `${Math.round(sec * 1000)} ms` : `${sec.toFixed(1)} s`} (${FADE_NAME[curve]})`;

/** A knob's ride in a line: how far it moves, and from when to when. */
function rideLineText(key: RideKey, lane: RideLane): string {
  let lo = 0, hi = 0, from = Infinity, to = 0;
  for (let i = 0; i < lane.length; i += 2) {
    lo = Math.min(lo, lane[i + 1]);
    hi = Math.max(hi, lane[i + 1]);
    if (Math.abs(lane[i + 1]) < 0.0005) continue;
    from = Math.min(from, lane[i]);
    to = Math.max(to, lane[i]);
  }
  const range = lo < 0 && hi > 0 ? `${rideText(key, lo)} to ${rideText(key, hi)}` : rideText(key, hi > 0 ? hi : lo);
  return `${range}, from ${clock(from)} to ${clock(to)}`;
}

export function buildReport(x: LastExport): string {
  const s = x.stats;
  const c = x.console;
  const target = s.targetLufs ?? c.targetLufs;
  const ceiling = s.ceilingDb ?? c.ceilingDb;
  const plr = s.plr ?? s.truePeakDb - s.integratedLufs;
  const lossy = s.format === 'mp3' || s.format === 'opus';
  const srcPlr = x.source.truePeakDb - x.source.lufs;

  // ── the verdict, one line per thing a mastering engineer would check ──
  const checks: Check[] = [];
  if (s.loudnessMeasured === false) {
    checks.push({ label: 'Loudness', value: 'Too quiet to measure, so it was left as it is', flag: true });
  } else if (s.targetReached === false) {
    checks.push({
      label: 'Loudness',
      value: `${lufs(s.integratedLufs)}, ${(target - s.integratedLufs).toFixed(1)} LU short of ${fig(target)}: the peak limit won’t let it get any louder`, flag: true,
    });
  } else {
    checks.push({ label: 'Loudness', value: `${lufs(s.integratedLufs)}, on the target of ${fig(target)}`, flag: false });
  }
  const over = s.truePeakDb - ceiling;
  checks.push(over > 0.05
    ? { label: 'True peak', value: `${dbtp(s.truePeakDb)}, ${over.toFixed(2)} dB over the peak limit of ${fig(ceiling)}`, flag: true }
    : { label: 'True peak', value: `${dbtp(s.truePeakDb)}, within the peak limit of ${fig(ceiling)}`, flag: false });
  if (lossy && s.codecPeakDb !== undefined) {
    const codecOver = s.codecPeakDb - ceiling;
    checks.push({
      label: `True peak as ${formatName(s.format)}`,
      value: codecOver > 0.2
        ? `${dbtp(s.codecPeakDb)}, ${codecOver.toFixed(1)} dB over the limit. A lower peak limit gives it room`
        : `${dbtp(s.codecPeakDb)}, within the limit too`,
      flag: codecOver > 0.2,
    });
  }
  checks.push({
    label: 'Limiter',
    value: s.limiterMaxGrDb > 0.05
      ? `Took off ${s.limiterMaxGrDb.toFixed(1)} dB at most${s.limiterMaxGrDb > 6 ? ', which is a lot' : ''}`
      : 'Had nothing to take off',
    flag: s.limiterMaxGrDb > 6,
  });
  if (c.clipMode !== 'off') {
    checks.push({
      label: `${c.clipMode === 'soft' ? 'Soft' : 'Hard'} clipping`,
      value: (s.clipMaxGrDb ?? 0) > 0.05 ? `Took ${(s.clipMaxGrDb ?? 0).toFixed(1)} dB off the tallest peak` : 'No peak reached it',
      flag: false,
    });
  }
  checks.push({
    label: 'Dynamics',
    value: `Peak to loudness ${plr.toFixed(1)} dB${s.lra !== undefined ? `, loudness range ${s.lra.toFixed(1)} LU` : ''}${plr < 7 ? ': very dense' : ''}`,
    flag: plr < 6,
  });
  const flagged = checks.filter((k) => k.flag).length;

  // ── what the chain did ──
  const chain: string[] = [];
  const presetLine = x.presetName
    ? `${x.presetName}${Math.abs(c.presetAmount - 1) > 0.005 ? ` at ${Math.round(c.presetAmount * 100)}%` : ''}`
    : 'Your own settings';
  chain.push(row('Style', presetLine));
  chain.push(row('Loudness and peak limit', `${fig(target)} LUFS, ${fig(ceiling)} dBTP`));
  chain.push(row('Gain into the limiter', `${signed(s.appliedGainDb)} dB`));
  chain.push(row('Clipping', { off: 'Off', soft: 'Soft', hard: 'Hard' }[c.clipMode]));
  const bands = c.advEq.filter((b) => eqBandActive(b));
  chain.push(row('Equaliser', bands.length === 0 ? 'Flat' : `${bands.length} band${bands.length > 1 ? 's' : ''}`));
  for (const b of bands) chain.push(row('', bandText(b)));
  const stems = (['bass', 'drums', 'vocal', 'air'] as const).filter((k) => Math.abs(c.stems[k]) >= 0.05);
  chain.push(row('Vocals, drums, bass', stems.length === 0 ? 'All at 0 dB' : stems.map((k) => `${PART_NAME[k]} ${signedDb(c.stems[k])}`).join(', ')));
  if (c.matchEqGains.some((g) => Math.abs(g) >= 0.05)) {
    chain.push(row('Match a song', `Matched to ${x.house ? houseInText(x.house) : 'a reference song'}`));
  }

  for (const k of riddenKeys(c.rides).filter((r) => rideMoves(c.rides[r]))) chain.push(row(`${RIDE_NAME[k]}, part by part`, rideLineText(k, c.rides[k]!)));

  const fixes: string[] = [];
  if (x.desk?.length) fixes.push(row('Stems and recordings', x.desk.join(', ')));
  if (x.repaired) fixes.push(row('Tempo', `Steadied at ${x.tempoBpm.toFixed(1)} BPM`));
  else if (x.tempoBpm > 0) fixes.push(row('Tempo', `${x.tempoBpm.toFixed(1)} BPM`));
  if (c.sourceFix !== 'none') {
    fixes.push(row('Stereo', c.sourceFix === 'flip' ? 'One side turned over' : `The ${c.sourceFix} side plays on both`));
  }
  if (c.bassMono) fixes.push(row('Bass', 'In the centre below 140 Hz'));
  if (Math.abs(c.balanceDb) >= 0.05) fixes.push(row('Left and right', `Moved ${Math.abs(c.balanceDb).toFixed(1)} dB to the ${c.balanceDb > 0 ? 'right' : 'left'}`));
  if (c.deshimmer > 0.005) fixes.push(row('Remove shimmer', `${Math.round(c.deshimmer * 100)}%`));
  if (c.airRestore > 0.005) fixes.push(row('Rebuild the top end', `${Math.round(c.airRestore * 100)}% above ${hz(c.airRestoreHz)}`));
  if (c.trimStartSec > 0 || c.trimEndSec > 0) {
    fixes.push(row('Start and end', `Kept ${clock(c.trimStartSec)} to ${c.trimEndSec > 0 ? clock(c.trimEndSec) : 'the end'} of ${clock(x.source.durationSec)}`));
  }
  if (c.fadeInSec > 0.0005) fixes.push(row('Fade in', fadeText(c.fadeInSec, c.fadeInCurve)));
  if (c.fadeOutSec > 0.0005) fixes.push(row('Fade out', fadeText(c.fadeOutSec, c.fadeOutCurve)));
  if (fixes.length === 0) fixes.push(row('Clean up', 'Nothing changed'));

  const macroCells = MACROS.map(([k, bipolar]) => {
    const v = c.macros[k];
    const text = k === 'width' ? `${Math.round(v * 100)}%` : bipolar ? signedPct(v) : `${Math.round(v * 100)}`;
    const neutral = k === 'width' ? Math.abs(v - 1) < 0.005 : Math.abs(v) < 0.005;
    return `<div class="cell${neutral ? ' idle' : ''}"><span class="spec">${RIDE_NAME[k]}</span><span class="num">${text}</span></div>`;
  }).join('');

  // ── delivery: what each platform's normalization does with it ──
  const delivery = PLATFORMS.map((p) => {
    const delta = s.integratedLufs - p.targetLufs;
    const level = !p.levels ? 'Plays it as loud as it is'
      : delta > 0.2 ? `Turns it down ${delta.toFixed(1)} dB`
      : delta < -0.2 ? `Plays it ${Math.abs(delta).toFixed(1)} dB under the rest`
      : 'Plays it as it is';
    const peakOver = s.truePeakDb > p.ceilingDb + 0.05;
    return row(`${p.name}, ${fig(p.targetLufs, 0)} LUFS`, `${level}${peakOver ? `. The peaks are over its ${fig(p.ceilingDb)} dBTP` : ''}`, peakOver);
  }).join('');

  const tags = ([
    ['Title', x.title], ['Artist', x.meta.artist], ['Album or single', x.meta.album], ['Year', x.meta.year],
    ['Genre', x.meta.genre], ['Catalogue number', x.meta.catalog],
  ] as const).filter(([, v]) => v).map(([k, v]) => row(k, v)).join('');

  const when = new Date(x.when);
  const date = Number.isNaN(when.getTime()) ? x.when : when.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const version = typeof __APP_VERSION__ === 'string' ? ` ${__APP_VERSION__}` : '';
  const srcSpec = `${x.source.bitDepth ? `${x.source.bitDepth}-bit, ` : ''}${+(x.source.sampleRate / 1000).toFixed(1)} kHz`;
  const wave = x.report ? waveSvg(x.report.wave, Math.pow(10, ceiling / 20)) : '';
  const lane = x.report ? laneSvg(x.report.lane, x.report.laneStepSec, target, s.durationSec) : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="J-Master${version}">
<title>${esc(x.title || x.fileName)} · Master report</title>
<style>
:root{--paper:#FBFAF7;--ink:#0D0E10;--mute:#6C6E72;--line:#D8D5CC;--signal:#FF4D00}
*{box-sizing:border-box}
html{background:var(--paper)}
body{margin:0;color:var(--ink);font:12px/1.5 "IBM Plex Mono",ui-monospace,"Cascadia Mono",Consolas,monospace}
.sheet{max-width:960px;margin:0 auto;padding:40px 32px 48px}
.spec{font-size:10px;letter-spacing:.04em;color:var(--mute)}
h1{margin:6px 0 2px;font:800 30px/1.08 "Archivo","Arial Black","Segoe UI Black","Helvetica Neue",sans-serif;font-stretch:125%;overflow-wrap:anywhere}
h2{margin:0;font:inherit;font-size:10px;letter-spacing:.04em}
header{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;padding-bottom:16px;border-bottom:1px solid var(--ink)}
header .right{text-align:right;white-space:nowrap}
.hero{display:grid;grid-template-columns:repeat(4,1fr);border-bottom:1px solid var(--line)}
.hero .cell{padding:16px 16px 14px 0;border-right:1px solid var(--line)}
.hero .cell+.cell{padding-left:16px}
.hero .cell:last-child{border-right:0}
.big{display:block;margin-top:2px;font:800 26px/1.15 "Archivo","Arial Black","Segoe UI Black","Helvetica Neue",sans-serif;font-stretch:125%}
.big small{font:500 11px "IBM Plex Mono",ui-monospace,Consolas,monospace;letter-spacing:.08em;color:var(--mute);margin-left:6px}
section{padding:18px 0 4px}
.head{display:flex;justify-content:space-between;align-items:baseline;padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid var(--line)}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:0 40px}
.row{display:flex;align-items:baseline;gap:8px;padding:2px 0}
.row .k{color:var(--mute);white-space:nowrap}
.row .leader{flex:1;min-width:16px;border-bottom:1px dotted var(--line);transform:translateY(-3px)}
.row .v{text-align:right;overflow-wrap:anywhere}
.flag{color:var(--signal)}
.check{display:flex;align-items:baseline;gap:10px;padding:3px 0}
.lamp{flex:none;width:8px;height:8px;border:1px solid var(--ink);background:var(--ink);transform:translateY(-1px)}
.lamp.on{border-color:var(--signal);background:var(--signal)}
.check .k{flex:none;width:150px;color:var(--mute)}
.macros{display:grid;grid-template-columns:repeat(8,1fr);border:1px solid var(--line);margin-bottom:10px}
.macros .cell{padding:8px 10px;border-right:1px solid var(--line)}
.macros .cell:last-child{border-right:0}
.macros .num{display:block;font-size:15px;font-weight:600}
.macros .idle .num{color:var(--mute);font-weight:400}
svg{display:block;width:100%;height:auto}
svg .axis{stroke:var(--line);stroke-width:1}
svg .wave{stroke:var(--ink);fill:none}
svg .ceil{stroke:var(--mute);stroke-width:1;stroke-dasharray:2 4}
svg .lane{stroke:var(--ink);stroke-width:1.4;fill:none;stroke-linejoin:round}
svg .target{stroke:var(--signal);stroke-width:1}
svg text{font:9px "IBM Plex Mono",ui-monospace,Consolas,monospace;fill:var(--mute);letter-spacing:.08em}
svg .t-target{fill:var(--signal)}
.plot{border:1px solid var(--line);padding:8px 8px 4px;margin-bottom:8px}
table{width:100%;border-collapse:collapse}
th,td{padding:4px 0;text-align:right;border-bottom:1px solid var(--line);font-weight:400}
th{font-size:10px;letter-spacing:.04em;color:var(--mute)}
th:first-child,td:first-child{text-align:left;color:var(--mute);width:22%}
th:nth-child(2),td:nth-child(2){width:22%}
th:nth-child(4),td:nth-child(4){width:14%}
table{table-layout:fixed}
td{overflow-wrap:anywhere}
footer{display:flex;justify-content:space-between;gap:16px;margin-top:22px;padding-top:12px;border-top:1px solid var(--ink)}
@media (max-width:720px){.cols{grid-template-columns:1fr}.hero{grid-template-columns:1fr 1fr}.hero .cell:nth-child(2){border-right:0}.macros{grid-template-columns:repeat(4,1fr)}header{flex-direction:column;align-items:flex-start}header .right{text-align:left}.check .k{width:110px}}
@media print{.sheet{padding:0}@page{margin:14mm}section{break-inside:avoid}}
</style>
</head>
<body>
<div class="sheet">
<header>
  <div>
    <div class="spec">J-Master report</div>
    <h1>${esc(x.title || x.fileName.replace(/\.[^.]+$/, ''))}</h1>
    <div class="spec">${esc(x.fileName)}</div>
  </div>
  <div class="right">
    <div class="spec">${esc(date)}</div>
    <div class="spec${flagged > 0 ? ' flag' : ''}">${flagged === 0 ? 'All checks passed' : `${flagged} to look at`}</div>
  </div>
</header>

<div class="hero">
  <div class="cell"><span class="spec">Loudness</span><span class="big">${n1(s.integratedLufs)}<small>LUFS</small></span></div>
  <div class="cell"><span class="spec">True peak</span><span class="big">${Number.isFinite(s.truePeakDb) ? fig(s.truePeakDb, 2) : '--'}<small>dBTP</small></span></div>
  <div class="cell"><span class="spec">Loudness range</span><span class="big">${s.lra !== undefined ? n1(s.lra) : '--'}<small>LU</small></span></div>
  <div class="cell"><span class="spec">Peak to loudness</span><span class="big">${n1(plr)}<small>dB</small></span></div>
</div>

<section>
  <div class="head"><h2>Checks</h2><span class="spec">Measured to EBU R128 and ITU-R BS.1770-4</span></div>
  ${checks.map((k) => `<div class="check"><span class="lamp${k.flag ? ' on' : ''}"></span><span class="k">${esc(k.label)}</span><span class="${k.flag ? 'flag' : ''}">${esc(k.value)}</span></div>`).join('\n  ')}
</section>
${wave || lane ? `
<section>
  <div class="head"><h2>The master</h2><span class="spec">${clock(s.durationSec)} long. The peaks, then the loudness</span></div>
  ${wave ? `<div class="plot">${wave}</div>` : ''}
  ${lane ? `<div class="plot">${lane}</div>` : ''}
</section>` : ''}

<section>
  <div class="head"><h2>Before and after</h2><span class="spec">${esc(x.sourceName)}</span></div>
  <table>
    <tr><th></th><th>Before</th><th>After</th><th>Change</th></tr>
    <tr><td>Loudness</td><td>${lufs(x.source.lufs)}</td><td>${lufs(s.integratedLufs)}</td><td>${x.source.lufs > -70 ? `${signed(s.integratedLufs - x.source.lufs)} LU` : ''}</td></tr>
    <tr><td>True peak</td><td>${dbtp(x.source.truePeakDb)}</td><td>${dbtp(s.truePeakDb)}</td><td>${x.source.truePeakDb > -150 ? `${signed(s.truePeakDb - x.source.truePeakDb)} dB` : ''}</td></tr>
    <tr><td>Loudness range</td><td>${n1(x.source.lra)} LU</td><td>${s.lra !== undefined ? `${n1(s.lra)} LU` : ''}</td><td>${s.lra !== undefined ? `${signed(s.lra - x.source.lra)} LU` : ''}</td></tr>
    <tr><td>Peak to loudness</td><td>${n1(srcPlr)} dB</td><td>${n1(plr)} dB</td><td>${x.source.lufs > -70 ? `${signed(plr - srcPlr)} dB` : ''}</td></tr>
    ${s.maxShortTerm !== undefined ? `<tr><td>Loudest 3 s</td><td></td><td>${lufs(s.maxShortTerm)}</td><td></td></tr>` : ''}
    ${s.maxMomentary !== undefined ? `<tr><td>Loudest 400 ms</td><td></td><td>${lufs(s.maxMomentary)}</td><td></td></tr>` : ''}
    <tr><td>Format</td><td>${esc(srcSpec)}</td><td>${esc(formatText(s))}</td><td></td></tr>
    <tr><td>Length</td><td>${clock(x.source.durationSec)}</td><td>${clock(s.durationSec)}</td><td>${sizeText(s.bytes)}</td></tr>
  </table>
</section>

<section>
  <div class="head"><h2>Settings</h2><span class="spec">How it got there</span></div>
  <div class="macros">${macroCells}</div>
  <div class="cols">
    <div>${chain.join('\n    ')}</div>
    <div>${fixes.join('\n    ')}</div>
  </div>
</section>

<section>
  <div class="head"><h2>Where it plays</h2><span class="spec">What each place does with a master at ${n1(s.integratedLufs)} LUFS</span></div>
  <div class="cols"><div>${PLATFORMS.length > 0 ? delivery : ''}</div>${tags ? `<div>${tags}</div>` : ''}</div>
</section>

<footer>
  <span class="spec">Made with J-Master${esc(version)} by JMW Software</span>
  <span class="spec">Measured on the samples in the file</span>
</footer>
</div>
</body>
</html>
`;
}
