// The song itself, beside and above its waveform: play it, see what it is,
// switch between before and after, and choose how to listen and what the
// picture shows. Everything here only changes what you hear and see; the
// master is made in the steps below.
import { useStore, masterLufs } from '../state/store';
import { PLATFORMS, type MonitorMode } from '../audio/dsp/params';
import { bpmText, driftRange, mmss } from '../lib/tempo-text';
import { CompareSwitch } from './CompareSwitch';
import { Icon } from './Icon';
import { PopChoice, PopSwitch, Popover } from './Popover';

/** Only this moves with the playhead. */
function Clock() {
  const now = useStore((s) => Math.floor(s.playheadSec + 1e-3));
  const total = useStore((s) => s.source?.durationSec ?? 0);
  return (
    <div className="songclock">
      <span className="now num">{mmss(now)}</span>
      <span className="of num">{mmss(total)}</span>
    </div>
  );
}

/** Tempo, in the fewest words that are true. */
function tempoText(s: ReturnType<typeof useStore.getState>): { text: string; tip?: string } {
  const t = s.tempo;
  if (s.repairing) return { text: `Steadying the tempo, ${Math.round(s.repairing.pct * 100)}%` };
  if (!t) return { text: 'Finding the tempo…' };
  if (t.bpm <= 0) return { text: 'No steady beat' };
  if (t.drift) return { text: `${bpmText(t.bpm)} BPM, drifting`, tip: `The tempo goes from ${driftRange(t.drift)}. Clean up can steady it` };
  if (s.driftRepair) return { text: `${bpmText(t.bpm)} BPM, steadied` };
  return { text: `${bpmText(t.bpm)} BPM`, tip: t.confidence < 0.25 ? 'The beat is weak here: this is a best guess' : undefined };
}

export function SongSide() {
  const source = useStore((s) => s.source);
  const playing = useStore((s) => s.playing);
  const togglePlay = useStore((s) => s.togglePlay);
  const tempo = useStore((s) => tempoText(s).text);
  const tempoTip = useStore((s) => tempoText(s).tip);
  if (!source) return null;
  const rate = `${(source.originalSampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz${source.originalBitDepth ? `, ${source.originalBitDepth}-bit` : ''}`;
  return (
    <div className="songside">
      <div className="songname" title={`${source.name} · ${rate}${source.converted ? ', converted to 48 kHz to work on' : ''}`}>{source.name}</div>
      <div className="songfacts" title={tempoTip}>{tempo}</div>
      <div className="songplay" role="group" aria-label="Playback">
        <button type="button" className="playbtn" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}
          title={playing ? 'Pause · Space' : 'Play · Space'}>
          <Icon name={playing ? 'pause' : 'play'} size={28} />
        </button>
        <Clock />
        <button type="button" className="tool square" aria-label="Back to the start" title="Back to the start · Home"
          onClick={() => { const s = useStore.getState(); s.seekSec(s.trimStartSec); }}><Icon name="restart" size={18} /></button>
      </div>
    </div>
  );
}

const MONITORS: readonly { id: MonitorMode; label: string; hint?: string }[] = [
  { id: 'stereo', label: 'Stereo' },
  { id: 'mono', label: 'Mono', hint: 'Like a phone speaker' },
  { id: 'side', label: 'Sides only' },
  { id: 'left', label: 'Left only' },
  { id: 'right', label: 'Right only' },
];

const SERVICES = ['spotify', 'apple', 'youtube'] as const;

/** How you listen: never part of the master. */
function Listening() {
  const monitor = useStore((s) => s.monitor);
  const setMonitor = useStore((s) => s.setMonitor);
  const norm = useStore((s) => s.normPreview);
  const setNorm = useStore((s) => s.setNormPreview);
  const lands = useStore(masterLufs);
  const limiterDelta = useStore((s) => s.limiterDelta);
  const setLimiterDelta = useStore((s) => s.setLimiterDelta);
  const metronome = useStore((s) => s.metronome);
  const setMetronome = useStore((s) => s.setMetronome);
  const hasBeat = useStore((s) => (s.tempo?.bpm ?? 0) > 0);
  const alone = useStore((s) => (s.shimmerSolo ? 'Shimmer only' : s.deskSolo.length > 0 ? 'Some stems only' : null));
  const service = PLATFORMS.find((p) => p.id === norm);
  const now = alone ?? (monitor !== 'stereo' ? MONITORS.find((m) => m.id === monitor)!.label
    : service ? `As on ${service.name}` : limiterDelta ? 'Limiter only' : metronome ? 'With a click' : null);
  return (
    <Popover icon="listen" label={now ?? 'Listen'} lit={now !== null} className="fold"
      title="Choose how you listen. The master stays as it is · M for mono">
      <PopChoice name="Speakers" value={monitor} options={MONITORS} onPick={setMonitor} />
      <PopChoice name="Loudness" value={norm} onPick={setNorm} options={[
        { id: null, label: 'As the master is' },
        ...SERVICES.map((id) => {
          const p = PLATFORMS.find((x) => x.id === id)!;
          const turn = Math.min(0, p.targetLufs - lands);
          return { id: id as string, label: `As on ${p.name}`, hint: turn < -0.05 ? `Turned down ${Math.abs(turn).toFixed(1)} dB` : 'Not turned down' };
        }),
      ]} />
      <div className="popgroup">
        {alone && <PopSwitch label={alone} on onChange={() => { const s = useStore.getState(); if (s.shimmerSolo) s.setShimmerSolo(false); for (const id of s.deskSolo) s.toggleSolo(id); }} />}
        <PopSwitch label="Only what the limiter takes away" on={limiterDelta} onChange={setLimiterDelta} />
        <PopSwitch label="A click on every beat" on={metronome} onChange={setMetronome} disabled={!hasBeat} />
      </div>
    </Popover>
  );
}

/** What the picture shows. */
function View() {
  const waveView = useStore((s) => s.waveView);
  const setWaveView = useStore((s) => s.setWaveView);
  const processedView = useStore((s) => s.processedView);
  const setProcessedView = useStore((s) => s.setProcessedView);
  const outSplit = useStore((s) => s.outSplit);
  const setOutSplit = useStore((s) => s.setOutSplit);
  const grid = useStore((s) => s.gridEnabled);
  const setGrid = useStore((s) => s.setGridEnabled);
  const bpm = useStore((s) => s.tempo?.bpm ?? 0);
  const rescale = useStore((s) => s.rescaleTempo);
  const lane = useStore((s) => s.loudnessLane);
  const setLane = useStore((s) => s.setLoudnessLane);
  const drifting = useStore((s) => !!s.tempo?.drift);
  const tempoLane = useStore((s) => s.tempoLane);
  const setTempoLane = useStore((s) => s.setTempoLane);
  const follow = useStore((s) => s.followPlayhead);
  const setFollow = useStore((s) => s.setFollowPlayhead);
  return (
    <Popover icon="view" label="View" className="fold" title="Choose what the picture shows">
      <PopChoice name="Picture" value={waveView} onPick={setWaveView} options={[
        { id: 'wave', label: 'Waveform', hint: 'How loud it is' },
        { id: 'spec', label: 'Spectrogram', hint: 'Which notes and noises are in it' },
      ]} />
      <div className="popgroup">
        <PopSwitch label="Show the master as well" on={processedView} onChange={setProcessedView} />
        <PopSwitch label="Before and after apart" on={processedView && outSplit} disabled={!processedView} onChange={setOutSplit} />
        <PopSwitch label="Loudness line" on={lane} onChange={setLane} />
        {drifting && <PopSwitch label="Tempo line" on={tempoLane} onChange={setTempoLane} />}
        <PopSwitch label="Follow the song while it plays" on={follow} onChange={setFollow} />
        <PopSwitch label="Bars and beats" on={grid && bpm > 0} disabled={bpm <= 0} onChange={setGrid} />
      </div>
      {bpm > 0 && (
        <div className="popgroup poprow">
          <span className="note">Counted at {bpmText(bpm)} BPM</span>
          <button type="button" className="btn btn-sm btn-secondary" disabled={bpm / 2 < 40} onClick={() => rescale(0.5)}
            title="The song feels half as fast as this">Half</button>
          <button type="button" className="btn btn-sm btn-secondary" disabled={bpm * 2 > 300} onClick={() => rescale(2)}
            title="The song feels twice as fast as this">Double</button>
        </div>
      )}
    </Popover>
  );
}

export function SongTools({ zoomed, busy, onZoom, onFit }: {
  zoomed: boolean; busy: string | null; onZoom: (factor: number) => void; onFit: () => void;
}) {
  const loopOn = useStore((s) => s.loopStartSec !== null);
  const toggleLoop = useStore((s) => s.toggleLoop);
  const metersOpen = useStore((s) => s.metersOpen);
  const setMetersOpen = useStore((s) => s.setMetersOpen);
  return (
    <div className="songtools">
      <CompareSwitch />
      <span className="songbusy" role="status">{busy}</span>
      <div className="toolrow" role="toolbar" aria-label="Listening and view">
        <button type="button" className="tool fold" aria-pressed={loopOn} onClick={() => toggleLoop()}
          title={loopOn ? 'Stop looping · L' : 'Repeat this part of the song. For any stretch, drag along the times under the waveform · L'}>
          <Icon name="loop" size={18} /><span className="toolword">Loop</span>
        </button>
        <Listening />
        <View />
        <button type="button" className="tool fold" aria-pressed={metersOpen} onClick={() => setMetersOpen(!metersOpen)}
          title={metersOpen ? 'Close the meters' : 'Show loudness, peaks and stereo as numbers while it plays'}>
          <Icon name="meters" size={18} /><span className="toolword">Meters</span>
        </button>
        <span className="toolgap" />
        <button type="button" className="tool square" aria-label="Zoom out" title="Zoom out · mouse wheel" disabled={!zoomed}
          onClick={() => onZoom(1.6)}><Icon name="minus" size={18} /></button>
        <button type="button" className="tool square" aria-label="Zoom in" title="Zoom in · mouse wheel"
          onClick={() => onZoom(1 / 1.6)}><Icon name="plus" size={18} /></button>
        <button type="button" className="tool square" aria-label="Show the whole song" title="Show the whole song" disabled={!zoomed}
          onClick={onFit}><Icon name="fit" size={18} /></button>
      </div>
    </div>
  );
}
