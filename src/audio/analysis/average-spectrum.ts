// A track's spectrum on average, read the way an AnalyserNode would read it
// (Blackman window, level per bin in dBFS), so it can stand in the analyser's
// place before there is anything playing to analyse.
import { FftPlan } from '../dsp/fft';

/** The analyser's window: what is read on average is read in the same bins. */
export const SPECTRUM_FFT = 8192;

/**
 * The mean power per bin over `frames` windows spread evenly through the
 * track, in dB; bin k is k × sampleRate / size Hz. Both sides are folded to
 * mono first, as the analyser does.
 */
export function averageSpectrumDb(l: Float32Array, r: Float32Array, size = SPECTRUM_FFT, frames = 48): Float32Array {
  const bins = size / 2;
  const power = new Float64Array(bins);
  const plan = new FftPlan(size);
  const win = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const p = (2 * Math.PI * i) / size;
    win[i] = 0.42 - 0.5 * Math.cos(p) + 0.08 * Math.cos(2 * p);
  }
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const room = Math.max(0, l.length - size);
  const n = room === 0 ? 1 : Math.min(frames, Math.max(1, Math.ceil(l.length / size)));
  for (let f = 0; f < n; f++) {
    const at = n === 1 ? 0 : Math.floor((room * f) / (n - 1));
    for (let i = 0; i < size; i++) {
      const j = at + i;
      re[i] = j < l.length ? 0.5 * (l[j] + r[j]) * win[i] : 0;
      im[i] = 0;
    }
    plan.forward(re, im);
    for (let k = 0; k < bins; k++) power[k] += re[k] * re[k] + im[k] * im[k];
  }
  const out = new Float32Array(bins);
  const scale = 1 / (n * size * size);
  for (let k = 0; k < bins; k++) out[k] = 10 * Math.log10(Math.max(1e-14, power[k] * scale));
  return out;
}
