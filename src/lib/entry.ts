// Numbers as people type them.

/** A typed number however a keyboard writes it: "1,5", "−3", "+2 dB". */
export function parseEntry(text: string): number {
  const t = text.replace(/[−–—]/g, '-').replace(',', '.').replace(/[^\d.+-]/g, '');
  return parseFloat(t);
}

/**
 * A typed frequency, in Hz: "1.5 kHz", "1500", "1,500 Hz", "1k5", "80 Hz".
 * A bare number under 20 is below anything the EQ reaches, so "8" is 8 kHz.
 */
export function parseFreq(text: string): number {
  const t = text.trim().toLowerCase().replace(/\s+/g, '');
  const hz = /hz$/.test(t) && !/khz$/.test(t);
  const body = t.replace(/k?hz$/, (u) => (u === 'khz' ? 'k' : ''));
  const split = /^(\d+)k(\d+)$/.exec(body);
  if (split) return parseFloat(`${split[1]}.${split[2]}`) * 1000;
  const k = /k$/.test(body);
  const num = body.replace(/k$/, '');
  if (!/^[\d.,']+$/.test(num)) return NaN;
  // A comma with three digits after it groups thousands, unless it is kHz.
  const grouped = !k && /^\d{1,3}([,'.]\d{3})+$/.test(num) && !/^\d+\.\d{3}$/.test(num);
  const v = parseFloat(grouped ? num.replace(/[,'.]/g, '') : num.replace(',', '.'));
  return k || (!hz && v > 0 && v < 20) ? v * 1000 : v;
}

/** A typed time in the track, in seconds: "1:02.5", "62.5", "1m 2s", "1:02:03". */
export function parseClock(text: string): number {
  const t = text.trim().toLowerCase().replace(',', '.').replace(/\s+/g, '');
  const words = /^(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/.exec(t);
  if (words && (words[1] !== undefined || words[2] !== undefined)) {
    return (words[1] ? parseInt(words[1], 10) * 60 : 0) + (words[2] ? parseFloat(words[2]) : 0);
  }
  if (!/^\d+(:\d+){1,2}(\.\d+)?$/.test(t)) return NaN;
  return t.split(':').reduce((sec, part) => sec * 60 + parseFloat(part), 0);
}
