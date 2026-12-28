// Loudness and peak readouts that stay honest at the bottom of the scale:
// silence has no integrated loudness (every block falls under the −70 LUFS
// gate) and no peak, so it reads as such instead of as the analysis floor.

/** A figure with a true minus sign, not a hyphen. */
const figure = (v: number, digits: number): string => v.toFixed(digits).replace('-', '−');

/** "−14.2 LUFS", or "< −70 LUFS" when nothing clears the absolute gate. */
export function lufsText(lufs: number, digits = 1): string {
  return Number.isFinite(lufs) && lufs > -70 ? `${figure(lufs, digits)} LUFS` : '< −70 LUFS';
}

export type LoudnessWord = 'Quiet' | 'Normal' | 'Loud' | 'Very loud';

/** How loud a song is, in a word, as streaming apps use them in their own settings: about −14 LUFS is "Normal". */
export function loudnessWord(lufs: number): LoudnessWord {
  return lufs < -17 ? 'Quiet' : lufs <= -12.5 ? 'Normal' : lufs <= -9 ? 'Loud' : 'Very loud';
}

/** Normal still, and yet heard to be under the −14 LUFS that Spotify and YouTube play at: Apple Music's −16, say. */
export const underStreams = (lufs: number): boolean => loudnessWord(lufs) === 'Normal' && lufs < -14.6;

const LEVEL: Record<LoudnessWord, string> = {
  Quiet: 'quieter than Spotify and YouTube play songs',
  Normal: 'as loud as Spotify and YouTube play songs',
  Loud: 'loud enough for Spotify, YouTube and a club',
  'Very loud': 'as loud as the loudest releases',
};
/** What a loudness is good for, by what people know: "loud enough for Spotify, YouTube and a club". */
export const loudnessLevel = (lufs: number): string => (underStreams(lufs) ? `a little ${LEVEL.Quiet}` : LEVEL[loudnessWord(lufs)]);

/** How much louder a song became, by the figures it is shown with: what stands on the screen has to add up. */
export const louderBy = (was: number, is: number): number => +(+is.toFixed(1) - +was.toFixed(1)).toFixed(1);

/** "7.7 dB louder". */
export const louderText = (by: number): string => `${Math.abs(by).toFixed(1)} dB ${by > 0 ? 'louder' : 'quieter'}`;

/** What became of a song's loudness, in a sentence; null for the first when it was too quiet to say. */
export function loudnessStory(was: number | null, is: number): string {
  const by = was === null ? 0 : louderBy(was, is);
  const how = was === null ? '' : Math.abs(by) < 0.5 ? 'As loud as it came: ' : `${louderText(by)} than it came: `;
  const said = `${how}${loudnessLevel(is)}.`;
  return `${said[0].toUpperCase()}${said.slice(1)}`;
}

/** "−1.0 dBTP", or "−∞ dBTP" for digital silence. */
export function dbtpText(db: number, digits = 1): string {
  return Number.isFinite(db) && db > -150 ? `${figure(db, digits)} dBTP` : '−∞ dBTP';
}
