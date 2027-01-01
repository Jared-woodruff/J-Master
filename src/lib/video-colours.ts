// The colours of a song's video, taken from its cover: a dark ground in the
// cover's own tint, and its liveliest colour for what moves with the music.

export interface VideoColours {
  ground: string;
  /** A step up from the ground: what isn't played yet, the record's grooves. */
  low: string;
  /** Artist, and all that is said quietly. */
  quiet: string;
  ink: string;
  /** What moves. */
  live: string;
}

/** Without a cover: the house colours. */
export const PLAIN: VideoColours = { ground: '#0D0E10', low: '#33373C', quiet: '#AFB3B8', ink: '#FBFAF7', live: '#FF4D00' };

type Rgb = [number, number, number];

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (d === 0) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}

export function toRgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const part = (n: number) => { const k = (n + h / 60) % 6; return l - c / 2 + c * Math.max(0, Math.min(1, Math.abs(k - 3) - 1)); };
  return [part(0), part(4), part(2)];
}

/** How bright a colour looks, 0..1 (WCAG's measure). */
export function brightness(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const contrast = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [brightness(a), brightness(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const css = (rgb: Rgb): string => `#${rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;

const HUES = 24;

/** From the cover's pixels (RGBA; a few hundred are enough). */
export function coloursOf(pixels: ArrayLike<number>): VideoColours {
  const weight = new Float64Array(HUES), sat = new Float64Array(HUES), x = new Float64Array(HUES), y = new Float64Array(HUES);
  let all = 0, n = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const [h, s, l] = toHsl([pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255]);
    // How much of a colour it is: black, white and grey are none.
    const c = s * (1 - Math.abs(2 * l - 1));
    const bin = Math.floor((h / 360) * HUES) % HUES;
    weight[bin] += c * c;
    sat[bin] += s * c * c;
    x[bin] += Math.cos((h * Math.PI) / 180) * c * c;
    y[bin] += Math.sin((h * Math.PI) / 180) * c * c;
    all += c;
    n++;
  }
  // A black and white cover gets a black and white video.
  if (n === 0 || all / n < 0.03) return { ...PLAIN, live: PLAIN.ink };
  // A hue on the line between two bins counts for both.
  const near = (i: number) => weight[i] + 0.5 * (weight[(i + 1) % HUES] + weight[(i + HUES - 1) % HUES]);
  let best = 0;
  for (let i = 1; i < HUES; i++) if (near(i) > near(best)) best = i;
  const hue = ((Math.atan2(y[best], x[best]) * 180) / Math.PI + 360) % 360;
  const s = Math.min(1, sat[best] / (weight[best] || 1));
  const ground = toRgb(hue, Math.min(0.3, s * 0.4), 0.065);
  // Dark blue has to come up a long way before it can be seen on a dark ground.
  let l = 0.52;
  while (l < 0.9 && contrast(toRgb(hue, Math.max(0.55, s), l), ground) < 6) l += 0.02;
  return {
    ground: css(ground), low: css(toRgb(hue, Math.min(0.22, s * 0.3), 0.21)), quiet: css(toRgb(hue, Math.min(0.14, s * 0.2), 0.72)),
    ink: PLAIN.ink, live: css(toRgb(hue, Math.max(0.55, s), l)),
  };
}
