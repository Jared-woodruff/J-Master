// The Loudness step. Pick where the song will be played, and the master is
// made as loud as that place wants it. Each place also says what it would
// do to the master as it is now, and the loudness is named in a word before
// it is a figure, so there is nothing to look up.
import { useStore, masterLufs } from '../state/store';
import { PLATFORMS, type ClipMode, type PlatformTarget } from '../audio/dsp/params';
import { signed } from '../lib/step-status';
import { mmss } from '../lib/tempo-text';
import { loudnessWord, underStreams, type LoudnessWord } from '../lib/level-text';
import { BrandIcon } from './BrandIcon';
import { Seg } from './Choice';
import { Slider } from './Slider';

const lufs = (v: number): string => `${signed(v)} LUFS`;

/** What a place does to a master at this loudness. */
function effect(p: PlatformTarget, at: number): string {
  if (!p.levels) return 'Plays it as loud as you make it';
  const d = at - p.targetLufs;
  if (d > 0.2) return `Turns it down ${d.toFixed(1)} dB`;
  if (d < -0.2) return `Plays it ${Math.abs(d).toFixed(1)} dB under the rest`;
  return 'Plays it as it is';
}

export function Loudness() {
  const chosen = useStore((s) => s.platformId);
  const lands = useStore(masterLufs);
  const st = () => useStore.getState();
  return (
    <div className="cols wide-first">
      <div className="col">
        <div className="placegrid" role="group" aria-label="Where the song will be played">
          {PLATFORMS.map((p) => (
            <button key={p.id} type="button" className="placecard" aria-pressed={chosen === p.id} onClick={() => st().applyPlatform(p.id)}
              title={`Makes the master ${lufs(p.targetLufs)}, with its peaks under ${signed(p.ceilingDb)} dB`}>
              <BrandIcon id={p.id} size={22} />
              <span className="placename">{p.name}</span>
              <span className="placetext">{effect(p, lands)}</span>
            </button>
          ))}
        </div>
      </div>
      <Level />
    </div>
  );
}

const QUIET = -24, LOUD = -6;
/** Where streaming services play songs, give or take. */
const STREAMS = -14;
/** Two words under the slider need this much between them, dB. */
const APART = 2.6;

const MEANS: Record<LoudnessWord, string> = {
  Quiet: 'Quieter than most songs, with room for big jumps in level. Right for classical music and film.',
  Normal: 'As loud as Spotify and YouTube play songs, so they leave it almost as it is.',
  Loud: 'Loud enough for Spotify, YouTube and a club. Streaming services turn it down, so there it plays as loud as the rest.',
  'Very loud': 'As loud as the loudest releases. The peaks have to give way for it, so listen for distortion.',
};

function Level() {
  const target = useStore((s) => s.targetLufs);
  const before = useStore((s) => s.source?.lufs ?? null);
  const est = useStore((s) => s.masterEstimate);
  const limit = useStore((s) => s.ceilingDb);
  const clip = useStore((s) => s.clipMode);
  const st = () => useStore.getState();
  const place = useStore((s) => PLATFORMS.find((p) => p.id === s.platformId) ?? null);
  const word = loudnessWord(target);
  const known = before !== null && before > -69;
  // What everybody asks who picks a place for a song that came in loud.
  const means = known && place?.levels && before - target > 0.5
    ? `Quieter than the song came. ${place.name} turns every louder song down to this, so nothing is lost there.`
    : underStreams(target) ? 'A little quieter than Spotify and YouTube play songs, and about as loud as Apple Music does.' : MEANS[word];
  const marks = [
    { at: STREAMS, kind: 'streams', name: 'About where streaming services play songs', text: known && Math.abs(before - STREAMS) < APART ? undefined : 'Streaming' },
    ...(known ? [{ at: before, kind: 'before', text: 'Before', name: `The song came in at ${lufs(before)}` }] : []),
    ...(est?.measured ? [{ at: est.lufs, kind: 'after', name: `The master comes out at ${lufs(est.lufs)}` }] : []),
  ];
  return (
    <div className="col">
      <div className="loudword"><h3 className="display">{word}</h3><p>{means}</p></div>
      <Slider className="tall" label="Loudness" value={target} min={QUIET} max={LOUD} rest={QUIET} step={0.1} ends={['Quiet', 'Loud']} format={lufs}
        marks={marks}
        title="LUFS says how loud the whole song is to the ear: the closer to 0, the louder. The grey mark is the song as it came, the orange one is where the master ends up · drag, wheel or arrows · Shift for fine steps"
        onChange={(v) => st().nudgeTarget(v - st().targetLufs)} onReset={() => st().nudgeTarget(STREAMS - st().targetLufs)} />
      <Landing brief />
      <details className="more">
        <summary>Fine-tune the peaks</summary>
        <div className="sliders">
          <Slider label="Peak limit" value={limit} min={-3} max={-0.1} rest={-3} step={0.1} ends={['Safe', 'Loud']} format={(v) => `${signed(v)} dB`}
            title="The highest the sound may ever get. MP3s and streams need a little room, so −1 dB is the usual choice"
            onChange={(v) => st().nudgeCeiling(v - st().ceilingDb)} onReset={() => st().nudgeCeiling(-1 - st().ceilingDb)} />
          <div className="field">
            <span>Clipping</span>
            <Seg label="Clipping" value={clip} options={CLIP.map((c) => ({ id: c.id, label: c.name }))} onPick={(m) => st().setClipMode(m)} />
          </div>
          <p className="note">{CLIP.find((c) => c.id === clip)?.text}</p>
        </div>
      </details>
    </div>
  );
}

const CLIP: { id: ClipMode; name: string; text: string }[] = [
  { id: 'off', name: 'Off', text: 'The limiter does all the work. The cleanest choice.' },
  { id: 'soft', name: 'Soft', text: 'Rounds off the tallest peaks first: louder, with a little colour.' },
  { id: 'hard', name: 'Hard', text: 'Cuts the tallest peaks flat first: the loudest, best for drums up front.' },
];

/**
 * Where the master ends up, from the whole song rendered in the background
 * every time a setting comes to rest. `brief`: beside the slider that says
 * the figure, it only says whether the song gets there.
 */
export function Landing({ brief = false }: { brief?: boolean }) {
  const est = useStore((s) => s.masterEstimate);
  const working = useStore((s) => s.previewPending);
  const failed = useStore((s) => s.previewFailed);
  const target = useStore((s) => s.targetLufs);
  const limit = useStore((s) => s.ceilingDb);
  const tooLong = useStore((s) => (s.source?.durationSec ?? 0) > 20 * 60);
  const steadying = useStore((s) => s.repairing !== null);
  const kept = useStore((s) => ((s.trimStartSec > 0 || s.trimEndSec > 0) && s.source
    ? (s.trimEndSec > 0 ? s.trimEndSec : s.source.durationSec) - s.trimStartSec : null));

  let text: string, tone = '', tip: string | undefined;
  if (steadying) text = 'Waiting for the tempo to be steadied…';
  else if (working || (!est && !failed && !tooLong)) text = 'Working out the loudness…';
  else if (failed) { text = 'The loudness could not be worked out ahead. The export works it out by itself.'; tone = 'warn'; }
  else if (!est) text = 'A song over 20 minutes is worked out while it is saved.';
  else if (!est.measured) { text = 'This song is too quiet to measure, so its loudness stays as it is.'; tone = 'warn'; }
  else if (!est.reached) {
    text = `The master stops at ${lufs(est.lufs)}. For ${lufs(target)}, allow higher peaks than ${signed(limit)} dB, or let it clip.`;
    tone = 'warn';
  } else {
    const all = `The master comes out at ${lufs(est.lufs)}, with its peaks at ${signed(est.truePeakDb)} dB${kept === null ? '' : `, ${mmss(kept)} long`}.`;
    text = brief ? 'J-Master has worked it out: the song gets this loud.' : all;
    tip = `${brief ? `${all} ` : ''}At its hardest the limiter takes off ${est.limiterMaxGrDb.toFixed(1)} dB${est.clipMaxGrDb > 0.05 ? `, clipping ${est.clipMaxGrDb.toFixed(1)} dB` : ''}. From quiet to loud the master moves over ${est.lra.toFixed(1)} LU`;
  }
  return <p className={`landing ${tone}`} role="status" title={tip}>{text}</p>;
}
