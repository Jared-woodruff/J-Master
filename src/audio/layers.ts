// What goes into the chain when something is laid over the song: the source,
// less its flicker (Remove shimmer), with the generator's stems turned up or
// down, and what you sang or played on top.
//
// The worklet mixes it live; the solve and the export mix the same samples
// with the same arithmetic, so what is heard is what is written. With nothing
// to mix the source goes in as it is, bit for bit.
import type { ChainParams } from './dsp/params';

/** One sound laid over the song. 16-bit, with its own scale: a dozen stems of a long song have to fit in memory. */
export interface Layer {
  id: string;
  /** (The same array twice when both sides are one sound.) */
  l: Int16Array;
  r: Int16Array;
  /** A sample is its integer times this. */
  scale: number;
  /** Where in the song its first sample goes. */
  at: number;
}

/** How much of each goes in: the source at `base`, a layer at its gain. A layer not named stays out. */
export interface Mix {
  base: number;
  gains: Record<string, number>;
}

/** The layer that removing the shimmer takes away. */
export const SHIMMER = 'shimmer';
/** What it takes is quiet: listening to it alone plays it this much louder (+18 dB). */
export const SHIMMER_SOLO = 8;

/** The mix these settings ask for; null when the source goes in as it is. */
export function mixFor(p: Pick<ChainParams, 'deshimmer' | 'mix'>): Mix | null {
  const gains: Record<string, number> = {};
  if ((p.deshimmer ?? 0) > 0) gains[SHIMMER] = -p.deshimmer;
  const base = p.mix?.base ?? 1;
  let any = base !== 1 || (p.deshimmer ?? 0) > 0;
  for (const id in p.mix?.gains) {
    const g = p.mix.gains[id];
    if (g === 0) continue;
    gains[id] = g;
    any = true;
  }
  return any ? { base, gains } : null;
}

/** What you recorded yourself goes by these names: the shimmer is never looked for in it. */
export const TAKE = 'take:';

/** The song the shimmer is looked for in: the source with its stems as they are set, without what was recorded on top. */
export function heardByShimmer(p: Pick<ChainParams, 'mix'>): Mix | null {
  if (!p.mix) return null;
  const gains = Object.fromEntries(Object.entries(p.mix.gains).filter(([id]) => !id.startsWith(TAKE)));
  return mixFor({ deshimmer: 0, mix: { base: p.mix.base, gains } });
}

/** Room for `n` 16-bit samples that every thread can read without a copy of its own, where that is allowed. */
export function room16(n: number): Int16Array {
  return typeof SharedArrayBuffer !== 'undefined' ? new Int16Array(new SharedArrayBuffer(2 * n)) : new Int16Array(n);
}

const MARKS = 16;
/** What a sound is known by again, whatever its file is called by then: how loud each sixteenth of it is, dB. */
export function soundMark(s: Layer): number[] {
  const n = Math.max(1, Math.ceil(s.l.length / MARKS));
  return Array.from({ length: MARKS }, (_, k) => {
    let e = 0;
    for (let i = k * n; i < Math.min(s.l.length, (k + 1) * n); i++) e += s.l[i] * s.l[i] + s.r[i] * s.r[i];
    return Math.round(1000 * Math.log10(1e-10 + (e * s.scale * s.scale) / (2 * n))) / 100;
  });
}

/** (Another version of a decoder may differ in the last bits; another recording differs by more.) */
export const sameSound = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === MARKS && b.length === MARKS && a.every((x, i) => Math.abs(x - b[i]) < 0.05);

/** A sound as a layer. */
export function packLayer(id: string, l: Float32Array, r: Float32Array, at = 0): Layer {
  let peak = 0;
  let one = true;
  for (let i = 0; i < l.length; i++) {
    const a = Math.abs(l[i]), b = Math.abs(r[i]);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
    if (l[i] !== r[i]) one = false;
  }
  const scale = peak / 32767;
  const side = (x: Float32Array): Int16Array => {
    const out = room16(x.length);
    if (scale > 0) for (let i = 0; i < x.length; i++) out[i] = Math.round(x[i] / scale);
    return out;
  };
  const a = side(l);
  return { id, l: a, r: one ? a : side(r), scale, at };
}

/** A layer in a mix: its gain now, and by how much it moves each sample (0: it stands). */
export interface Part {
  layer: Layer;
  gain: number;
  step: number;
}

const CHUNK = 128;
const sumL = new Float64Array(CHUNK), sumR = new Float64Array(CHUNK);

/**
 * `n` samples of the mix, from song position `pos` on, into out[off…]. The
 * source is silent before its start and past its end. The sum is made in
 * double precision and rounded once, so it comes out the same however the
 * song is cut into blocks.
 */
export function mixInto(
  outL: Float32Array, outR: Float32Array, off: number, n: number,
  srcL: Float32Array, srcR: Float32Array, pos: number, base: Pick<Part, 'gain' | 'step'>, parts: readonly Part[],
): void {
  for (let done = 0; done < n; done += CHUNK) {
    const m = Math.min(CHUNK, n - done), p = pos + done;
    for (let i = 0; i < m; i++) {
      const at = p + i;
      const g = base.step === 0 ? base.gain : base.gain + base.step * (done + i);
      if (at >= 0 && at < srcL.length) { sumL[i] = srcL[at] * g; sumR[i] = srcR[at] * g; } else { sumL[i] = 0; sumR[i] = 0; }
    }
    for (const { layer, gain, step } of parts) {
      const { l, r, scale, at } = layer;
      const from = Math.max(0, at - p), to = Math.min(m, at + l.length - p);
      if (step === 0) {
        const k = gain * scale;
        for (let i = from; i < to; i++) { sumL[i] += l[p + i - at] * k; sumR[i] += r[p + i - at] * k; }
      } else {
        for (let i = from; i < to; i++) {
          const k = (gain + step * (done + i)) * scale;
          sumL[i] += l[p + i - at] * k;
          sumR[i] += r[p + i - at] * k;
        }
      }
    }
    for (let i = 0; i < m; i++) { outL[off + done + i] = sumL[i]; outR[off + done + i] = sumR[i]; }
  }
}

/** The layers a mix names, in its order (one that isn't there plays nothing). */
export function partsOf(mix: Mix, layers: ReadonlyMap<string, Layer>): Part[] {
  const out: Part[] = [];
  for (const id in mix.gains) {
    const layer = layers.get(id);
    if (layer) out.push({ layer, gain: mix.gains[id], step: 0 });
  }
  return out;
}

/** The song as it goes into the chain, or the part of it from `from` on. */
export function mixdown(
  srcL: Float32Array, srcR: Float32Array, layers: ReadonlyMap<string, Layer>, mix: Mix, from = 0, length = srcL.length - from,
): { l: Float32Array; r: Float32Array } {
  const l = new Float32Array(length), r = new Float32Array(length);
  mixInto(l, r, 0, length, srcL, srcR, from, { gain: mix.base, step: 0 }, partsOf(mix, layers));
  return { l, r };
}
