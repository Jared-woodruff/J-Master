// ALBUM / CD — assemble the batch queue into a replication-ready package:
// one 44.1 kHz / 16-bit image WAV with frame-aligned tracks, a CUE sheet
// carrying CD-TEXT / ISRC / UPC, and a manifest. (Reorder tracks in BATCH.)
import type { CSSProperties } from 'react';
import { useStore, albumRuntimeSec, ean13, ISRC_RE } from '../state/store';
import { useSheetFocus } from '../lib/use-sheet-focus';
import { Phrases } from './Phrases';
import { baseName } from '../state/files';

/** A file name shown whole: wrapped onto a second line rather than cut. */
const WHOLE_NAME: CSSProperties = { maxWidth: 300, whiteSpace: 'normal', textAlign: 'right' };

export function AlbumDialog() {
  const open = useStore((s) => s.albumOpen);
  const items = useStore((s) => s.batchItems);
  const upc = useStore((s) => s.albumUpc);
  const gap = useStore((s) => s.albumGapSec);
  const assembling = useStore((s) => s.albumAssembling);
  const result = useStore((s) => s.albumResult);
  const dir = useStore((s) => s.batchDir);
  const meta = useStore((s) => s.meta);
  const openAlbum = useStore((s) => s.openAlbum);
  const setAlbumUpc = useStore((s) => s.setAlbumUpc);
  const setAlbumGap = useStore((s) => s.setAlbumGap);
  const setItemIsrc = useStore((s) => s.setItemIsrc);
  const chooseBatchDir = useStore((s) => s.chooseBatchDir);
  const assembleAlbum = useStore((s) => s.assembleAlbum);
  const dither = useStore((s) => s.exportDither);
  // As it will run on the disc: trims taken, gaps counted.
  const runtimeSec = useStore((s) => (s.albumOpen ? albumRuntimeSec(s) : 0));

  const sheetRef = useSheetFocus<HTMLDivElement>(open);

  if (!open) return null;

  const busy = assembling !== null;
  const hasBridge = Boolean((window as any).jmaster?.appendFile);
  // A full-length code whose check digit fails; a short one is still typing.
  const upcBad = upc.length >= 12 && !ean13(upc);
  // What the scan has measured so far, against what a disc holds (79:57).
  const known = items.filter((it) => it.durationSec !== undefined);
  const tooLong = runtimeSec > 79 * 60 + 57;
  const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const bridge = (window as any).jmaster;

  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) openAlbum(false); }}>
      <div className="dialog frame" role="dialog" aria-modal="true" tabIndex={-1} ref={sheetRef} aria-label="Album assembly" style={{ width: 560 }}>
        <span className="xh tl">+</span><span className="xh tr">+</span>
        <span className="xh bl">+</span><span className="xh br">+</span>

        <div>
          <div className="display dtitle">Album / CD</div>
          <div className="spec dsub">
            <Phrases text={`${meta.album ? meta.album.toUpperCase() : 'NO ALBUM NAME (SET IT IN BATCH)'} · ${items.length} ${items.length === 1 ? 'TRACK' : 'TRACKS'} · 44.1 KHZ / 16-BIT IMAGE + CUE`} />
          </div>
        </div>

        {!hasBridge && (
          <div className="spec" style={{ color: 'var(--fault-500)' }}>
            ALBUM ASSEMBLY REQUIRES THE DESKTOP APP.
          </div>
        )}

        <div className="drow">
          <span className="spec" style={{ width: 64 }}>UPC/EAN</span>
          <input type="text" value={upc} disabled={busy} placeholder="12 or 13 digits"
            aria-label="UPC or EAN barcode" aria-invalid={upcBad}
            className={upcBad ? 'invalid' : undefined}
            title={upcBad ? 'Not a valid UPC-A (12) or EAN-13 (13) barcode: the check digit doesn’t match' : 'The album’s barcode (CUE CATALOG)'}
            style={{ maxWidth: 140, flex: 'none' }} spellCheck={false}
            onChange={(e) => setAlbumUpc(e.target.value)} />
          <span className="spec" style={{ width: 46, textAlign: 'right' }}>GAP</span>
          <div className="stepper" role="group" aria-label="Gap between tracks">
            <button disabled={busy} aria-label="Shorter gap" onClick={() => setAlbumGap(gap - 0.5)}>−</button>
            <span className="val">{gap.toFixed(1)}s</span>
            <button disabled={busy} aria-label="Longer gap" onClick={() => setAlbumGap(gap + 0.5)}>+</button>
          </div>
          <span className="spec">BETWEEN TRACKS</span>
        </div>

        {items.length > 0 && (
          <div className="drow">
            <span className="spec" style={{ width: 64 }}>RUNTIME</span>
            <span className="spec-value" style={tooLong ? { color: 'var(--fault-500)' } : undefined}>
              {known.length === 0 ? 'MEASURING…' : `${clock(runtimeSec)}${known.length < items.length ? ' SO FAR' : ''} OF 79:57`}
              {tooLong ? ' · WON’T FIT ON A CD' : ''}
            </span>
            <span className="leader" />
            {/* No room beside the warning, and nothing to master until it fits. */}
            {!tooLong && (
              <span className="spec" title="Each track is mastered straight to 44.1 kHz / 16-bit: converted before the loudness solve, so the ceiling holds on the samples that go on the disc">
                MASTERED AT 44.1K / 16 · {dither === 'shaped' ? 'SHAPED' : 'TPDF'} DITHER
              </span>
            )}
          </div>
        )}

        <div className="batchlist" style={{ maxHeight: 220 }}>
          {items.length === 0 && (
            <div className="spec" style={{ padding: 'var(--space-4)', textAlign: 'center' }}>
              QUEUE TRACKS IN BATCH FIRST · ORDER THERE = ALBUM ORDER
            </div>
          )}
          {items.map((it, idx) => (
            <div key={it.id} className="batchrow">
              <span className="spec" style={{ width: 22 }}>{String(idx + 1).padStart(2, '0')}</span>
              <span className="bname" title={it.name}>{it.name.replace(/\.[^.]+$/, '')}</span>
              <span className="spec">ISRC</span>
              <input
                type="text" value={it.isrc ?? ''} disabled={busy}
                placeholder="CCXXXYYNNNNN" spellCheck={false}
                aria-label={`ISRC for ${it.name}`}
                aria-invalid={!!it.isrc && !ISRC_RE.test(it.isrc)}
                className={it.isrc && !ISRC_RE.test(it.isrc) ? 'invalid' : undefined}
                title={it.isrc && !ISRC_RE.test(it.isrc)
                  ? 'An ISRC is 12 characters: country (2 letters), registrant (3), year (2 digits), number (5 digits)'
                  : 'The track’s ISRC, written into the CUE sheet'}
                style={{ width: 128, flex: 'none', height: 22, fontSize: 10, padding: '0 6px' }}
                onChange={(e) => setItemIsrc(it.id, e.target.value)}
              />
            </div>
          ))}
        </div>

        {hasBridge && (
          <div className="drow">
            <span className="spec" style={{ width: 64 }}>OUTPUT</span>
            <span className="spec-value path-tail" style={{ flex: 1 }} title={dir ?? undefined}>
              <bdi>{dir ?? 'CHOOSE A FOLDER'}</bdi>
            </span>
            <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => void chooseBatchDir()}>CHOOSE</button>
          </div>
        )}

        {busy && assembling && (
          <div>
            <div className="drow" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
              <span className="spec">{assembling.phase}</span>
              <span className="spec-value">{Math.round(assembling.pct * 100)}%</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${assembling.pct * 100}%` }} />
            </div>
          </div>
        )}

        {result && (
          <div className="statgrid">
            {/* The file names whole: OUTPUT above shows the folder they are in. */}
            <div className="row">
              <span className="spec">IMAGE</span><span className="leader" />
              <span className="spec-value" style={WHOLE_NAME} title={result.imagePath}>
                <Phrases text={baseName(result.imagePath)} />
              </span>
            </div>
            <div className="row">
              <span className="spec">RUNTIME</span><span className="leader" />
              <span className="spec-value">{result.totalMin.toFixed(1)} MIN</span>
            </div>
            <div className="row">
              <span className="spec">CUE SHEET</span><span className="leader" />
              <span className="spec-value" style={WHOLE_NAME} title={result.cuePath}>
                <Phrases text={baseName(result.cuePath)} />
              </span>
            </div>
          </div>
        )}

        <div className="drow" style={{ justifyContent: 'flex-end', gap: 8 }}>
          {result && bridge?.showInFolder && (
            <button className="btn btn-secondary" onClick={() => bridge.showInFolder(result.imagePath)}
              title="Open the folder with the image selected">SHOW IN FOLDER</button>
          )}
          <button className="btn btn-secondary" disabled={busy} onClick={() => openAlbum(false)}>
            {result ? 'DONE' : 'CLOSE'}
          </button>
          {!result && (
            <button className="btn btn-accent" disabled={busy || items.length === 0 || !hasBridge || tooLong}
              onClick={() => void assembleAlbum()}>
              {busy ? 'ASSEMBLING…' : 'ASSEMBLE CD IMAGE →'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
