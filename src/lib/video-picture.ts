// One picture of a song's video. The preview and the file both come from
// here, so what is shown is what is saved: everything is laid out for the
// full size, and the preview is only drawn smaller.
import type { VideoColours } from './video-colours';

export type VideoShape = 'wide' | 'tall' | 'square';
export type VideoLook = 'cover' | 'record' | 'wave';

export const VIDEO_SHAPES: readonly { id: VideoShape; name: string; hint: string; width: number; height: number }[] = [
  { id: 'wide', name: 'Wide', hint: 'YouTube', width: 1920, height: 1080 },
  { id: 'tall', name: 'Tall', hint: 'Shorts, Reels, TikTok', width: 1080, height: 1920 },
  { id: 'square', name: 'Square', hint: 'Posts', width: 1080, height: 1080 },
];
export const VIDEO_LOOKS: readonly { id: VideoLook; name: string; hint: string }[] = [
  { id: 'cover', name: 'Cover', hint: 'The cover, with bars that move to the music' },
  { id: 'record', name: 'Record', hint: 'The cover as the label of a turning record' },
  { id: 'wave', name: 'Waveform', hint: 'The shape of the song, filling up as it plays' },
];
export const sizeOf = (shape: VideoShape): { width: number; height: number } => VIDEO_SHAPES.find((s) => s.id === shape)!;

/** Bars the picture is drawn with; every look takes what it needs of them. */
export const BAR_COUNT = 48;
/** Pillars the song's own shape is drawn with. */
export const PILLARS = 120;

export interface Picture {
  title: string;
  artist: string;
  cover: CanvasImageSource | null;
  /** The cover's own size. */
  coverSize: { width: number; height: number };
  colours: VideoColours;
  /** The shape of what is played, PILLARS heights from 0 to 1. */
  shape: ArrayLike<number>;
}

export interface Moment {
  /** 0..1, from the first picture to the last. */
  done: number;
  /** Seconds since the first. */
  sec: number;
  /** BAR_COUNT heights from 0 to 1. */
  bars: ArrayLike<number>;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
interface Box { x: number; y: number; w: number; h: number }

/** A long-playing record: 33⅓ turns a minute. */
const TURN = (2 * Math.PI * (100 / 3)) / 60;

const WHERE: Record<VideoLook, Record<VideoShape, { cover: Box; words: Box; live: Box; big: number }>> = {
  cover: {
    wide: { cover: { x: 120, y: 120, w: 840, h: 840 }, words: { x: 1050, y: 120, w: 750, h: 480 }, live: { x: 1050, y: 640, w: 750, h: 320 }, big: 112 },
    // The apps lay their own buttons over the top, the right edge and the bottom of a tall video.
    tall: { cover: { x: 120, y: 230, w: 840, h: 840 }, words: { x: 120, y: 1330, w: 780, h: 250 }, live: { x: 120, y: 1100, w: 840, h: 180 }, big: 84 },
    square: { cover: { x: 80, y: 80, w: 640, h: 640 }, words: { x: 80, y: 770, w: 920, h: 230 }, live: { x: 760, y: 80, w: 240, h: 640 }, big: 84 },
  },
  record: {
    wide: { cover: { x: 850, y: 60, w: 960, h: 960 }, words: { x: 120, y: 120, w: 700, h: 840 }, live: { x: 0, y: 0, w: 0, h: 0 }, big: 112 },
    tall: { cover: { x: 60, y: 210, w: 960, h: 960 }, words: { x: 120, y: 1250, w: 780, h: 320 }, live: { x: 0, y: 0, w: 0, h: 0 }, big: 84 },
    square: { cover: { x: 190, y: 40, w: 700, h: 700 }, words: { x: 80, y: 790, w: 920, h: 220 }, live: { x: 0, y: 0, w: 0, h: 0 }, big: 84 },
  },
  wave: {
    wide: { cover: { x: 1520, y: 120, w: 280, h: 280 }, words: { x: 120, y: 120, w: 1300, h: 420 }, live: { x: 120, y: 600, w: 1680, h: 360 }, big: 150 },
    tall: { cover: { x: 120, y: 230, w: 420, h: 420 }, words: { x: 120, y: 720, w: 840, h: 380 }, live: { x: 120, y: 1160, w: 840, h: 380 }, big: 112 },
    square: { cover: { x: 80, y: 80, w: 260, h: 260 }, words: { x: 80, y: 400, w: 920, h: 250 }, live: { x: 80, y: 700, w: 920, h: 300 }, big: 96 },
  },
};

/** No cover and nothing in its place: the title and the bars have the picture to themselves. */
const BARE: Record<VideoShape, { words: Box; live: Box; big: number }> = {
  wide: { words: { x: 120, y: 120, w: 1680, h: 430 }, live: { x: 120, y: 600, w: 1680, h: 360 }, big: 156 },
  tall: { words: { x: 120, y: 250, w: 840, h: 620 }, live: { x: 120, y: 960, w: 840, h: 560 }, big: 118 },
  square: { words: { x: 80, y: 80, w: 920, h: 400 }, live: { x: 80, y: 560, w: 920, h: 440 }, big: 118 },
};

export function drawPicture(ctx: Ctx, shape: VideoShape, look: VideoLook, p: Picture, m: Moment): void {
  const { width, height } = sizeOf(shape), at = { ...WHERE[look][shape], ...(look === 'cover' && !p.cover ? BARE[shape] : {}) };
  ctx.fillStyle = p.colours.ground;
  ctx.fillRect(0, 0, width, height);
  if (look === 'record') {
    record(ctx, at.cover, p, m);
  } else {
    if (p.cover) square(ctx, at.cover, p);
    if (look === 'cover') bars(ctx, at.live, p, m, at.live.w < 300 ? 12 : at.live.w > 1000 ? 48 : 24); else wave(ctx, at.live, p, m);
  }
  words(ctx, at.words, p, at.big);
}

/** The cover, filling its square. */
function square(ctx: Ctx, at: Box, p: Picture): void {
  const { width, height } = p.coverSize, s = Math.min(width, height);
  ctx.drawImage(p.cover!, (width - s) / 2, (height - s) / 2, s, s, at.x, at.y, at.w, at.h);
}

function bars(ctx: Ctx, at: Box, p: Picture, m: Moment, count: number): void {
  const step = at.w / count, w = Math.round(step * 0.62), each = m.bars.length / count;
  ctx.fillStyle = p.colours.live;
  for (let i = 0; i < count; i++) {
    let v = 0;
    for (let k = Math.floor(i * each); k < (i + 1) * each; k++) v = Math.max(v, m.bars[k]);
    const h = Math.max(w * 0.5, v * at.h);
    ctx.fillRect(Math.round(at.x + i * step), at.y + at.h - h, w, h);
  }
}

function wave(ctx: Ctx, at: Box, p: Picture, m: Moment): void {
  const count = at.w > 1000 ? PILLARS : PILLARS / 2, each = PILLARS / count, step = at.w / count, w = Math.round(step * 0.62);
  const here = m.done * count, beat = (m.bars[2] + m.bars[5] + m.bars[9]) / 3;
  for (let i = 0; i < count; i++) {
    let v = 0;
    for (let k = i * each; k < (i + 1) * each; k++) v = Math.max(v, p.shape[k]);
    // Around where it plays, the pillars move with the music.
    const near = Math.max(0, 1 - Math.abs(i + 0.5 - here) / (count / 14));
    const h = Math.max(w * 0.5, Math.min(1, v * (0.86 + 0.14 * near * beat * 2)) * at.h);
    ctx.fillStyle = i + 0.5 <= here ? p.colours.live : p.colours.low;
    ctx.fillRect(Math.round(at.x + i * step), at.y + (at.h - h) / 2, w, h);
  }
}

function record(ctx: Ctx, at: Box, p: Picture, m: Moment): void {
  const x = at.x + at.w / 2, y = at.y + at.h / 2, out = at.w / 2, disc = out * 0.86, label = disc * 0.52;
  // The rim answers the music: the bass at the top, the highs at the bottom, the same on both sides.
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = p.colours.live;
  const n = m.bars.length, thick = ((Math.PI * disc) / n) * 0.5;
  for (let i = 0; i < n * 2; i++) {
    const v = m.bars[i < n ? i : 2 * n - 1 - i];
    ctx.save();
    ctx.rotate(((i + 0.5) / (n * 2)) * 2 * Math.PI);
    const h = Math.max(thick * 0.5, v * (out - disc - 14));
    ctx.fillRect(-thick / 2, -disc - 14 - h, thick, h);
    ctx.restore();
  }
  ctx.fillStyle = '#08090A';
  circle(ctx, disc);
  ctx.fill();
  ctx.strokeStyle = p.colours.low;
  ctx.lineWidth = 1.5;
  const lines = 15;
  for (let i = 0; i < lines; i++) {
    if (i === 5 || i === 10) continue; // the gaps between the songs
    circle(ctx, label + ((disc - label) * (i + 1)) / (lines + 1));
    ctx.stroke();
  }
  // How far the needle has come.
  ctx.strokeStyle = p.colours.live;
  ctx.lineWidth = 3;
  circle(ctx, disc - (disc - label) * (0.06 + 0.88 * m.done));
  ctx.stroke();
  ctx.save();
  ctx.rotate(m.sec * TURN);
  circle(ctx, label);
  ctx.clip();
  if (p.cover) {
    square(ctx, { x: -label, y: -label, w: label * 2, h: label * 2 }, p);
  } else {
    // One mark, so the eye can see it turn.
    ctx.fillStyle = p.colours.live;
    ctx.fillRect(-label, -label, label * 2, label * 2);
    ctx.fillStyle = p.colours.ground;
    ctx.fillRect(-label * 0.05, -label * 0.86, label * 0.1, label * 0.3);
  }
  ctx.restore();
  ctx.fillStyle = p.colours.ground;
  circle(ctx, disc * 0.022);
  ctx.fill();
  ctx.restore();
}

function circle(ctx: Ctx, r: number): void {
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, 2 * Math.PI);
}

const titleFont = (px: number) => `800 expanded ${px}px 'Archivo', system-ui, sans-serif`;
const artistFont = (px: number) => `500 ${px}px 'Archivo', system-ui, sans-serif`;
/** What has to be there before the first picture is drawn. */
export const VIDEO_FONTS = [titleFont(64), artistFont(32)];

/** The title as large as it fits, the artist under it. */
function words(ctx: Ctx, at: Box, p: Picture, big: number): void {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const artistPx = Math.round(Math.max(38, big * 0.42)), under = p.artist ? artistPx * 1.7 : 0;
  const { lines, px } = fit(ctx, p.title, at.w, at.h - under, big);
  ctx.font = titleFont(px);
  ctx.fillStyle = p.colours.ink;
  let y = at.y + px * 0.76;
  for (const line of lines) { ctx.fillText(line, at.x, y); y += px * 1.04; }
  if (!p.artist) return;
  ctx.font = artistFont(artistPx);
  ctx.fillStyle = p.colours.quiet;
  ctx.fillText(short(ctx, p.artist, at.w), at.x, y - px * 0.76 + artistPx * (lines.length > 0 ? 1 : 0.76) - px * 0.04);
}

/** A text over as many lines as go into the box, at the largest size that lets it in whole. */
function fit(ctx: Ctx, text: string, w: number, h: number, big: number): { lines: string[]; px: number } {
  const all = text.trim().split(/\s+/).filter(Boolean);
  if (all.length === 0) return { lines: [], px: big };
  const least = 40;
  for (let px = big; ; px = Math.max(least, px * 0.92)) {
    ctx.font = titleFont(px);
    const lines: string[] = [];
    for (const word of all) {
      const longer = lines.length > 0 ? `${lines[lines.length - 1]} ${word}` : word;
      if (lines.length > 0 && ctx.measureText(longer).width <= w) lines[lines.length - 1] = longer; else lines.push(word);
    }
    const room = Math.max(1, Math.floor((h + px * 0.28) / (px * 1.04)));
    if (px <= least) return { lines: lines.slice(0, room).map((line, i) => short(ctx, i === room - 1 && lines.length > room ? `${line}…` : line, w)), px };
    if (lines.length <= Math.min(room, 4) && lines.every((line) => ctx.measureText(line).width <= w)) return { lines, px };
  }
}

/** Cut off with dots where it would run out of its room. */
function short(ctx: Ctx, text: string, w: number): string {
  if (ctx.measureText(text).width <= w) return text;
  const chars = Array.from(text.replace(/…$/, ''));
  while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > w) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}
