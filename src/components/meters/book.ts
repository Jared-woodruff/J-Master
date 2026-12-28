// The one MeterBook the meters read and write. It lives outside React so
// what has been measured survives a tab switch or a remount of the panel.
import { MeterBook } from '../../lib/meter-book';

export const book = new MeterBook();

/** Figures and readouts drawn in a well. */
export const WELL_FONT = `12px 'IBM Plex Mono', ui-monospace, monospace`;

/** A line or two of readout on a plate of the well's own colour, kept inside the canvas. */
export function drawChip(
  ctx: CanvasRenderingContext2D, lines: string[], atX: number, w: number, well: string, ink: string,
): void {
  ctx.font = WELL_FONT;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  let tw = 0;
  for (const line of lines) tw = Math.max(tw, ctx.measureText(line).width);
  const bw = Math.ceil(tw) + 10;
  const bh = lines.length * 15 + 6;
  // On the half the pointer is not in.
  const x = atX < w / 2 ? Math.max(3, w - bw - 3) : 3;
  ctx.globalAlpha = 0.88;
  ctx.fillStyle = well;
  ctx.fillRect(x, 3, bw, bh);
  ctx.globalAlpha = 1;
  ctx.fillStyle = ink;
  lines.forEach((line, i) => ctx.fillText(line, x + 5, 5 + i * 15));
}
