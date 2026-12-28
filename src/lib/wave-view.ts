// Which stretch of the song is on screen. The waveform sets it; whatever
// else is drawn along the song (a setting's line, the stems under it)
// reads it, so a moment is at the same place in all of them.

export interface WaveView { start: number; end: number }

/** Seconds of the song at the left and right edge. */
export const waveView: { current: WaveView } = { current: { start: 0, end: 1 } };

/** The waveform's own answer to a wheel turned over anything drawn along the song. */
export const waveWheel: { handle: ((e: WheelEvent) => void) | null } = { handle: null };
