// The kind of file a master is saved as, for one song and for several: the
// format, and folded away under it what that format leaves to choose. What
// it stands at is right for nearly everybody, and is said without opening it.
import { useStore } from '../state/store';
import { EXPORT_RATES, type ExportFormat } from '../audio/encode';
import { Seg, type Option } from './Choice';

export const FORMATS: readonly { id: ExportFormat; name: string; text: string }[] = [
  { id: 'wav', name: 'WAV', text: 'Full quality, what stores ask for' },
  { id: 'flac', name: 'FLAC', text: 'Full quality at half the size' },
  { id: 'mp3', name: 'MP3', text: 'Small, plays everywhere' },
  { id: 'opus', name: 'Opus', text: 'Smaller still, for newer players' },
];

export function FormatPicker({ disabled, compact = false }: { disabled: boolean; compact?: boolean }) {
  const format = useStore((s) => s.exportFormat);
  const depth = useStore((s) => s.exportBitDepth);
  const rate = useStore((s) => s.exportRate);
  const dither = useStore((s) => s.exportDither);
  const mp3 = useStore((s) => s.exportMp3Kbps);
  const opus = useStore((s) => s.exportOpusKbps);
  const st = () => useStore.getState();
  const lossless = format === 'wav' || format === 'flac';
  const khz = rate === 44100 ? '44.1 kHz' : '48 kHz';
  const quality = lossless ? `${depth}-bit, ${khz}` : format === 'mp3' ? `${mp3} kbps, ${khz}` : `${opus} kbps`;

  return (
    <>
      {compact ? (
        <Field label="Format">
          <Seg label="Format" value={format} disabled={disabled} onPick={(f) => st().setExportFormat(f)}
            options={FORMATS.map((f) => ({ id: f.id, label: f.name, title: f.text }))} />
        </Field>
      ) : (
        <div className="formats" role="group" aria-label="Format">
          {FORMATS.map((f) => (
            <button key={f.id} type="button" className="placecard" aria-pressed={format === f.id} disabled={disabled} onClick={() => st().setExportFormat(f.id)}>
              <span className="placename">{f.name}</span>
              <span className="placetext">{f.text}</span>
            </button>
          ))}
        </div>
      )}
      <details className="more">
        <summary title="Right as it is for stores, streaming and video. Open it for a CD, or for a smaller file">Quality: {quality}</summary>
        <div className="formatoptions">
          {lossless && (
            <Field label="Bit depth">
              <Seg label="Bit depth" value={depth} disabled={disabled} onPick={(d) => st().setExportBitDepth(d)} options={[
                { id: 16, label: '16', title: 'For a CD, and what the smallest stores take' },
                { id: 24, label: '24', title: 'The usual choice for stores and services' },
                ...(format === 'wav' ? [{ id: 32, label: '32 float', title: 'To work on in another program: nothing is rounded' } as const] : []),
              ] as Option<16 | 24 | 32>[]} />
            </Field>
          )}
          {format === 'mp3' && (
            <Field label="Quality">
              <Seg label="Quality" value={mp3} disabled={disabled} onPick={(k) => st().setExportMp3Kbps(k)}
                options={([320, 256, 192] as const).map((k) => ({ id: k, label: `${k} kbps` }))} />
            </Field>
          )}
          {format === 'opus' && (
            <Field label="Quality">
              <Seg label="Quality" value={opus} disabled={disabled} onPick={(k) => st().setExportOpusKbps(k)}
                options={([256, 192, 128] as const).map((k) => ({ id: k, label: `${k} kbps` }))} />
            </Field>
          )}
          {format !== 'opus' && (
            <Field label="Sample rate">
              <Seg label="Sample rate" value={rate} disabled={disabled} onPick={(r) => st().setExportRate(r)} options={EXPORT_RATES.map((r) => ({
                id: r, label: r === 44100 ? '44.1 kHz' : '48 kHz', title: r === 44100 ? 'For a CD, and what most stores list' : 'For video, and the rate J-Master works at',
              }))} />
            </Field>
          )}
          {lossless && depth === 16 && (
            <Field label="Dither">
              <Seg label="Dither" value={dither} disabled={disabled} onPick={(d) => st().setExportDither(d)} options={[
                { id: 'tpdf', label: 'Plain', title: 'The safe choice, right for anything that will be worked on again' },
                { id: 'shaped', label: 'Shaped', title: 'Moves the last trace of noise to where the ear hears it least. For the final file only' },
              ]} />
            </Field>
          )}
        </div>
      </details>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="field"><span>{label}</span>{children}</div>;
}
