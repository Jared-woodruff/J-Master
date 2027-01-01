// One setting along the song, on the waveform's own time axis. Grey is a
// line measured from the song (its highs, its loudness, its width); orange
// is where the setting takes it over time, and what lies between them is
// what it adds. Paper white is the hand: the part it is in, the moves being
// captured, the point being held. The parts of the song stand along the top:
// press one to go there, and the slider under the strip is for that part.
// Drag a part up or down, drag a point, double-click for a new one; a click
// goes there.
import { useEffect, useRef } from 'react';
import { useStore, ridePass, rideTipsOf } from '../state/store';
import { engine } from '../audio/engine';
import { keptRange } from '../audio/dsp/params';
import { RideReader, liftRide, rideAt, rideMoves, rideRange, tidyLane, type RideKey, type RideLane } from '../audio/dsp/ride';
import { tipLaid } from '../audio/analysis/ride-tips';
import { RIDE_LINE, RIDE_NAME, rideEffect, rideFor, rideMeasured, rideText } from '../lib/ride-view';
import {
  addPoint, dropPoint, groundAt, LIFT_RAMP_SEC, lineAt, movePoint, pointUnder, rideLift, roomFor, stripLine, stripRange, type StripLine,
} from '../lib/ride-strip';
import { nearestBeat, snapTo, timecode } from '../lib/wave-math';
import { waveView as view, waveWheel } from '../lib/wave-view';
import { partAt as partOf, partNames } from '../lib/sections';
import { pageScrollsUnder } from '../lib/scroll';
import { palette } from '../lib/palette';

/** Figures, and words. */
const FONT = `12px 'IBM Plex Mono', monospace`;
const FONT_WORD = `600 12px Archivo, sans-serif`;
const FONT_READ = `500 13px Archivo, sans-serif`;
/** A press that moves less than this is a click. */
const DRAG_PX = 3;
const SNAP_PX = 7;
/** The row of the parts' names, and the row under it that says which line this is. */
const PARTS_H = 24;
const PAD_LABEL = 24;
const PAD_BOTTOM = 6;

/** What each measured line is, for the strip's corner. */
const LINE_TEXT: Record<(typeof RIDE_LINE)[RideKey], string> = {
  loudness: 'How loud the song is',
  tilt: 'How bright the song is',
  presence: 'How far forward its middle is',
  top: 'How much air it has',
  harsh: 'How harsh its highs are',
  width: 'How wide it is',
};

type Grab =
  | { kind: 'point'; key: RideKey; i: number; lane: RideLane; dx: number; dy: number }
  | { kind: 'part'; key: RideKey; lane: RideLane | undefined; a: number; b: number; y: number; travel: number; from: number; sec: number };

let gestures = 0;

export function RideStrip() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const source = useStore((s) => s.source);

  useEffect(() => {
    const canvas = canvasRef.current;
    const box = canvas?.parentElement;
    if (!canvas || !box || !source) return;
    const ctx = canvas.getContext('2d')!;
    const st = () => useStore.getState();
    const dur = source.durationSec;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');

    let raf = 0, w = 0, h = 0, dpr = 1;
    let prevSig: unknown[] = [];
    const resize = () => {
      dpr = window.devicePixelRatio || 1;
      w = box.clientWidth;
      h = box.clientHeight;
      const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
      if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
      prevSig = [];
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);

    // ── what is drawn against ──
    let forLine: unknown[] = [];
    let line: StripLine | null = null;
    let effect: (v: number) => number = (v) => v;
    /** The measured line and the knob's effect on it, kept until the lane or the song changes. */
    const against = (key: RideKey) => {
      const m = st().tempo?.measures ?? null;
      const deps = [key, m, engine.loudnessLane];
      if (deps.every((d, i) => d === forLine[i]) && forLine.length > 0) return;
      forLine = deps;
      line = stripLine(key, m, engine.loudnessLane);
      effect = rideEffect(key, m, engine.sampleRate);
      lo = NaN;
    };
    const ground = (sec: number): number => groundAt(line, sec);
    const baseOf = (key: RideKey): number => (key === 'level' ? 0 : st().macros[key]);

    // The part of the scale in view: it opens at once and closes gently.
    let lo = NaN, hi = NaN, loTo = 0, hiTo = 0;
    /** Where the row of names ends: a song without parts has none. */
    const partsH = () => ((st().tempo?.sections.length ?? 0) > 1 ? PARTS_H : 0);
    const padTop = () => partsH() + PAD_LABEL;
    const plateH = () => Math.max(1, h - padTop() - PAD_BOTTOM);
    const yOf = (db: number) => padTop() + (1 - (db - lo) / (hi - lo)) * plateH();
    /** Nothing is drawn off the plate, not even while the scale is still on its way there. */
    const onPlate = (y: number) => Math.max(partsH() + 2.5, Math.min(h - 2.5, y));
    const xOf = (sec: number) => ((sec - view.current.start) / (view.current.end - view.current.start)) * w;
    const secOf = (x: number) => view.current.start + (Math.max(0, Math.min(w, x)) / Math.max(1, w)) * (view.current.end - view.current.start);
    const pointY = (key: RideKey, lane: RideLane, i: number) => onPlate(yOf(ground(lane[i]) + rideLift(effect, key, baseOf(key), lane[i + 1])));

    // ── the hand ──
    let grab: Grab | null = null;
    /** Pressed, not yet moved. */
    let press: { x: number; y: number; grab: Grab } | null = null;
    let gesture = '';
    let hover: { x: number; y: number } | null = null;

    /** The stretch a drag at `sec` takes hold of. */
    const partAt = (sec: number) => partOf(st(), sec);
    /** The name under the pointer, as its place among the parts. */
    const nameHere = (x: number, y: number): number => {
      if (y >= partsH()) return -1;
      const sec = secOf(x);
      return st().tempo?.sections.findIndex((p) => sec >= p.startSec && sec < p.endSec) ?? -1;
    };
    /** A point settles on a beat, a part's edge, the loop or the trim this near (Alt: wherever it is put). */
    const snap = (sec: number, free: boolean): number => {
      if (free) return sec;
      const s = st();
      const tol = ((view.current.end - view.current.start) / Math.max(1, w)) * SNAP_PX;
      const near: (number | null)[] = [0, dur, s.loopStartSec, s.loopEndSec,
        ...keptRange({ trimStartSec: s.trimStartSec, trimEndSec: s.trimEndSec, songLengthSec: dur })];
      if (s.tempo) {
        if (s.gridEnabled && s.tempo.bpm > 0) near.push(nearestBeat(sec, s.tempo));
        for (const p of s.tempo.sections) near.push(p.startSec);
      }
      return snapTo(sec, near, tol);
    };
    /** The points that can be taken hold of: a pass leaves more than can be told apart until you zoom in. */
    const pointsShown = (lane: RideLane | undefined): boolean => {
      if (!lane) return false;
      const v = view.current;
      let n = 0;
      for (let i = 0; i < lane.length; i += 2) if (lane[i] >= v.start && lane[i] <= v.end) n++;
      return n > 0 && w / n >= 12;
    };
    const pointHere = (key: RideKey, x: number, y: number): number | null => {
      const lane = st().rides[key];
      return lane && pointsShown(lane) ? pointUnder(lane, x, y, xOf, (i) => pointY(key, lane, i)) : null;
    };

    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (w === 0 || h === 0) return;
      if ((window.devicePixelRatio || 1) !== dpr) resize();
      const s = st();
      const pal = palette();
      const key = s.rideLane;
      against(key);
      const base = baseOf(key);
      const lane = s.rides[key];
      const pass = ridePass.points(key);
      const moves = rideMoves(lane);
      const tips = rideTipsOf(s).filter((t) => t.key === key && !tipLaid(t, s.rides));

      // The scale: what the song, the ride and the hand need.
      const ghosts = tips.map((t) => t.stretches.flatMap(([a]) => [a, t.offset]));
      const want = stripRange(line, effect, key, base, [lane, pass, ...ghosts]);
      // Under the hand it only opens: the line must not slide while it is held.
      [loTo, hiTo] = grab && !Number.isNaN(lo) ? [Math.min(loTo, want[0]), Math.max(hiTo, want[1])] : want;
      if (Number.isNaN(lo) || still.matches) { lo = loTo; hi = hiTo; } else {
        const near = (cur: number, to: number) => (Math.abs(to - cur) < 0.02 ? to : cur + (to - cur) * 0.2);
        lo = near(lo, loTo);
        hi = near(hi, hiTo);
      }

      const v = view.current;
      const sig: unknown[] = [
        key, base, lane, pass?.length, pass?.[pass.length - 1], s.rides, s.playheadSec, v.start, v.end, lo, hi, line,
        hover?.x, hover?.y, grab, s.loopStartSec, s.loopEndSec, s.trimStartSec, s.trimEndSec, s.tempo, s.source, s.rideArmed,
        w, h, dpr, pal,
      ];
      if (sig.length === prevSig.length && sig.every((x, i) => x === prevSig[i])) return;
      prevSig = sig;

      const viewLen = v.end - v.start;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = pal.well;
      ctx.fillRect(0, 0, w, h);

      // the part the slider is for, and the one a drag would take or has taken
      const top = partsH();
      const shades: { x0: number; x1: number; alpha: number }[] = [];
      const shade = (a: number, b: number, alpha: number) => {
        const x0 = Math.max(0, xOf(a)), x1 = Math.min(w, xOf(b));
        shades.push({ x0, x1, alpha });
        ctx.fillStyle = pal.text;
        ctx.globalAlpha = alpha;
        ctx.fillRect(x0, top, Math.max(0, x1 - x0), h - top);
        ctx.globalAlpha = 1;
      };
      const chosen = partAt(s.playheadSec), here = partOf({ ...s, loopStartSec: null }, s.playheadSec);
      if (!chosen.whole) shade(chosen.a, chosen.b, 0.07);
      const named = hover && !grab ? nameHere(hover.x, hover.y) : -1;
      const at = grab?.kind === 'part' ? grab
        : !grab && hover && named < 0 && pointHere(key, hover.x, hover.y) === null ? partAt(secOf(hover.x)) : null;
      if (at) shade(at.a, at.b, grab ? 0.06 : 0.04);
      // the parts by name, and where one gives way to the next
      if (top > 0) {
        ctx.font = FONT_WORD;
        ctx.textBaseline = 'middle';
        s.tempo!.sections.forEach((p, i) => {
          const x = xOf(p.startSec), xe = xOf(p.endSec);
          if (xe < 0 || x > w) return;
          const x0 = Math.max(0, x), x1 = Math.min(w, xe);
          const on = p.startSec === here.a;
          ctx.fillStyle = pal.text;
          ctx.globalAlpha = on ? 1 : i === named ? 0.2 : 0.07;
          ctx.fillRect(x0, 0, Math.max(0, x1 - x0 - 1), top - 1);
          if (p.startSec > 0.5 && x >= 0) { ctx.globalAlpha = 0.16; ctx.fillRect(x, top, 1, h - top); }
          ctx.globalAlpha = 1;
          // (Its name stands clear of what is cut from the song.)
          const t0 = Math.max(x0, xOf(s.trimStartSec));
          const name = partNames(p.label).find((n) => x1 - t0 > ctx.measureText(n).width + 14);
          if (name) {
            ctx.fillStyle = on ? pal.well : i === named ? pal.text : pal.src;
            ctx.fillText(name, t0 + 7, top / 2);
          }
        });
      }

      // the lines: the song's, and where the ride takes it
      const n = Math.ceil(w / 2) + 1;
      const reader = lane && moves ? new RideReader(lane) : null;
      const handFrom = pass ? pass[0] : Infinity;
      const handTo = pass ? Math.max(pass[pass.length - 2], s.playheadSec) : -Infinity;
      const src = new Float32Array(n), out = new Float32Array(n), hand = new Uint8Array(n);
      for (let k = 0; k < n; k++) {
        const sec = v.start + ((k * 2) / w) * viewLen;
        const g = ground(sec);
        src[k] = onPlate(yOf(g));
        const inPass = sec >= handFrom && sec <= handTo;
        const offset = inPass ? rideAt(pass!, sec) : reader ? reader.at(sec) : 0;
        hand[k] = inPass ? 1 : 0;
        out[k] = offset === 0 ? src[k] : onPlate(yOf(g + rideLift(effect, key, base, offset)));
      }
      const silent = (k: number) => !!line && Number.isNaN(lineAt(line, v.start + ((k * 2) / w) * viewLen));
      ctx.lineJoin = 'round';
      // what the ride adds
      if (reader || pass) {
        ctx.fillStyle = pal.warn;
        ctx.globalAlpha = 0.2;
        ctx.beginPath();
        for (let k = 0; k < n; k++) { if (k === 0) ctx.moveTo(0, src[0]); else ctx.lineTo(k * 2, src[k]); }
        for (let k = n - 1; k >= 0; k--) ctx.lineTo(k * 2, out[k]);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      const trace = (ys: Float32Array, ink: string, width: number, on: (k: number) => boolean) => {
        ctx.beginPath();
        let pen = false;
        for (let k = 0; k < n; k++) {
          if (!on(k)) { pen = false; continue; }
          if (pen) ctx.lineTo(k * 2, ys[k]); else ctx.moveTo(k * 2, ys[k]);
          pen = true;
        }
        ctx.strokeStyle = ink;
        ctx.lineWidth = width;
        ctx.stroke();
      };
      // Off the scale it runs along the edge, fainter: there it says how far the scale goes, not how the song sounds.
      const off = new Uint8Array(n);
      for (let k = 0; k < n && line; k++) {
        const g = lineAt(line, v.start + ((k * 2) / w) * viewLen);
        if (g < line.lo - 0.05 || g > line.hi + 0.05) off[k] = 1;
      }
      trace(src, line ? pal.src : pal.spec, line ? 1.3 : 1, (k) => !silent(k) && off[k] === 0);
      trace(src, pal.spec, 1, (k) => !silent(k) && (off[k] === 1 || off[k - 1] === 1 || off[k + 1] === 1));
      // Orange only where the ride moves it: what is left alone stays the song's own grey.
      const moved = new Uint8Array(n);
      for (let k = 0; k < n; k++) {
        if (Math.abs(out[k] - src[k]) > 0.3) { moved[Math.max(0, k - 1)] = 1; moved[k] = 1; moved[Math.min(n - 1, k + 1)] = 1; }
      }
      if (reader) trace(out, pal.signal, 1.8, (k) => hand[k] === 0 && moved[k] === 1);
      if (pass) trace(out, pal.text, 2.2, (k) => hand[k] === 1);

      // what the song suggests for this knob, not yet laid
      for (const t of tips) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = pal.signal;
        ctx.lineWidth = 1.4;
        ctx.globalAlpha = 0.75;
        t.stretches.forEach(([a, b], q) => {
          const x0 = Math.max(0, xOf(a)), x1 = Math.min(w, xOf(b));
          if (x1 <= x0) return;
          ctx.beginPath();
          for (let x = x0; x <= x1; x += 2) {
            const sec = secOf(x), y = onPlate(yOf(ground(sec) + rideLift(effect, key, base, t.offset)));
            if (x === x0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
          if (q > 0) return;
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          ctx.font = FONT_WORD;
          ctx.textBaseline = 'top';
          const text = `Suggested: ${t.does}`;
          const tw = ctx.measureText(text).width;
          const tx = Math.max(6, Math.min(w - tw - 60, x0 + 6));
          ctx.fillStyle = pal.well;
          ctx.globalAlpha = 0.85;
          ctx.fillRect(tx - 4, h - 21, tw + 8, 18);
          ctx.globalAlpha = 1;
          ctx.fillStyle = pal.warn;
          ctx.fillText(text, tx, h - 18);
          ctx.setLineDash([4, 4]);
          ctx.globalAlpha = 0.75;
        });
        ctx.restore();
      }

      // the points
      const hot = grab?.kind === 'point' ? grab.i : !grab && hover ? pointHere(key, hover.x, hover.y) : null;
      if (lane && !pass && pointsShown(lane)) {
        for (let i = 0; i < lane.length; i += 2) {
          const x = xOf(lane[i]);
          if (x < -5 || x > w + 5) continue;
          const y = pointY(key, lane, i), r = i === hot ? 4.5 : 3;
          ctx.fillStyle = i === hot ? pal.text : pal.well;
          ctx.strokeStyle = i === hot ? pal.text : pal.signal;
          ctx.lineWidth = 1.4;
          ctx.fillRect(x - r, y - r, r * 2, r * 2);
          ctx.strokeRect(x - r, y - r, r * 2, r * 2);
        }
      }

      // what the export leaves out
      const [k0, k1] = keptRange({ trimStartSec: s.trimStartSec, trimEndSec: s.trimEndSec, songLengthSec: dur });
      ctx.fillStyle = 'rgba(10,11,13,0.72)';
      if (k0 > 0) ctx.fillRect(0, 0, Math.max(0, Math.min(w, xOf(k0))), h);
      if (k1 < dur - 1e-9) { const x = Math.max(0, xOf(k1)); ctx.fillRect(x, 0, Math.max(0, w - x), h); }
      if (s.loopStartSec !== null && s.loopEndSec !== null) {
        const x0 = xOf(s.loopStartSec), x1 = xOf(s.loopEndSec);
        const a = Math.max(0, x0), b = Math.min(w, x1);
        ctx.fillStyle = pal.signal;
        if (b > a) { ctx.globalAlpha = 0.06; ctx.fillRect(a, 0, b - a, h); }
        ctx.globalAlpha = 0.8;
        if (x0 >= 0 && x0 <= w) ctx.fillRect(x0, 0, 1, h);
        if (x1 >= 0 && x1 <= w) ctx.fillRect(x1 - 1, 0, 1, h);
        ctx.globalAlpha = 1;
      }

      // which line this is, and the scale it is on
      const label = (text: string, x: number, y: number, ink: string, right = false) => {
        const tw = ctx.measureText(text).width, tx = right ? x - tw : x;
        // An edge in the colour of what is behind it keeps it readable where a line runs through.
        ctx.lineWidth = 4;
        ctx.strokeStyle = pal.well;
        ctx.strokeText(text, tx, y);
        ctx.strokeStyle = pal.text;
        for (const p of shades) {
          if (tx < p.x0 || tx + tw > p.x1) continue;
          ctx.globalAlpha = p.alpha;
          ctx.strokeText(text, tx, y);
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = ink;
        ctx.fillText(text, tx, y);
      };
      ctx.textBaseline = 'top';
      ctx.font = FONT_WORD;
      label(!rideMeasured(key) ? `Grey: how loud the song is. Orange: how far ${RIDE_NAME[key]} is up` : LINE_TEXT[RIDE_LINE[key]], 8, top + 6, pal.spec);
      if (line) {
        const unit = RIDE_LINE[key] === 'loudness' ? 'LUFS' : 'dB';
        ctx.font = FONT;
        label(`${hi.toFixed(0).replace('-', '−')} ${unit}`, w - 8, top + 6, pal.spec, true);
        label(lo.toFixed(0).replace('-', '−'), w - 8, h - 18, pal.spec, true);
      } else {
        label(s.tempo === null ? 'Measuring the song…' : 'This song could not be measured', w - 8, top + 6, pal.spec, true);
      }

      // the readout: what is under the pointer, or in the hand
      if (hover && named < 0) {
        const px = grab?.kind === 'point' ? xOf((lane ?? grab.lane)[Math.min(grab.i, (lane ?? grab.lane).length - 2)]) : hover.x;
        const sec = secOf(px);
        const offset = rideAt(lane, sec);
        const lift = rideLift(effect, key, base, offset);
        const facts = [timecode(sec, 1)];
        if (!grab) facts.push(partAt(sec).name);
        facts.push(`${RIDE_NAME[key]} ${rideText(key, offset)}`);
        if (key !== 'level' && rideMeasured(key) && Math.abs(lift) >= 0.05) facts.push(`${lift > 0 ? '+' : '−'}${Math.abs(lift).toFixed(1)} dB`);
        if (!grab) facts.push(hot !== null ? 'double-click removes the point' : 'drag up or down');
        const text = facts.join(', ');
        ctx.font = FONT_READ;
        const tw = ctx.measureText(text).width;
        const tx = Math.max(8, Math.min(w - tw - 8, px + 14 + tw > w ? px - tw - 14 : px + 14));
        const ty = Math.max(top + 24, Math.min(h - 24, hover.y - 28));
        ctx.fillStyle = pal.well;
        ctx.globalAlpha = 0.9;
        ctx.fillRect(tx - 7, ty - 4, tw + 14, 22);
        ctx.globalAlpha = 1;
        ctx.fillStyle = pal.text;
        ctx.fillText(text, tx, ty);
      }

      // the playhead
      const playX = xOf(s.playheadSec);
      if (playX >= 0 && playX <= w) {
        ctx.fillStyle = pal.text;
        ctx.fillRect(Math.round(playX * dpr) / dpr, 0, Math.max(1, Math.round(dpr)) / dpr, h);
      }
    };
    raf = requestAnimationFrame(draw);

    // ── interactions ──
    const place = (e: PointerEvent | MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const cursor = () => {
      canvas.style.cursor = grab ? (grab.kind === 'point' ? 'grabbing' : 'ns-resize')
        : hover && nameHere(hover.x, hover.y) >= 0 ? 'pointer'
        : hover && pointHere(st().rideLane, hover.x, hover.y) !== null ? 'grab' : 'ns-resize';
    };
    const drop = (pointerId?: number) => {
      const held = grab;
      grab = null;
      press = null;
      if (pointerId !== undefined && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
      // Points dragged into a straight line are no longer points.
      if (held?.kind === 'point') {
        const lane = st().rides[held.key];
        if (lane && !rideMoves(lane)) st().drawRide(held.key, tidyLane(held.key, lane), gesture);
      }
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || grab || press) return;
      canvas.setPointerCapture(e.pointerId);
      const p = place(e);
      hover = p;
      const s = st(), key = s.rideLane;
      const named = nameHere(p.x, p.y);
      if (named >= 0) {
        // Its start may be cut off the front.
        s.seekSec(Math.max(s.tempo!.sections[named].startSec, s.trimStartSec));
        return;
      }
      const i = pointHere(key, p.x, p.y);
      gesture = `strip-${++gestures}`;
      if (i !== null) {
        const lane = s.rides[key]!;
        press = { ...p, grab: { kind: 'point', key, i, lane, dx: xOf(lane[i]) - p.x, dy: pointY(key, lane, i) - p.y } };
      } else {
        const sec = secOf(p.x);
        const { a, b } = partAt(sec);
        press = { ...p, grab: { kind: 'part', key, lane: s.rides[key], a, b, y: p.y, travel: 0, from: rideAt(s.rides[key], sec), sec } };
      }
    };
    const onMove = (e: PointerEvent) => {
      const p = place(e);
      hover = p;
      if ((grab || press) && e.buttons === 0) drop(e.pointerId);
      if (press && !grab) {
        const far = press.grab.kind === 'point' ? Math.hypot(p.x - press.x, p.y - press.y) : Math.abs(p.y - press.y);
        if (far >= DRAG_PX) { grab = press.grab; press = null; }
      }
      if (!grab) { cursor(); return; }
      const s = st(), g = grab, base = baseOf(g.key);
      /** The offset that puts the ride `px` pixels from where `from` has it. */
      const moved = (from: number, px: number): number =>
        rideFor(effect, g.key, base + from, (-px / plateH()) * (hi - lo)) - base;
      if (g.kind === 'point') {
        const sec = snap(secOf(p.x + g.dx), e.altKey);
        const [rlo, rhi] = rideRange(g.key);
        // Where on the scale the pointer is, less the line under it: what the ride has to add.
        const db = lo + (1 - (p.y + g.dy - padTop()) / plateH()) * (hi - lo) - ground(sec);
        const offset = Math.max(rlo - base, Math.min(rhi - base, rideFor(effect, g.key, base, db) - base));
        s.drawRide(g.key, movePoint(g.key, g.lane, g.i, sec, offset, dur), gesture);
      } else {
        g.travel += (p.y - g.y) * (e.shiftKey ? 0.2 : 1);
        g.y = p.y;
        const from = roomFor(g.key, base, g.from);
        const delta = moved(from, g.travel) - from;
        s.drawRide(g.key, liftRide(g.key, g.lane, g.a, g.b, delta, LIFT_RAMP_SEC, dur), gesture);
      }
      cursor();
    };
    const onUp = (e: PointerEvent) => {
      // It never travelled: a click, which goes there.
      if (press && !grab && press.grab.kind === 'part') st().seekSec(secOf(press.x));
      drop(e.pointerId);
      cursor();
    };
    const onDbl = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const p = place(e), s = st(), key = s.rideLane, lane = s.rides[key];
      if (nameHere(p.x, p.y) >= 0) return;
      const i = pointHere(key, p.x, p.y);
      gesture = `strip-${++gestures}`;
      if (i !== null && lane) s.drawRide(key, dropPoint(lane, i), gesture);
      else s.drawRide(key, addPoint(lane, snap(secOf(p.x), e.altKey)).lane, gesture);
    };
    const onCancel = (e: PointerEvent) => drop(e.pointerId);
    const onLost = () => drop();
    const onLeave = () => { hover = null; };
    // The wheel zooms here as it does over the waveform: both show the same stretch.
    const onWheel = (e: WheelEvent) => { if (e.ctrlKey || !pageScrollsUnder(canvas)) waveWheel.handle?.(e); };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('lostpointercapture', onLost);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('dblclick', onDbl);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('lostpointercapture', onLost);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('dblclick', onDbl);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [source]);

  return (
    <div className="ridestrip">
      <canvas ref={canvasRef} role="img"
        aria-label="The setting along the song. The chorus is usually one of the loud parts. The slider and the suggestions under it do the same from the keyboard." />
    </div>
  );
}
