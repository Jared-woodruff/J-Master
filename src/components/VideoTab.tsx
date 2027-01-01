// The song as a video. The picture on the left is the video, moving with the
// music as the file will; everything beside it is what there is to choose.
// Which part of the song it shows is the loop over the waveform, so it is
// moved where the song is, and plays round as a short video does.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { engine } from '../audio/engine';
import { VIDEO_FPS } from '../audio/video';
import { Bars } from '../lib/video-bars';
import { BAR_COUNT, VIDEO_FONTS, VIDEO_LOOKS, VIDEO_SHAPES, drawPicture, sizeOf, type VideoShape } from '../lib/video-picture';
import { exportNames, typeName, useTyped } from '../lib/export-names';
import { mmss } from '../lib/tempo-text';
import { timecode } from '../lib/wave-math';
import { SHORT_SECS, cancelVideo, pickPart, pictureOf, readCover, saveVideo, shapeAhead, useVideo, videoRange, wholeSong } from '../state/video';
import { baseName, isPath } from '../state/files';
import { useStore } from '../state/store';
import { Seg } from './Choice';
import { CoverPicker } from './MetaFields';

const bridge = (window as any).jmaster;

export function VideoTab() {
  const exporting = useStore((s) => s.exporting);
  const typed = useTyped();
  const title = useStore((s) => exportNames(s, typed).title);
  const artist = useStore((s) => s.meta.artist);
  const shape = useStore((s) => s.videoShape);
  const look = useStore((s) => s.videoLook);
  const st = () => useStore.getState();
  const busy = exporting !== null;
  const art = useStore((s) => s.coverArt);
  const part = useStore((s) => videoRange(s).join(' '));
  // Anything changed, and the one on the disk is another video.
  useEffect(() => () => useVideo.setState({ saved: null }), [title, artist, shape, look, art, part]);
  return (
    <div className="exporttab videotab">
      <div className="videocols">
        <Preview title={title} artist={artist} />
        <div className="col">
          <Row label="Shape">
            <div className="shapes" role="group" aria-label="Shape">
              {VIDEO_SHAPES.map((v) => (
                <button key={v.id} type="button" className="placecard" aria-pressed={shape === v.id} disabled={busy} onClick={() => st().setVideo({ videoShape: v.id })}>
                  <ShapeMark shape={v.id} />
                  <span className="placename">{v.name}</span>
                  <span className="placetext">{v.hint}</span>
                </button>
              ))}
            </div>
          </Row>
          <Row label="Look">
            <Seg label="Look" value={look} disabled={busy} onPick={(id) => st().setVideo({ videoLook: id })}
              options={VIDEO_LOOKS.map((v) => ({ id: v.id, label: v.name, title: v.hint }))} />
          </Row>
          <Length disabled={busy} />
          <div className="videowords">
            <CoverPicker disabled={busy} small />
            <label className="field">
              <span>Title</span>
              <input type="text" value={title} disabled={busy} spellCheck={false} onChange={(e) => typeName({ title: e.target.value })} />
            </label>
            <label className="field">
              <span>Artist</span>
              <input type="text" value={artist} disabled={busy} spellCheck={false} onChange={(e) => st().setMeta('artist', e.target.value)} />
            </label>
          </div>
        </div>
      </div>
      <Foot />
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="field"><span>{label}</span>{children}</div>;

/** The outline of the shape itself. */
function ShapeMark({ shape }: { shape: VideoShape }) {
  const { width, height } = sizeOf(shape), k = 22 / Math.max(width, height);
  return <i className="shapemark" aria-hidden="true"><b style={{ width: width * k, height: height * k }} /></i>;
}

/** All of the song, or the loop: the buttons put it over the best part, and it can be dragged from there. */
function Length({ disabled }: { disabled: boolean }) {
  const all = useStore(wholeSong);
  const from = useStore((s) => videoRange(s)[0]);
  const to = useStore((s) => videoRange(s)[1]);
  const long = useStore((s) => s.source?.durationSec ?? 0);
  const sec = to - from;
  const value = all ? 0 : SHORT_SECS.find((n) => Math.abs(n - sec) < 0.05) ?? -1;
  return (
    <Row label="How much of the song">
      <div className="lengthrow">
        <Seg label="How much of the song" value={value} disabled={disabled} onPick={(n) => pickPart(n || null)}
          options={[{ id: 0, label: 'All of it' }, ...SHORT_SECS.filter((n) => n < long).map((n) => ({ id: n as number, label: `${n} seconds`, title: 'From where the loudest part starts' }))]} />
        <p className="note">{all ? 'For a part of it, loop that part in the song above.' : `From ${timecode(from, 1)} to ${timecode(to, 1)}. Drag the loop in the song above to move it.`}</p>
      </div>
    </Row>
  );
}

function Foot() {
  const exporting = useStore((s) => s.exporting);
  const steadying = useStore((s) => s.repairing !== null);
  const saved = useVideo((s) => s.saved);
  const shape = useStore((s) => s.videoShape);
  const from = useStore((s) => videoRange(s)[0]);
  const to = useStore((s) => videoRange(s)[1]);
  const { width, height } = sizeOf(shape);
  if (exporting) {
    const pct = Math.round(exporting.pct * 100);
    return (
      <footer className="exportbar">
        <div className="rendering">
          <span>{exporting.phase}</span><span className="num">{pct}%</span>
          <div className="progress-track" role="progressbar" aria-label="Saving the video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="progress-fill" style={{ width: `${exporting.pct * 100}%` }} />
          </div>
        </div>
        <button type="button" className="btn btn-xl btn-secondary" disabled={exporting.phase === 'Stopping'} onClick={cancelVideo}>Cancel</button>
      </footer>
    );
  }
  return (
    <footer className="exportbar">
      {saved
        ? <p className="landing" title={saved.path}>Saved as {baseName(saved.path)}, {saved.text}.</p>
        : <p className="landing">MP4, {width} × {height}, {mmss(to - from + 0.01)} long, with the sound of your master.</p>}
      {saved && isPath(saved.path) && bridge?.showInFolder && <button type="button" className="btn btn-xl btn-secondary" onClick={() => bridge.showInFolder(saved.path)}>Show in folder</button>}
      <button type="button" className="btn btn-xl btn-accent" disabled={steadying} onClick={() => void saveVideo()}>Save the video</button>
    </footer>
  );
}

/** The video at the size there is room for. While the song plays it moves with it; else it stands where the song does. */
function Preview({ title, artist }: { title: string; artist: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shape = useStore((s) => s.videoShape);
  const look = useStore((s) => s.videoLook);
  const art = useStore((s) => s.coverArt);
  const landed = useStore((s) => s.masterEstimate);
  const from = useStore((s) => videoRange(s)[0]);
  const to = useStore((s) => videoRange(s)[1]);
  const [cover, setCover] = useState<Awaited<ReturnType<typeof readCover>> | null>(null);
  const [fonts, setFonts] = useState(false);
  useEffect(() => {
    let on = true;
    void readCover(art).then((c) => { if (on) setCover(c); });
    return () => { on = false; };
  }, [art]);
  useEffect(() => { void Promise.all(VIDEO_FONTS.map((f) => document.fonts.load(f, 'A'))).then(() => setFonts(true)); }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const heights = useMemo(() => shapeAhead([from, to]), [from, to, landed]);
  const { width, height } = sizeOf(shape);

  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext('2d', { alpha: false });
    if (!el || !ctx || !cover || !fonts) return;
    const picture = { ...pictureOf(title, artist, cover), shape: heights };
    const bars = new Bars(BAR_COUNT, engine.sampleRate);
    let raf = 0, last = performance.now(), drawn = '';
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const s = useStore.getState();
      const w = Math.round(el.clientWidth * devicePixelRatio), h = Math.round(el.clientHeight * devicePixelRatio);
      const sec = Math.max(0, Math.min(to - from, (s.playing ? engine.heardSec() ?? s.playheadSec : s.playheadSec) - from));
      const heard = s.playing ? engine.readScope() : null;
      const key = `${w} ${h} ${sec}`;
      if (w === 0 || (!heard && key === drawn)) return;
      if (heard && now - last < 1000 / VIDEO_FPS - 4) return;
      drawn = key;
      const lufs = s.masterEstimate?.measured ? s.masterEstimate.lufs : s.targetLufs;
      const level = heard ? bars.read(heard.l, heard.r, 0, lufs, (now - last) / 1000) : bars.rest(engine.processedPreview?.averageDb ?? engine.readAverageDb(), lufs);
      last = now;
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
      ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
      drawPicture(ctx, shape, look, picture, { done: sec / Math.max(0.001, to - from), sec, bars: level });
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [cover, fonts, title, artist, heights, shape, look, from, to, width, height]);

  return (
    <div className="videobox"><button type="button" className="videopreview" style={{ '--ratio': width / height } as CSSProperties} title="Click to play or pause" aria-label="The video. Play or pause"
      onClick={() => {
        const s = useStore.getState();
        // It starts with its own first second, not with wherever the song was left.
        if (!s.playing && (s.playheadSec < from - 0.05 || s.playheadSec > to - 0.05)) s.seekSec(from);
        s.togglePlay();
      }}>
      <canvas ref={canvas} />
    </button></div>
  );
}
