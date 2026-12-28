// Generates the README banners in the Jamware Records design language:
// graphite plates, paper type, one signal orange, hairline structure,
// registration crosshairs, mono spec labels, and small looping figures.
//
// Type is set as vector paths from scripts/banner-glyphs.json (Archivo
// Expanded ExtraBold and IBM Plex Mono, the fonts the app ships), because
// GitHub serves repository SVGs under a content policy that blocks fonts.
// Motion is CSS only (no script, no SMIL) so that reduced-motion settings
// stop all of it; every element's resting style is its finished pose, which
// is the still frame shown when motion is off.
//
// Usage: node scripts/make-banners.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const OUT = 'docs/assets';
mkdirSync(OUT, { recursive: true });
const atlas = JSON.parse(readFileSync(new URL('./banner-glyphs.json', import.meta.url), 'utf8'));

const C = {
  g950: '#0D0E10', g900: '#17191C', g800: '#222528', g700: '#33373C', g600: '#4A4F55',
  g500: '#63696F', g400: '#878D93', g300: '#AFB3B8', paper: '#FBFAF7', signal: '#FF4D00',
  well: '#0A0B0D', hair: '#26292E', bar: '#3D4248', run: '#1F9D55', warn: '#E8A200',
};
const EASE = 'cubic-bezier(.2,0,0,1)';
const MINUS = '−';
const rnd = (i) => { const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
const f1 = (n) => (Math.round(n * 10) / 10).toString();
const num = (v, digits = 0) => (v < 0 ? MINUS : '') + Math.abs(v).toFixed(digits);

// ── type as paths ───────────────────────────────────────────────────────
const TOKENS = /[MLHVQCZ]|-?\d+/g;
function glyphPath(d, ox, oy, s) {
  let out = '';
  let cmd = '';
  let idx = 0;
  for (const t of d.match(TOKENS) ?? []) {
    if (/[MLHVQCZ]/.test(t)) { cmd = t; idx = 0; out += t; continue; }
    const v = Number(t);
    const n = cmd === 'H' ? ox + v * s
      : cmd === 'V' ? oy - v * s
      : idx % 2 === 0 ? ox + v * s : oy - v * s;
    idx++;
    out += (/[MLHVQCZ]$/.test(out) ? '' : ' ') + f1(n);
  }
  return out;
}

function measure(key, str, size, tracking) {
  const f = atlas[key];
  const s = size / f.upm;
  const chars = Array.from(str);
  const xs = [];
  let x = 0;
  chars.forEach((ch, i) => {
    xs.push(x);
    const g = f.glyphs[ch] ?? f.glyphs['?'];
    let adv = g.adv;
    if (f.kern && i + 1 < chars.length) adv += f.kern[ch + chars[i + 1]] ?? 0;
    x += adv * s + (i + 1 < chars.length ? tracking * size : 0);
  });
  return { chars, xs, width: x, s };
}

/**
 * Sets `str` with its baseline at (x, y). Options: tracking (em), anchor,
 * fill, cls, maxWidth (shrinks to fit), perGlyph (one path per glyph, for
 * staggered entrances, with delay0 and stagger in ms).
 */
function type(key, str, x, y, size, o = {}) {
  const tracking = o.tracking ?? 0;
  let sz = size;
  let m = measure(key, str, sz, tracking);
  if (o.maxWidth && m.width > o.maxWidth) {
    sz = (size * o.maxWidth) / m.width;
    m = measure(key, str, sz, tracking);
  }
  const x0 = o.anchor === 'end' ? x - m.width : o.anchor === 'middle' ? x - m.width / 2 : x;
  const f = atlas[key];
  const g = (ch, i) => glyphPath((f.glyphs[ch] ?? f.glyphs['?']).d, x0 + m.xs[i], y, m.s);
  const cls = o.cls ? ` class="${o.cls}"` : '';
  const fill = (ch, i) => ` fill="${o.fills?.[i] ?? o.fill ?? C.paper}"`;
  if (o.perGlyph) {
    const svg = m.chars.map((ch, i) => (ch === ' ' ? '' :
      `<path${cls}${fill(ch, i)} style="animation-delay:${(o.delay0 ?? 0) + i * (o.stagger ?? 45)}ms" d="${g(ch, i)}"/>`)).join('');
    return { svg, width: m.width, x0, size: sz };
  }
  const d = m.chars.map((ch, i) => (ch === ' ' ? '' : g(ch, i))).join('');
  return { svg: `<path${cls}${fill()} d="${d}"/>`, width: m.width, x0, size: sz };
}

const crosshair = (x, y) => `<path d="M${x - 5} ${y}h10M${x} ${y - 5}v10" stroke="${C.g500}" stroke-width="1"/>`;
const plate = (w, h) =>
  `<rect width="${w}" height="${h}" fill="${C.g950}"/>`
  + `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" fill="none" stroke="${C.hair}"/>`;

function svgDoc(w, h, label, css, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">
<title>${label}</title>
<style>${css}
@media (prefers-reduced-motion: reduce){*{animation:none!important}}</style>
${body}
</svg>
`;
}

// The Jamware mark: platter and grooves under fixed registration ticks,
// with the label (signal arc and spindle) turning.
function mark(cx, cy, s) {
  const r = 21 * s;
  const a0 = -1.2, a1 = -0.35;
  return {
    svg: `<circle cx="${cx}" cy="${cy}" r="${24 * s}" stroke="${C.paper}" stroke-width="${3 * s}" fill="none"/>
<circle cx="${cx}" cy="${cy}" r="${18 * s}" stroke="${C.paper}" stroke-width="${1.5 * s}" fill="none"/>
<circle cx="${cx}" cy="${cy}" r="${13 * s}" stroke="${C.paper}" stroke-width="${1.5 * s}" fill="none"/>
<path d="M${cx} ${cy - 31 * s}v${4 * s}M${cx} ${cy + 27 * s}v${4 * s}M${cx - 31 * s} ${cy}h${4 * s}M${cx + 27 * s} ${cy}h${4 * s}" stroke="${C.paper}" stroke-width="${2 * s}"/>
<g class="spin">
<path d="M${f1(cx + r * Math.cos(a0))} ${f1(cy + r * Math.sin(a0))}A${f1(r)} ${f1(r)} 0 0 1 ${f1(cx + r * Math.cos(a1))} ${f1(cy + r * Math.sin(a1))}" stroke="${C.signal}" stroke-width="${1.5 * s}" fill="none"/>
<rect x="${cx - 4 * s}" y="${cy - 4 * s}" width="${8 * s}" height="${8 * s}" fill="${C.signal}"/>
</g>`,
    css: `.spin{transform-origin:${cx}px ${cy}px;animation:spin 14s linear infinite}
@keyframes spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}`,
  };
}

// ── hero ────────────────────────────────────────────────────────────────
function hero() {
  const W = 880, H = 300;
  const L = 28, R = W - 28;
  // A song's shape: intro, build, peak, breakdown, peak, outro.
  const envAt = (p) =>
    p < 0.14 ? 0.3 : p < 0.24 ? 0.3 + ((p - 0.14) / 0.1) * 0.5 : p < 0.52 ? 0.92
      : p < 0.64 ? 0.4 : p < 0.9 ? 0.95 : 0.95 - ((p - 0.9) / 0.1) * 0.85;
  const n = Math.floor((R - L) / 4);
  const cy = 244, amp = 24;
  let bars = '';
  for (let i = 0; i < n; i++) {
    const p = i / n;
    const a = envAt(p) * (0.66 + 0.34 * rnd(i)) + (i % 8 === 0 ? 0.08 : 0);
    const h = Math.max(1.5, Math.min(1, a) * amp * 2);
    bars += `<rect x="${L + i * 4}" y="${f1(cy - h / 2)}" width="2" height="${f1(h)}"/>`;
  }
  const sections = [[0, 'INTRO'], [0.24, 'LOUD'], [0.52, 'MEDIUM'], [0.64, 'LOUD'], [0.9, 'OUTRO']];
  const markers = sections.map(([p, label]) => {
    const x = L + p * (R - L);
    return (p > 0 ? `<rect x="${f1(x)}" y="210" width="1" height="64" fill="${C.signal}" opacity=".55"/>` : '')
      + type('mono', label, x + 4, 218, 8, { tracking: 0.12, fill: p > 0 ? C.g400 : C.g500 }).svg;
  }).join('');
  const times = [['0:00', L, 'start'], ['1:04', (L + R) / 2, 'middle'], ['2:08', R, 'end']]
    .map(([t, x, a]) => type('mono', t, x, 290, 9, { anchor: a, fill: C.g500, tracking: 0.05 }).svg).join('');

  // The hyphen in signal orange, the way the app marks its accent.
  const word = type('display', 'J-MASTER', 176, 142, 64, {
    tracking: 0.02, perGlyph: true, cls: 'rise', stagger: 55, fills: { 1: C.signal },
  });

  // This moment, the last three seconds, the song so far, and the peaks.
  const meterRows = [['NOW', 0.62, 0.84, 1.1, -0.2], ['3 S', 0.66, 0.8, 1.7, -0.9], ['ALL', 0.73, 0.76, 2.4, -0.3], ['PEAK', 0.7, 0.9, 0.8, -0.5]];
  const mx = 752, mw = 100;
  const meters = meterRows.map(([label, lo, hi, dur, delay], k) => {
    const y = 96 + k * 22;
    return type('mono', label, 722, y + 7, 9, { fill: C.g400, tracking: 0.1 }).svg
      + `<rect x="${mx}" y="${y}" width="${mw}" height="8" fill="${C.g800}"/>`
      + `<rect class="meter" x="${mx}" y="${y}" width="${mw}" height="8" fill="${C.signal}" style="--lo:${lo};--hi:${hi};animation-duration:${dur}s;animation-delay:${delay}s"/>`;
  }).join('')
    + `<rect x="${mx + mw * 0.8}" y="92" width="1" height="54" fill="${C.paper}" opacity=".75"/>`
    + type('mono', 'LOUDNESS', 722, 84, 8, { fill: C.g500, tracking: 0.18 }).svg
    + type('mono', num(-14, 1), R, 84, 8, { anchor: 'end', fill: C.g400, tracking: 0.1 }).svg;

  const m = mark(100, 128, 1.9);
  const css = `${m.css}
.rise{animation:rise .8s ${EASE} both}
@keyframes rise{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}
.fade{animation:fade .9s ${EASE} .55s both}
.fade2{animation:fade .9s ${EASE} .8s both}
@keyframes fade{from{opacity:0}to{opacity:1}}
.meter{transform-box:fill-box;transform-origin:0 50%;transform:scaleX(var(--lo));animation:meter 1s ease-in-out infinite alternate}
@keyframes meter{from{transform:scaleX(var(--lo))}to{transform:scaleX(var(--hi))}}
.played{clip-path:inset(0 38% 0 0);animation:sweep 10s linear infinite}
@keyframes sweep{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}
.head{transform:translateX(${f1(0.62 * (R - L))}px);animation:head 10s linear infinite}
@keyframes head{from{transform:translateX(0)}to{transform:translateX(${R - L}px)}}`;

  const body = `${plate(W, H)}
<defs><pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="1" height="1" fill="#1A1C20"/></pattern></defs>
<rect x="1" y="40" width="${W - 2}" height="${H - 41}" fill="url(#dots)"/>
${type('mono', 'JMW SOFTWARE · JAMWARE RECORDS', L, 25, 9.5, { tracking: 0.18, fill: C.g400 }).svg}
${type('mono', 'WIN X64 · ARM64 · BS.1770-4', R, 25, 9.5, { tracking: 0.18, fill: C.g400, anchor: 'end' }).svg}
<rect x="${L}" y="36" width="${R - L}" height="1" fill="${C.hair}"/>
${m.svg}
${word.svg}
<g class="fade">${type('monoMedium', 'MASTERING CONSOLE FOR THE AI MUSIC ERA', 179, 172, 12.5, { tracking: 0.2, fill: C.signal }).svg}</g>
<g class="fade2">${type('mono', 'MUSIC, MANUFACTURED.', 179, 194, 10, { tracking: 0.2, fill: C.g400 }).svg}</g>
${meters}
<g fill="${C.bar}">${bars}</g>
<g class="played" fill="${C.signal}">${bars}</g>
${markers}
<g class="head"><rect x="${L - 0.5}" y="210" width="1.5" height="66" fill="${C.paper}"/><rect x="${L - 3.5}" y="207" width="7.5" height="7.5" fill="${C.paper}"/></g>
${times}
${crosshair(10, 10)}${crosshair(W - 10, 10)}${crosshair(10, H - 10)}${crosshair(W - 10, H - 10)}`;
  return svgDoc(W, H, 'J-Master: mastering console for the AI music era', css, body);
}

// ── section banners ─────────────────────────────────────────────────────
const W = 880, H = 116;
const WELL = { x: 596, y: 22, w: 256, h: 72 };

function section({ id, n, fig = n, kicker, title, spec, motif }) {
  const t = type('display', title.replace(/\.$/, ''), 28, 76, 34, { tracking: 0.01, maxWidth: 520 });
  const dot = type('display', '.', 28 + t.width + 1, 76, t.size, { fill: C.signal });
  const m = motif(WELL.x, WELL.y, WELL.w, WELL.h);
  const css = `.in{animation:in .7s ${EASE} both}
@keyframes in{from{opacity:0;transform:translateX(-10px)}to{opacity:1;transform:translateX(0)}}
${m.css}`;
  const body = `${plate(W, H)}
<rect x="28" y="0" width="34" height="3" fill="${C.signal}"/>
${type('monoMedium', n, 28, 30, 10.5, { tracking: 0.12, fill: C.signal }).svg}
${type('mono', kicker, 52, 30, 10.5, { tracking: 0.22, fill: C.g400 }).svg}
<g class="in">${t.svg}${dot.svg}</g>
${type('mono', spec, 28, 98, 9.5, { tracking: 0.16, fill: C.g400, maxWidth: 548 }).svg}
<clipPath id="well-${id}"><rect x="${WELL.x}" y="${WELL.y}" width="${WELL.w}" height="${WELL.h}"/></clipPath>
<rect x="${WELL.x}" y="${WELL.y}" width="${WELL.w}" height="${WELL.h}" fill="${C.well}" stroke="${C.hair}"/>
<g clip-path="url(#well-${id})">${m.svg}</g>
${type('mono', `FIG. ${fig}`, WELL.x, WELL.y + WELL.h + 12, 7.5, { tracking: 0.2, fill: C.g500 }).svg}
${type('mono', m.caption, WELL.x + WELL.w, WELL.y + WELL.h + 12, 7.5, { tracking: 0.2, fill: C.g500, anchor: 'end' }).svg}
${crosshair(10, H - 10)}${crosshair(W - 10, H - 10)}`;
  const label = `${title.replace(/\.$/, '')}: ${spec.toLowerCase()}`;
  writeFileSync(`${OUT}/banner-${id}.svg`, svgDoc(W, H, label, css, body));
}

/** A small tick, its box `s` wide with the top left corner at (x, y). */
const tick = (x, y, s, colour) =>
  `<path d="M${f1(x)} ${f1(y + s * 0.55)}l${f1(s * 0.36)} ${f1(s * 0.36)}l${f1(s * 0.64)} ${f1(-s * 0.76)}" fill="none" stroke="${colour}" stroke-width="1.5"/>`;

// FIG: a file drops in, one press, and the song is mastered. What was done
// to it stands beside it.
function motifOpen(x, y, w, h) {
  const fx = x + 10, fy = y + 10, fw = 128, fh = h - 20, mid = fy + fh / 2;
  const n = 29;
  let was = '', now = '';
  for (let i = 0; i < n; i++) {
    const p = i / (n - 1);
    const song = p < 0.1 || p > 0.92 ? 0.12 : p < 0.3 ? 0.4 : p < 0.55 ? 0.8 : p < 0.7 ? 0.45 : 0.85;
    const a = song * (0.6 + 0.4 * rnd(i + 7));
    const bx = f1(fx + 7 + i * 4), low = 2 + a * 20, high = 2 + a * 44;
    was += `<rect x="${bx}" y="${f1(mid - low / 2)}" width="2.2" height="${f1(low)}"/>`;
    now += `<rect x="${bx}" y="${f1(mid - high / 2)}" width="2.2" height="${f1(high)}"/>`;
  }
  const tx = fx + fw / 2 - 11, ty = mid - 14;
  const bx = x + 150, bw = w - 160;
  const done = ['SILENCE CUT', 'CENTRED', '5.5 DB LOUDER'].map((label, k) =>
    `<g class="did d${k}">${tick(bx, y + 34.5 + k * 11, 6.5, C.signal)}${type('mono', label, bx + 12, y + 40.5 + k * 11, 7, { fill: C.g300, tracking: 0.08 }).svg}</g>`).join('');
  return {
    caption: 'DROP · PRESS · MASTERED',
    svg: `<rect class="df" x="${fx}" y="${fy}" width="${fw}" height="${fh}" fill="none" stroke="${C.g600}" stroke-dasharray="3 3"/>
<g class="was" fill="${C.g500}">${was}</g>
<g class="now" fill="${C.signal}"><rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" fill="none"/>${now}</g>
<g class="tile">
<path d="M${tx} ${ty}h15l7 7v21h-22z" fill="${C.g800}" stroke="${C.g400}"/>
<path d="M${tx + 15} ${ty}v7h7" fill="none" stroke="${C.g400}"/>
${type('monoMedium', 'WAV', tx + 11, ty + 22, 6.5, { anchor: 'middle', tracking: 0.05 }).svg}
</g>
<rect class="go" x="${bx}" y="${y + 10}" width="${bw}" height="17" fill="${C.signal}"/>
${type('monoMedium', 'MASTER IT FOR ME', bx + bw / 2, y + 21.2, 7, { anchor: 'middle', fill: C.g950, tracking: 0.08 }).svg}
${done}`,
    css: `.df{animation:df 8s infinite}
@keyframes df{0%,10%{stroke:${C.g600}}13%,24%{stroke:${C.signal}}30%,100%{stroke:${C.g600}}}
.tile{opacity:0;animation:tile 8s ${EASE} infinite}
@keyframes tile{0%{opacity:0;transform:translateY(-38px)}5%{opacity:1;transform:translateY(-30px)}14%{opacity:1;transform:translateY(0)}20%,100%{opacity:0;transform:translateY(2px)}}
.was{transform-box:fill-box;transform-origin:50% 50%;animation:was 8s ${EASE} infinite}
@keyframes was{0%,16%{opacity:0;transform:scaleY(0)}25%,94%{opacity:1;transform:scaleY(1)}100%{opacity:0;transform:scaleY(1)}}
.go{animation:go 8s infinite}
@keyframes go{0%,34%{fill:${C.signal}}36%,38%{fill:${C.paper}}43%,100%{fill:${C.signal}}}
.now{animation:now 8s linear infinite}
@keyframes now{0%,39%{opacity:1;clip-path:inset(0 100% 0 0)}54%,94%{opacity:1;clip-path:inset(0 0 0 0)}100%{opacity:0;clip-path:inset(0 0 0 0)}}
${[0, 1, 2].map((k) => `.d${k}{animation:d${k} 8s infinite}
@keyframes d${k}{0%,${54 + k * 5}%{opacity:0}${57 + k * 5}%,94%{opacity:1}100%{opacity:0}}`).join('\n')}`,
  };
}

// FIG: the song is looked through, what is wrong with it is marked, and
// one press puts it right: the silence at both ends goes, the flicker too.
function motifCleanUp(x, y, w, h) {
  const L = x + 10, R = x + w - 10, span = R - L, top = y + 24, foot = y + h - 9, mid = (top + foot) / 2;
  const SCAN = 44, FIX = 60;
  const ends = [0.13, 0.86], flicker = [0.52, 0.68];
  const n = 59;
  let bars = '';
  for (let i = 0; i < n; i++) {
    const p = i / (n - 1);
    const inside = p > ends[0] && p < ends[1];
    const e = !inside ? 0 : p < 0.3 ? 0.45 : p < 0.7 ? 0.95 : 0.6;
    const bh = inside ? 3 + e * (0.6 + 0.4 * rnd(i + 31)) * (foot - top - 4) : 1;
    bars += `<rect x="${f1(L + p * (span - 2))}" y="${f1(mid - bh / 2)}" width="2" height="${f1(bh)}"/>`;
  }
  const marks = [[0, ends[0]], flicker, [ends[1], 1]];
  let css = '';
  const washes = marks.map(([a, b], k) => {
    const seen = f1(((a + b) / 2) * SCAN);
    css += `.w${k}{opacity:0;animation:w${k} 8s infinite}
@keyframes w${k}{0%,${seen}%{opacity:0}${f1(+seen + 2)}%,${FIX}%{opacity:1}${FIX + 4}%,100%{opacity:0}}
`;
    return `<rect class="w${k}" x="${f1(L + a * span)}" y="${top}" width="${f1((b - a) * span)}" height="${foot - top}" fill="${C.warn}" fill-opacity=".34"/>`;
  }).join('');
  const cut = [[0, ends[0]], [ends[1], 1]].map(([a, b]) => {
    let lines = '';
    for (let q = L + a * span; q < L + b * span - 1; q += 6) lines += `M${f1(q)} ${foot}L${f1(Math.min(q + 12, L + b * span))} ${top}`;
    return lines;
  }).join('');
  return {
    caption: 'LISTEN · FIND · FIX ALL',
    svg: `<g fill="${C.g400}">${bars}</g>${washes}
<g class="cut"><path d="${cut}" stroke="${C.g600}" fill="none"/><path d="M${f1(L + ends[0] * span)} ${top - 3}v${foot - top + 6}M${f1(L + ends[1] * span)} ${top - 3}v${foot - top + 6}" stroke="${C.paper}" stroke-width="1.5"/></g>
<rect class="scan" x="${L}" y="${top - 4}" width="1.5" height="${foot - top + 8}" fill="${C.paper}"/>
<g class="found">${type('monoMedium', '3 PROBLEMS TO FIX', L, y + 15, 8, { fill: C.warn, tracking: 0.08 }).svg}</g>
<g class="fixed">${tick(L, y + 8, 7.5, C.signal)}${type('monoMedium', '3 PROBLEMS FIXED', L + 13, y + 15, 8, { tracking: 0.08 }).svg}</g>`,
    css: `${css}.cut{animation:cut 8s infinite}
@keyframes cut{0%,${FIX}%{opacity:0}${FIX + 4}%,95%{opacity:1}100%{opacity:0}}
.scan{opacity:0;animation:scan 8s linear infinite}
@keyframes scan{0%{opacity:1;transform:translateX(0)}${SCAN}%{opacity:1;transform:translateX(${f1(span - 1.5)}px)}${SCAN + 2}%,100%{opacity:0;transform:translateX(${f1(span - 1.5)}px)}}
.found{opacity:0;animation:found 8s infinite}
@keyframes found{0%,${SCAN}%{opacity:0}${SCAN + 2}%,${FIX}%{opacity:1}${FIX + 1}%,100%{opacity:0}}
.fixed{animation:fixed 8s infinite}
@keyframes fixed{0%,${FIX + 1}%{opacity:0}${FIX + 4}%,95%{opacity:1}100%{opacity:0}}`,
  };
}

// FIG: three of the sliders, each with a word at both ends. The colour
// goes from where a slider rests to where the hand has it.
function motifSliders(x, y, w, h) {
  const rows = [
    { name: 'TONE', ends: ['WARM', 'BRIGHT'], at: [-0.55, 0.35, 0.7, -0.2, -0.55] },
    { name: 'IMPACT', ends: ['SOFT', 'PUNCHY'], at: [0.6, 0.15, -0.35, 0.75, 0.6] },
    { name: 'WIDTH', ends: ['NARROW', 'WIDE'], at: [0.4, 0.8, 0.1, 0.55, 0.4] },
  ];
  const L = x + 92, R = x + w - 52, half = (R - L) / 2, rest = L + half;
  const stops = [0, 25, 50, 75, 100];
  let svg = '', css = '';
  rows.forEach((r, i) => {
    const cy = y + h / 2 + (i - 1) * 20;
    svg += `${type('monoMedium', r.name, x + 12, cy + 2.6, 7.5, { tracking: 0.08 }).svg}
${type('mono', r.ends[0], L - 7, cy + 2.4, 6.5, { anchor: 'end', fill: C.g400, tracking: 0.06 }).svg}
<rect x="${L}" y="${cy - 1.5}" width="${R - L}" height="3" fill="${C.g700}"/>
<rect class="sf${i}" x="${rest}" y="${cy - 1.5}" width="${half}" height="3" fill="${C.signal}"/>
<rect x="${rest - 0.5}" y="${cy - 4}" width="1" height="8" fill="${C.g500}"/>
<rect class="sg${i}" x="${rest - 2.5}" y="${cy - 6.5}" width="5" height="13" fill="${C.paper}"/>
${type('mono', r.ends[1], R + 7, cy + 2.4, 6.5, { fill: C.g400, tracking: 0.06 }).svg}`;
    css += `.sf${i}{transform-origin:${rest}px 0;transform:scaleX(${r.at[0]});animation:sf${i} 8s ${EASE} infinite}
@keyframes sf${i}{${stops.map((s, j) => `${s}%{transform:scaleX(${r.at[j]})}`).join('')}}
.sg${i}{transform:translateX(${f1(r.at[0] * half)}px);animation:sg${i} 8s ${EASE} infinite}
@keyframes sg${i}{${stops.map((s, j) => `${s}%{transform:translateX(${f1(r.at[j] * half)}px)}`).join('')}}
`;
  });
  return { caption: '30 STYLES · 9 SLIDERS', svg, css };
}

// FIG: a hand on the volume while the song plays, and its moves are written
// into the song; under it lie the stems, and what you sing over them.
function motifYours(x, y, w, h) {
  const names = x + 10, L = x + 46, R = x + w - 44, span = R - L;
  const fx = x + w - 21, mid = y + 20, reach = 11;
  const PASS = 74; // % of the loop the pass takes
  // Down for the way in, up for the peak, and back.
  const moves = [[0, 0], [0.1, 0], [0.22, -0.95], [0.46, -0.95], [0.56, 0.85], [0.8, 0.85], [0.92, 0], [1, 0]];
  const ride = (p) => {
    const k = Math.max(1, moves.findIndex(([q]) => q >= p));
    const [[a, from], [b, to]] = [moves[k - 1], moves[k]];
    const t = (p - a) / (b - a);
    return from + (to - from) * t * t * (3 - 2 * t);
  };
  const steps = 48;
  const line = Array.from({ length: steps + 1 }, (_, i) => `${i ? 'L' : 'M'}${f1(L + (i / steps) * span)} ${f1(mid - reach * ride(i / steps))}`).join('');
  const lane = (cy, amp, on) => {
    let bars = '';
    for (let i = 0; i < span / 3; i++) {
      const a = on(i / (span / 3), i);
      if (a > 0) bars += `<rect x="${f1(L + i * 3)}" y="${f1(cy - amp * a)}" width="1.8" height="${f1(2 * amp * a)}"/>`;
    }
    return bars;
  };
  const drums = lane(y + 39, 4, (_p, i) => (i % 4 === 0 ? 1 : i % 4 === 1 ? 0.45 : 0.15));
  const bass = lane(y + 48, 3, (_p, i) => 0.6 + 0.3 * rnd(i + 3));
  // Four phrases, with a breath between them.
  const you = lane(y + 61.5, 6.5, (p, i) => {
    const q = (p * 4) % 1;
    return q > 0.8 ? 0 : (0.45 + 0.55 * rnd(i + 57)) * Math.sin(Math.PI * Math.min(1, q / 0.8)) ** 0.6;
  });
  const name = (label, cy, fill) => type('mono', label, names, cy + 2.3, 6.5, { fill, tracking: 0.1 }).svg;
  const cap = Array.from({ length: 25 }, (_, i) => `${f1((i / 24) * PASS)}%{transform:translateY(${f1(-reach * ride(i / 24))}px)}`).join('');
  // The whole pass long, however little of it there is to see: what uncovers a group goes by its width.
  const wide = (top, tall) => `<rect x="${L}" y="${top}" width="${span}" height="${tall}" fill="none"/>`;
  return {
    caption: 'PART BY PART · STEMS · YOUR VOICE',
    svg: `${name('VOLUME', mid, C.g400)}${name('DRUMS', y + 39, C.g500)}${name('BASS', y + 48, C.g500)}${name('YOU', y + 61.5, C.paper)}
<rect x="${L}" y="${mid - 0.5}" width="${span}" height="1" fill="${C.g600}"/>
<g fill="${C.bar}">${drums}${bass}</g>
<rect x="${x}" y="${y + 53}" width="${R - x}" height="1" fill="${C.g500}"/>
<g class="pass">${wide(y + 4, 30)}<path d="${line}V${mid}H${L}z" fill="${C.signal}" fill-opacity=".18"/><path d="${line}" fill="none" stroke="${C.signal}" stroke-width="1.8" stroke-linejoin="round"/></g>
<g class="pass" fill="${C.paper}">${wide(y + 54, 17)}${you}</g>
<rect class="now" x="${L}" y="${y + 3}" width="1.2" height="${h - 5}" fill="${C.paper}"/>
<rect x="${R + 1}" y="${y}" width="1" height="${h}" fill="${C.hair}"/>
<path d="M${fx} ${mid - 13}V${mid + 13}M${fx - 5} ${mid - reach}h10M${fx - 7} ${mid}h14M${fx - 5} ${mid + reach}h10" stroke="${C.g600}"/>
<g class="cap"><rect x="${fx - 9}" y="${mid - 3.5}" width="18" height="7" fill="${C.paper}"/><rect x="${fx - 9}" y="${mid - 0.6}" width="18" height="1.2" fill="${C.signal}"/></g>
<g class="lamp"><rect x="${fx - 13}" y="${y + 58.6}" width="5" height="5" fill="${C.signal}"/>${type('monoMedium', 'REC', fx - 5, y + 63.8, 7, { fill: C.signal, tracking: 0.1 }).svg}</g>`,
    css: `.pass{animation:pass 8s linear infinite}
@keyframes pass{0%{opacity:1;clip-path:inset(0 100% 0 0)}${PASS}%{clip-path:inset(0 0 0 0)}95%{opacity:1;clip-path:inset(0 0 0 0)}100%{opacity:0;clip-path:inset(0 0 0 0)}}
.now{opacity:0;animation:now 8s linear infinite}
@keyframes now{0%{opacity:1;transform:translateX(0)}${PASS}%{opacity:1;transform:translateX(${f1(span)}px)}${PASS + 2}%,100%{opacity:0;transform:translateX(${f1(span)}px)}}
.cap{animation:cap 8s linear infinite}
@keyframes cap{${cap}100%{transform:translateY(0)}}
.lamp{animation:lamp 8s infinite}
@keyframes lamp{0%,${PASS}%{opacity:1}${PASS + 2}%,97%{opacity:.35}100%{opacity:1}}`,
  };
}

// FIG: the switch between the song as it came and the master, with the
// stereo picture of each. Both play equally loud.
function motifListen(x, y, w, h) {
  const cx = x + 52, cy = y + h / 2, s = 27;
  const cloud = (wide, tall, seed) => {
    let dots = '';
    for (let i = 0; i < 64; i++) {
      const a = rnd(i + seed) * Math.PI * 2, r = Math.sqrt(rnd(i + seed + 99));
      dots += `<rect x="${f1(cx + Math.cos(a) * r * wide - 0.8)}" y="${f1(cy + Math.sin(a) * r * tall - 0.8)}" width="1.6" height="1.6"/>`;
    }
    return dots;
  };
  const guides = `<path d="M${cx} ${cy - s}V${cy + s}M${cx - s} ${cy}H${cx + s}M${f1(cx - s * 0.7)} ${f1(cy - s * 0.7)}L${f1(cx + s * 0.7)} ${f1(cy + s * 0.7)}M${f1(cx + s * 0.7)} ${f1(cy - s * 0.7)}L${f1(cx - s * 0.7)} ${f1(cy + s * 0.7)}" stroke="${C.g700}" stroke-width="1"/>`;
  const sx = x + 108, half = 68, sy = y + 12, sh = 19;
  const side = (k, label, colour) => {
    const left = sx + k * half;
    const word = (fill) => type('monoMedium', label, left + 24, sy + 12.3, 7.5, { fill, tracking: 0.08 }).svg;
    return `<rect x="${left + 10}" y="${sy + 6.5}" width="6" height="6" fill="${colour}"/><g class="off${k}">${word(C.g300)}</g><g class="on${k}">${word(C.g950)}</g>`;
  };
  const bar = (cls, fill) => `<g class="${cls}"><rect class="vu" x="${sx}" y="${y + 43}" width="${half * 2}" height="6" fill="${fill}"/></g>`;
  const level = `<rect x="${sx}" y="${y + 43}" width="${half * 2}" height="6" fill="${C.g800}"/>${bar('before', C.g300)}${bar('after', C.signal)}`;
  return {
    caption: 'BEFORE · AFTER · EQUALLY LOUD',
    svg: `${guides}<g class="before" fill="${C.g300}">${cloud(7, 19, 0)}</g><g class="after" fill="${C.signal}">${cloud(15, 23, 5)}</g>
<rect x="${sx}" y="${sy}" width="${half * 2}" height="${sh}" fill="${C.g900}" stroke="${C.g600}"/>
<rect class="pick" x="${sx}" y="${sy}" width="${half}" height="${sh}" fill="${C.paper}"/>
${side(0, 'BEFORE', C.g500)}${side(1, 'AFTER', C.signal)}
${level}
${type('mono', 'EQUALLY LOUD', sx, y + 61, 6.5, { fill: C.g400, tracking: 0.1 }).svg}`,
    css: `.pick{transform:translateX(${half}px);animation:pick 7s infinite}
@keyframes pick{0%,45%{transform:translateX(0)}46%,95%{transform:translateX(${half}px)}96%,100%{transform:translateX(0)}}
.before,.on0,.off1{opacity:0;animation:first 7s infinite}
@keyframes first{0%,45%{opacity:1}46%,95%{opacity:0}96%,100%{opacity:1}}
.after,.on1,.off0{animation:then 7s infinite}
@keyframes then{0%,45%{opacity:0}46%,95%{opacity:1}96%,100%{opacity:0}}
.vu{transform-box:fill-box;transform-origin:0 50%;transform:scaleX(.74);animation:vu 1.75s ease-in-out infinite alternate}
@keyframes vu{from{transform:scaleX(.7)}to{transform:scaleX(.78)}}`,
  };
}

// FIG: say where the song will be played, and the loudness goes there.
function motifLoudness(x, y, w, h) {
  const L = x + 12, R = x + w - 12, lo = -24, hi = -6, before = -19;
  const X = (v) => L + ((v - lo) / (hi - lo)) * (R - L);
  const places = [['SPOTIFY', -14, 'NORMAL'], ['APPLE MUSIC', -16, 'NORMAL'], ['CLUB', -9, 'LOUD']];
  const cw = (R - L - 8) / 3, ty = y + 46;
  // Each place has its third of the loop: when it is up, and when the slider has moved on.
  const from = [0, 34, 67], to = [31, 64, 96];
  const show = (k, off, on) => (k === 0
    ? `0%,${to[0]}%{${on}}${to[0] + 1}%,${to[2]}%{${off}}${to[2] + 1}%,100%{${on}}`
    : `0%,${from[k] - 1}%{${off}}${from[k]}%,${to[k]}%{${on}}${to[k] + 1}%,100%{${off}}`);
  let css = '';
  const cards = places.map(([name, at, word], k) => {
    const px = L + k * (cw + 4);
    css += `.p${k}{${k ? 'opacity:0;' : ''}animation:p${k} 9s infinite}
@keyframes p${k}{${show(k, 'opacity:0', 'opacity:1')}}
`;
    return `<rect x="${f1(px)}" y="${y + 6}" width="${f1(cw)}" height="17" fill="${C.g900}"/>
${type('monoMedium', name, px + cw / 2, y + 17.2, 7, { anchor: 'middle', fill: C.g300, tracking: 0.06 }).svg}
<g class="p${k}"><rect x="${f1(px)}" y="${y + 6}" width="${f1(cw)}" height="17" fill="none" stroke="${C.paper}" stroke-width="1.4"/>
${type('display', word, L, y + 36, 10, { tracking: 0.02 }).svg}${type('monoMedium', `${num(at, 1)} LUFS`, R, y + 36, 8, { anchor: 'end', tracking: 0.04 }).svg}</g>`;
  }).join('');
  const steps = [[0, 0], [31, 0], [36, 1], [64, 1], [69, 2], [96, 2], [100, 0]];
  const full = R - L;
  return {
    caption: 'WHERE WILL IT BE PLAYED?',
    svg: `${cards}
<rect x="${L}" y="${ty}" width="${full}" height="4" fill="${C.g700}"/>
<rect class="lf" x="${L}" y="${ty}" width="${full}" height="4" fill="${C.signal}"/>
<rect x="${f1(X(before) - 0.5)}" y="${ty - 3}" width="1" height="10" fill="${C.g300}"/><rect x="${f1(X(-14) - 0.5)}" y="${ty - 3}" width="1" height="10" fill="${C.g500}"/>
<rect class="lg" x="${L - 2.5}" y="${ty - 4.5}" width="5" height="13" fill="${C.paper}"/>
${type('mono', 'BEFORE', X(before), y + 64, 6.5, { anchor: 'middle', fill: C.g400, tracking: 0.08 }).svg}
${type('mono', 'STREAMING', X(-14), y + 64, 6.5, { anchor: 'middle', fill: C.g400, tracking: 0.08 }).svg}`,
    css: `${css}.lf{transform-origin:${L}px 0;transform:scaleX(${((X(-14) - L) / full).toFixed(3)});animation:lf 9s ${EASE} infinite}
@keyframes lf{${steps.map(([p, k]) => `${p}%{transform:scaleX(${((X(places[k][1]) - L) / full).toFixed(3)})}`).join('')}}
.lg{transform:translateX(${f1(X(-14) - L)}px);animation:lg 9s ${EASE} infinite}
@keyframes lg{${steps.map(([p, k]) => `${p}%{transform:translateX(${f1(X(places[k][1]) - L)}px)}`).join('')}}`,
  };
}

// FIG: every deliverable from one render.
function motifFormats(x, y, w, h) {
  const tiles = ['WAV', 'FLAC', 'MP3', 'OPUS'];
  const tw = 52, th = 40, gap = 10;
  const x0 = x + (w - (tiles.length * tw + (tiles.length - 1) * gap)) / 2;
  const ty = y + (h - th) / 2;
  const svg = tiles.map((label, i) => {
    const tx = x0 + i * (tw + gap);
    const d = `animation-delay:${(i * 0.35).toFixed(2)}s`;
    return `<rect class="tl" style="${d}" x="${tx}" y="${ty}" width="${tw}" height="${th}" fill="${C.g900}" stroke="${C.signal}"/>`
      + `<g class="tt" style="${d}">${type('monoMedium', label, tx + tw / 2, ty + th / 2 + 3, 9.5, { anchor: 'middle', tracking: 0.1 }).svg}</g>`
      + `<rect class="tk" style="${d}" x="${tx + tw - 9}" y="${ty + 4}" width="5" height="5" fill="${C.signal}"/>`;
  }).join('');
  return {
    caption: 'ONE RENDER · EVERY FORMAT',
    svg,
    css: `.tl{animation:tl 4.4s infinite both}
@keyframes tl{0%{stroke:${C.g700}}8%,78%{stroke:${C.signal}}90%,100%{stroke:${C.g700}}}
.tt{animation:tt 4.4s infinite both}
@keyframes tt{0%{opacity:.35}8%,78%{opacity:1}90%,100%{opacity:.35}}
.tk{animation:tk 4.4s infinite both}
@keyframes tk{0%,6%{opacity:0}10%,78%{opacity:1}90%,100%{opacity:0}}`,
  };
}

// FIG: two paths, one core. The live worklet and the export worker run
// the same DSP, so what you hear is what you get.
function motifEngine(x, y, w, h) {
  const lanes = [y + 21, y + 45];
  const bw = 50, bh = 16;
  const lx = x + 10, cx0 = x + 103, rx = x + w - 10 - bw;
  const ins = ['LIVE', 'EXPORT'];
  const outs = ['SPEAKERS', 'FILE'];
  const box = (bx, cy, label, hot) =>
    `<rect x="${bx}" y="${cy - bh / 2}" width="${bw}" height="${bh}" fill="${C.well}" stroke="${hot ? C.signal : C.g600}"/>`
    + type('monoMedium', label, bx + bw / 2, cy + 2.5, 6.5, { anchor: 'middle', fill: hot ? C.paper : C.g300, tracking: 0.08 }).svg;
  const flows = lanes.map((ly) =>
    `<path class="flow" d="M${lx + bw} ${ly}H${cx0}M${cx0 + bw} ${ly}H${rx}" stroke="${C.signal}" stroke-width="1.5" stroke-dasharray="3 3"/>`).join('');
  const coreTop = lanes[0] - bh / 2 - 4, coreH = lanes[1] - lanes[0] + bh + 8;
  let bars = '';
  [0.55, 0.9, 0.7, 1, 0.6].forEach((v, i) => {
    bars += `<rect class="cb" style="animation-delay:-${(i * 0.23).toFixed(2)}s" x="${cx0 + 13 + i * 5.5}" y="${f1(lanes[1] + 4 - 14)}" width="3" height="14" fill="${C.signal}"/>`;
  });
  return {
    caption: 'WYSIWYG DSP',
    svg: `${flows}
${ins.map((l, i) => box(lx, lanes[i], l, false)).join('')}
${outs.map((l, i) => box(rx, lanes[i], l, false)).join('')}
<rect x="${cx0}" y="${coreTop}" width="${bw}" height="${coreH}" fill="${C.g900}" stroke="${C.signal}"/>
${type('monoMedium', 'DSP', cx0 + bw / 2, lanes[0] + 1, 8, { anchor: 'middle', tracking: 0.1 }).svg}
${type('mono', 'CORE', cx0 + bw / 2, lanes[0] + 10, 6, { anchor: 'middle', fill: C.g400, tracking: 0.14 }).svg}
${bars}
${type('mono', 'SAME CODE, BOTH PATHS', x + w / 2, y + h - 6, 6.5, { anchor: 'middle', fill: C.g500, tracking: 0.14 }).svg}`,
    css: `.flow{animation:flow .7s linear infinite}
@keyframes flow{from{stroke-dashoffset:0}to{stroke-dashoffset:-12}}
.cb{transform-box:fill-box;transform-origin:50% 100%;transform:scaleY(.7);animation:cb .9s ease-in-out infinite alternate}
@keyframes cb{from{transform:scaleY(.3)}to{transform:scaleY(1)}}`,
  };
}

// FIG: the loudness solve settling onto its target.
function motifProof(x, y, w, h) {
  const L = x + 16, R = x + w - 16, base = y + h - 20;
  const lo = -22, hi = -8;
  const X = (v) => L + ((v - lo) / (hi - lo)) * (R - L);
  let ticks = '';
  for (let v = lo; v <= hi; v += 1) {
    const major = v % 4 === 0;
    ticks += `<rect x="${f1(X(v))}" y="${base - (major ? 7 : v % 2 === 0 ? 4 : 2)}" width="1" height="${major ? 7 : v % 2 === 0 ? 4 : 2}" fill="${C.g600}"/>`;
    if (major) ticks += type('mono', num(v), X(v), base + 11, 6.5, { anchor: 'middle', fill: C.g500 }).svg;
  }
  const target = X(-11.5);
  const settle = -11.58;
  const path = [-20, -9.6, -12.7, -11.1, -11.72, -11.53, settle, settle, -20];
  const pct = [0, 12, 22, 30, 37, 43, 50, 92, 100];
  const dx = (v) => f1(X(v) - X(-20));
  return {
    caption: `EXPORT ${num(settle, 2)} ON A ${num(-11.5, 1)} TARGET`,
    svg: `<rect x="${L}" y="${base}" width="${R - L}" height="1" fill="${C.g600}"/>${ticks}
<path d="M${f1(target - 4)} ${y + 12}h8l-4 6z" fill="${C.signal}"/>
${type('mono', 'TARGET', target, y + 10, 6.5, { anchor: 'middle', fill: C.signal, tracking: 0.12 }).svg}
<g class="needle" transform="translate(${dx(settle)} 0)">
<rect x="${f1(X(-20) - 0.75)}" y="${y + 20}" width="1.5" height="${base - y - 20}" fill="${C.paper}"/>
<rect x="${f1(X(-20) - 3)}" y="${y + 18}" width="6" height="6" fill="${C.paper}"/>
</g>
<g class="read">${type('monoMedium', `${num(settle, 2)} LUFS`, x + 16, y + 14, 8.5, { tracking: 0.08 }).svg}</g>`,
    css: `.needle{animation:needle 6.5s ${EASE} infinite}
@keyframes needle{${path.map((v, i) => `${pct[i]}%{transform:translateX(${dx(v)}px)}`).join('')}}
.read{animation:read 6.5s infinite}
@keyframes read{0%,48%{opacity:0}54%,90%{opacity:1}96%,100%{opacity:0}}`,
  };
}

// FIG: build it yourself or grab the installer.
function motifInstall(x, y, w, h) {
  const tx = x + 14, ty = y + 22;
  const cmd = '> npm run dist';
  const t = type('monoMedium', cmd, tx, ty, 10);
  const steps = Array.from(cmd).length;
  const end = f1(t.width + 3);
  return {
    caption: 'WINDOWS X64 + ARM64',
    svg: `<g class="typing">${t.svg}</g>
<rect class="cursor" x="${tx}" y="${ty - 9}" width="6" height="11" fill="${C.signal}"/>
<rect x="${tx}" y="${ty + 14}" width="${w - 28}" height="4" fill="${C.g800}"/>
<rect class="bar" x="${tx}" y="${ty + 14}" width="${w - 28}" height="4" fill="${C.signal}"/>
<g class="done"><rect x="${tx}" y="${ty + 26}" width="6" height="6" fill="${C.run}"/>
${type('mono', 'setup + portable .exe in release/', tx + 11, ty + 32, 7.5, { fill: C.g300, tracking: 0.04 }).svg}</g>`,
    css: `.typing{animation:typing 6s infinite}
@keyframes typing{0%{clip-path:inset(0 100% 0 0);animation-timing-function:steps(${steps},end)}34%,100%{clip-path:inset(0 0 0 0)}}
.cursor{opacity:0;animation:cursor 6s infinite}
@keyframes cursor{0%{opacity:1;transform:translateX(0);animation-timing-function:steps(${steps},end)}34%{opacity:1;transform:translateX(${end}px)}40%{opacity:0}46%{opacity:1}52%,100%{opacity:0;transform:translateX(${end}px)}}
.bar{transform-box:fill-box;transform-origin:0 50%;animation:bar 6s ${EASE} infinite}
@keyframes bar{0%,36%{transform:scaleX(0)}78%,96%{transform:scaleX(1)}100%{transform:scaleX(0)}}
.done{animation:done 6s infinite}
@keyframes done{0%,78%{opacity:0}82%,96%{opacity:1}100%{opacity:0}}`,
  };
}

// FIG: the seal.
function motifLicense(x, y, w, h) {
  const cx = x + 44, cy = y + h / 2;
  let ticks = '';
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const r1 = 24, r2 = i % 3 === 0 ? 29 : 27;
    ticks += `M${f1(cx + Math.cos(a) * r1)} ${f1(cy + Math.sin(a) * r1)}L${f1(cx + Math.cos(a) * r2)} ${f1(cy + Math.sin(a) * r2)}`;
  }
  return {
    caption: 'GPL-3.0 · OPEN SOURCE',
    svg: `<circle cx="${cx}" cy="${cy}" r="31" fill="none" stroke="${C.g600}"/>
<circle cx="${cx}" cy="${cy}" r="21" fill="${C.g900}" stroke="${C.hair}"/>
<path class="seal" d="${ticks}" stroke="${C.g500}" stroke-width="1"/>
${type('display', 'GPL', cx, cy + 2, 11, { anchor: 'middle' }).svg}
${type('monoMedium', '3.0', cx, cy + 12, 7.5, { anchor: 'middle', fill: C.signal }).svg}
${type('mono', 'COPYLEFT KEEPS FORKS OPEN', x + 90, y + 28, 7.5, { fill: C.g300, tracking: 0.12 }).svg}
${type('mono', '© JMW SOFTWARE', x + 90, y + 44, 7.5, { fill: C.g400, tracking: 0.12 }).svg}
${type('mono', '© JAMWARE RECORDS', x + 90, y + 56, 7.5, { fill: C.g400, tracking: 0.12 }).svg}`,
    css: `.seal{transform-origin:${cx}px ${cy}px;animation:seal 40s linear infinite}
@keyframes seal{from{transform:rotate(0)}to{transform:rotate(360deg)}}`,
  };
}

writeFileSync(`${OUT}/banner-hero.svg`, hero());
// Numbered as the app numbers them: 0 is the overview, 1 to 4 are its steps.
const SECTIONS = [
  { id: 'open', n: '00', kicker: 'OVERVIEW', title: 'Open a song.', spec: 'DROP IT ANYWHERE · MASTER IT FOR ME · COMPARE VERSIONS', motif: motifOpen },
  { id: 'clean-up', n: '01', kicker: 'CLEAN UP', title: 'Fix what is wrong.', spec: 'TWELVE CHECKS · FIX ALL · START AND END · STEADY THE TEMPO', motif: motifCleanUp },
  { id: 'sound', n: '02', fig: '02A', kicker: 'SOUND', title: 'Pick a style.', spec: '30 STYLES · 9 SLIDERS WITH WORDS ON THEM · EQUALISER', motif: motifSliders },
  { id: 'yours', n: '02', fig: '02B', kicker: 'SOUND', title: 'Make it yours.', spec: 'STEMS · SING OVER IT · PART BY PART · MATCH A SONG', motif: motifYours },
  { id: 'loudness', n: '03', kicker: 'LOUDNESS', title: 'Say where it plays.', spec: 'SPOTIFY · APPLE MUSIC · YOUTUBE · CLUB · CD', motif: motifLoudness },
  { id: 'export', n: '04', kicker: 'EXPORT', title: 'Save the master.', spec: 'WAV · FLAC · MP3 · OPUS · COVER · SEVERAL SONGS · ALBUMS', motif: motifFormats },
  { id: 'listen', n: '05', kicker: 'LISTENING', title: 'Hear it honestly.', spec: 'BEFORE AND AFTER · LOOP · MONO · AS ON SPOTIFY · METERS', motif: motifListen },
  { id: 'architecture', n: '06', kicker: 'ENGINE', title: 'Under the hood.', spec: 'ONE DSP CORE · PREVIEW = EXPORT · BS.1770-4 METERING', motif: motifEngine },
  { id: 'verification', n: '07', kicker: 'PROOF', title: 'Measured, not claimed.', spec: 'EVERY NUMBER BELOW CAME FROM THE RUNNING APP', motif: motifProof },
  { id: 'start', n: '08', kicker: 'INSTALL', title: 'Get it.', spec: 'WINDOWS INSTALLER + PORTABLE · OR BUILD FROM SOURCE', motif: motifInstall },
  { id: 'license', n: '09', kicker: 'OPEN SOURCE', title: 'License.', spec: `GPL-3.0 · © JMW SOFTWARE · JAMWARE RECORDS`, motif: motifLicense },
];
for (const s of SECTIONS) section(s);
console.log(`banners written to ${OUT}/: hero + ${SECTIONS.length} sections`);
