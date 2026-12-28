// The Export step: what kind of file, what is written into it, and one
// button that saves it. The line beside the button says how loud the file
// will be before it is made; afterwards the same place says what was made.
import { useEffect } from 'react';
import { create } from 'zustand';
import { useStore, encodeOptionsFrom, masterFileName, masterSourceName, withFormatExt } from '../state/store';
import { effectiveBitDepth, type ExportFormat } from '../audio/encode';
import type { ExportStats } from '../audio/engine';
import { dbtpText, lufsText } from '../lib/level-text';
import { baseName, folderOf, isPath } from '../state/files';
import { Tick } from './Choice';
import { FORMATS, FormatPicker } from './FormatPicker';
import { Icon } from './Icon';
import { Landing } from './Loudness';
import { CoverPicker, MetaFields } from './MetaFields';

const bridge = (window as any).jmaster;
const megabytes = (bytes: number): string => (Number.isFinite(bytes) && bytes > 0 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : '');
const nameOf = (f: string): string => FORMATS.find((x) => x.id === f)?.name ?? f.toUpperCase();

/** "FLAC, 24-bit, 44.1 kHz" */
function kindOf(s: ExportStats): string {
  const rate = `${+(s.sampleRate / 1000).toFixed(1)} kHz`;
  if (s.format === 'mp3') return `MP3, ${s.mp3Kbps ?? 320} kbps, ${rate}`;
  if (s.format === 'opus') return `Opus, ${s.opusKbps ?? 192} kbps, ${rate}`;
  return `${nameOf(s.format)}, ${s.bitDepth === 32 ? '32-bit float' : `${s.bitDepth}-bit`}, ${rate}`;
}

/** The names typed for a song. Looking at another step, or at what was saved, doesn't forget them; another song has its own. */
interface Typed { song: string; file: string | null; title: string | null }
const useTyped = create<Typed>(() => ({ song: '', file: null, title: null }));

export function ExportTab() {
  const saved = useStore((s) => s.exportStats !== null);
  const format = useStore((s) => s.exportFormat);
  const name = useStore(masterSourceName);
  // Until one is typed, the file is called after the song and its quality.
  const usual = useStore((s) => masterFileName(masterSourceName(s), encodeOptionsFrom(s)));
  // (Its tempo steadied, it is still the same song.)
  const song = useStore((s) => `${s.trackPath ?? ''}|${masterSourceName(s)}`);
  const file = useTyped((t) => (t.song === song ? t.file : null));
  const title = useTyped((t) => (t.song === song ? t.title : null));
  const type = (p: Partial<Typed>) => useTyped.setState((t) => ({ file: null, title: null, ...(t.song === song ? t : {}), song, ...p }));

  // Another format: a name typed by hand only changes its ending. One that was emptied is the usual one again.
  useEffect(() => {
    if (file !== null) type({ file: file.trim() ? withFormatExt(file, format) : null });
    // `file` is read, not watched: typing must not rename.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [format]);

  if (saved) return <Saved />;
  return (
    <Form file={file ?? usual} onFile={(v) => type({ file: v })}
      title={title ?? name.replace(/\.[^.]+$/, '')} onTitle={(v) => type({ title: v })} />
  );
}

function Form({ file, onFile, title, onTitle }: { file: string; onFile: (v: string) => void; title: string; onTitle: (v: string) => void }) {
  const exporting = useStore((s) => s.exporting);
  const steadying = useStore((s) => s.repairing !== null);
  const format = useStore((s) => s.exportFormat);
  const extras = useStore((s) => s.exportExtras.filter((f) => f !== s.exportFormat).length);
  const busy = exporting !== null;
  return (
    <div className="exporttab">
      <div className="cols">
        <section className="col">
          <h3>File</h3>
          <FormatPicker disabled={busy} />
          <AlsoSave disabled={busy} />
          {(format === 'mp3' || format === 'opus') && !busy && <HearIt />}
          <label className="field">
            <span>File name</span>
            <input type="text" value={file} disabled={busy} spellCheck={false} onChange={(e) => onFile(e.target.value)} />
          </label>
        </section>
        <section className="col">
          <h3>Song details</h3>
          <div className="details">
            <CoverPicker disabled={busy} />
            <div className="fields">
              <label className="field">
                <span>Title</span>
                <input type="text" value={title} disabled={busy} spellCheck={false} onChange={(e) => onTitle(e.target.value)} />
              </label>
              <MetaFields disabled={busy} />
            </div>
          </div>
          {!busy && <Recent />}
        </section>
      </div>
      <footer className="exportbar">
        {exporting ? (
          <div className="rendering">
            <span>{exporting.phase}</span><span className="num">{Math.round(exporting.pct * 100)}%</span>
            <div className="progress-track" role="progressbar" aria-label="Saving the master" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(exporting.pct * 100)}>
              <div className="progress-fill" style={{ width: `${exporting.pct * 100}%` }} />
            </div>
          </div>
        ) : <Landing />}
        <button type="button" className="btn btn-xl btn-accent" disabled={busy || steadying || !file.trim()}
          onClick={() => void useStore.getState().startExport(file.trim(), title.trim())}>
          {busy ? 'Saving…' : extras > 0 ? `Save ${extras + 1} files` : 'Save the master'}
        </button>
      </footer>
    </div>
  );
}

/** More formats from the same render. */
function AlsoSave({ disabled }: { disabled: boolean }) {
  const format = useStore((s) => s.exportFormat);
  const extras = useStore((s) => s.exportExtras);
  const mp3 = useStore((s) => s.exportMp3Kbps);
  const opus = useStore((s) => s.exportOpusKbps);
  const depth = useStore((s) => s.exportBitDepth);
  const text = (f: ExportFormat): string => {
    const o = encodeOptionsFrom({ ...useStore.getState(), exportFormat: f });
    return f === 'mp3' ? `MP3, ${mp3} kbps` : f === 'opus' ? `Opus, ${opus} kbps` : `${nameOf(f)}, ${effectiveBitDepth({ ...o, bitDepth: depth, format: f })}-bit`;
  };
  return (
    <div className="field">
      <span>Save this as well</span>
      <div className="ticks">
        {FORMATS.filter((f) => f.id !== format).map((f) => (
          <Tick key={f.id} label={text(f.id)} on={extras.includes(f.id)} disabled={disabled} onChange={() => useStore.getState().toggleExportExtra(f.id)} />
        ))}
      </div>
    </div>
  );
}

/** What a small format does to the loudest part, against the master itself. */
function HearIt() {
  const audition = useStore((s) => s.audition);
  const format = useStore((s) => nameOf(s.exportFormat));
  const st = () => useStore.getState();
  if (!audition.active) {
    return (
      <div className="field">
        <span>Hear the difference</span>
        <button type="button" className="btn btn-secondary" disabled={audition.busy} onClick={() => void st().startAudition()}
          title={`The loudest part of the song, as ${format} and as the master, to switch between`}>
          <Icon name="play" size={16} />{audition.busy ? 'Getting it ready…' : `Play the ${format}`}
        </button>
      </div>
    );
  }
  return (
    <div className="field">
      <span>Hear the difference</span>
      <div className="hearit">
        <div className="seg" role="group" aria-label="What plays">
          <button type="button" className={audition.mode === 'codec' ? 'on' : ''} aria-pressed={audition.mode === 'codec'} onClick={() => st().setAuditionMode('codec')}>{format}</button>
          <button type="button" className={audition.mode === 'master' ? 'on' : ''} aria-pressed={audition.mode === 'master'} onClick={() => st().setAuditionMode('master')}>Master</button>
        </div>
        <button type="button" className="btn btn-ghost" onClick={() => st().stopAudition()}><Icon name="stop" size={16} />Stop</button>
      </div>
    </div>
  );
}

function Recent() {
  const history = useStore((s) => s.exportHistory);
  if (history.length === 0) return null;
  return (
    <details className="more">
      <summary>Saved before</summary>
      <ul className="recent">
        {history.slice(0, 8).map((h, i) => (
          <li key={`${h.when}-${i}`}>
            <span className="recentname" title={h.path ?? h.name}>{h.name}</span>
            <span className="num">{lufsText(h.lufs)}</span>
            {h.path && bridge?.showInFolder && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => bridge.showInFolder(h.path)}>Show in folder</button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Saved() {
  const stats = useStore((s) => s.exportStats)!;
  const savedTo = useStore((s) => s.exportSavedTo);
  const extras = useStore((s) => s.exportExtrasSaved);
  const hasReport = useStore((s) => s.lastExport !== null);
  const st = () => useStore.getState();
  const limit = stats.ceilingDb ?? st().ceilingDb;
  const over = stats.codecPeakDb !== undefined && stats.codecPeakDb > limit + 0.2;
  const notes = [
    stats.loudnessMeasured === false ? 'The song is too quiet to measure, so its loudness was left as it is.'
      : stats.targetReached === false ? `It stops short of ${lufsText(stats.targetLufs ?? st().targetLufs)}: the peak limit won’t let it get any louder.` : '',
    over ? `As ${nameOf(stats.format)} its peaks reach ${dbtpText(stats.codecPeakDb!)}, over the limit. A lower peak limit in Loudness gives it room.` : '',
  ].filter(Boolean);
  return (
    <div className="savedtab">
      <Icon name="check" size={40} />
      <h3 className="display">Saved</h3>
      <ul className="savedfiles">
        {savedTo && <li title={savedTo}>{baseName(savedTo)}</li>}
        {extras.map((p) => <li key={p} title={p}>{baseName(p)}</li>)}
      </ul>
      {savedTo && isPath(savedTo) && <p className="note">in {folderOf(savedTo)}</p>}
      {notes.map((n) => <p key={n} className="note warn">{n}</p>)}
      <div className="savedgo">
        {savedTo && isPath(savedTo) && bridge?.showInFolder && (
          <button type="button" className="btn btn-lg btn-accent" onClick={() => bridge.showInFolder(savedTo)}>Show in folder</button>
        )}
        {hasReport && (
          <button type="button" className="btn btn-lg btn-secondary" onClick={() => void st().saveReport()}
            title="One page with everything that was measured and done, and how each service will play it">Save a report</button>
        )}
        <button type="button" className="btn btn-lg btn-ghost" onClick={() => st().clearExport()}>Save another</button>
      </div>
      <details className="more">
        <summary>What was measured</summary>
        <dl className="facts">
          <Fact name="Loudness" value={lufsText(stats.integratedLufs, 2)} />
          <Fact name="True peak" value={dbtpText(stats.truePeakDb, 2)} />
          {stats.codecPeakDb !== undefined && <Fact name={`True peak as ${nameOf(stats.format)}`} value={dbtpText(stats.codecPeakDb, 2)} />}
          {stats.lra !== undefined && <Fact name="Loudness range" value={`${stats.lra.toFixed(1)} LU`} />}
          {stats.lra !== undefined && <Fact name="Peak to loudness" value={`${(stats.plr ?? stats.truePeakDb - stats.integratedLufs).toFixed(1)} dB`} />}
          <Fact name="Most the limiter took off" value={`${stats.limiterMaxGrDb.toFixed(1)} dB`} />
          {(stats.clipMaxGrDb ?? 0) > 0.05 && <Fact name="Most the clipping took off" value={`${(stats.clipMaxGrDb ?? 0).toFixed(1)} dB`} />}
          <Fact name="Gain" value={`${stats.appliedGainDb >= 0 ? '+' : '−'}${Math.abs(stats.appliedGainDb).toFixed(2)} dB`} />
          <Fact name="Format" value={kindOf(stats)} />
          <Fact name="Size" value={megabytes(stats.bytes)} />
        </dl>
      </details>
    </div>
  );
}

const Fact = ({ name, value }: { name: string; value: string }) => <div><dt>{name}</dt><dd className="num">{value}</dd></div>;
