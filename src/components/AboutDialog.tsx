// About: this build, the update check, who signs the builds, and the way
// to report a problem. Opened from the version in the title bar or the
// command palette.
import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from '../state/store';
import { useUpdates } from '../state/updates';
import { useSheetFocus } from '../lib/use-sheet-focus';

interface AboutInfo {
  version: string;
  arch: string;
  emulated: boolean;
  portable: boolean;
  windows: string;
  electron: string;
  chrome: string;
  keys: { name: string; thumbprint: string; issuer: string }[];
}

const REPO = 'https://github.com/Jared-woodruff/J-Master';
const bridge = () => (window as any).jmaster as Record<string, any> | undefined;
const openLink = (url: string) => { window.open(url, '_blank', 'noopener'); };

const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;

/** "JUST NOW", "12 MIN AGO", "5 H AGO", or the day. */
function ago(ms: number): string {
  if (!ms) return 'NEVER';
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return 'JUST NOW';
  if (min < 60) return `${min} MIN AGO`;
  if (min < 48 * 60) return `${Math.round(min / 60)} H AGO`;
  return new Date(ms).toISOString().slice(0, 10);
}

/** A thumbprint in fours, as it is easiest to compare by eye. */
const grouped = (hex: string) => hex.replace(/(.{4})(?=.)/g, '$1 ');

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="row">
      <span className="spec">{label}</span>
      <span className="leader" />
      <span className="spec-value" style={{ fontSize: 11, textAlign: 'right' }}>{children}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="about-section">
      <div className="boxlabel" style={{ borderTop: '1px solid var(--border-hairline)', paddingTop: 8, marginBottom: 6 }}>
        <span className="spec" style={{ color: 'var(--text-body)' }}>{title}</span>
      </div>
      {children}
    </section>
  );
}

export function AboutDialog() {
  const open = useStore((s) => s.aboutOpen);
  const openAbout = useStore((s) => s.openAbout);
  const u = useUpdates();
  const sheetRef = useSheetFocus<HTMLDivElement>(open);
  const [info, setInfo] = useState<AboutInfo | null>(null);
  const desktop = !!bridge()?.checkUpdate;

  useEffect(() => {
    if (!open || info) return;
    bridge()?.about?.().then((i: AboutInfo) => setInfo(i), () => {});
  }, [open, info]);

  if (!open) return null;

  const version = info?.version ?? __APP_VERSION__;
  const build = info
    ? `${info.arch.toUpperCase()}${info.emulated ? ' ON ARM64' : ''} · ${info.portable ? 'PORTABLE' : 'INSTALLED'}`
    : '';
  const pct = u.file && u.file.size > 0 ? Math.min(1, u.received / u.file.size) : 0;

  // An update once found stays shown while the next check is out.
  const found = u.phase === 'available' || u.phase === 'downloading' || u.phase === 'ready';
  let latest: string;
  if (found) latest = `${u.latest} · RELEASED ${u.date}`;
  else if (u.checking) latest = 'CHECKING…';
  else if (u.phase === 'current') latest = `UP TO DATE · ${u.latest}`;
  else if (u.phase === 'failed') latest = u.problem ?? 'CHECK FAILED';
  else latest = 'NOT CHECKED YET';

  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) openAbout(false); }}>
      <div className="dialog frame about" role="dialog" aria-modal="true" tabIndex={-1} ref={sheetRef}
        aria-label="About J-Master" style={{ width: 640 }}>
        <span className="xh tl">+</span><span className="xh tr">+</span>
        <span className="xh bl">+</span><span className="xh br">+</span>

        <div>
          <div className="display dtitle">J-Master</div>
          <div className="spec dsub">MASTERING CONSOLE · REV {version}{build && ` · ${build}`}</div>
        </div>

        <Section title="UPDATES">
          {desktop ? (
            <>
              <div className="statgrid">
                <Row label="LATEST">{latest}</Row>
                <Row label="LAST CHECKED">{ago(u.lastCheck)}</Row>
              </div>

              {u.phase === 'downloading' && u.file && (
                <div style={{ marginTop: 10 }}>
                  <div className="drow" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                    <span className="spec nw">DOWNLOADING {u.file.name.toUpperCase()}</span>
                    <span className="spec-value">{Math.round(pct * 100)}%</span>
                  </div>
                  <div className="progress-track" role="progressbar" aria-label="Download progress"
                    aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)}>
                    <div className="progress-fill" style={{ width: `${pct * 100}%` }} />
                  </div>
                </div>
              )}

              {u.phase === 'ready' && u.readyName && (
                <p className="about-note about-ok">
                  <span className="lamp run" /> {u.readyName} is in your Downloads folder and matches the
                  release signed by Jamware Records.{u.readyKind === 'setup'
                    ? ' Installing closes J-Master; the installer offers to start it again.'
                    : ' Replace your copy of the portable app with it.'}
                </p>
              )}

              {/* A download or check that failed while an update is on offer. */}
              {found && u.problem && (
                <p className="about-note about-bad" role="status"><span className="lamp fault" /> {u.problem}</p>
              )}

              {u.phase === 'available' && !u.file && (
                <p className="about-note">That release has no build for this PC. The release notes list what it has.</p>
              )}

              <p className="about-note">
                A check asks GitHub for the latest release's signed file list. Nothing about you or your
                music is sent. A new version is only offered when the list is signed by the Jamware Records
                key built into J-Master, and only installed once the download matches it.
              </p>

              <div className="drow about-actions">
                <button className={`btn btn-sm btn-toggle ${u.auto ? 'on' : ''}`} aria-pressed={u.auto}
                  onClick={() => u.setAuto(!u.auto)} title="Check by itself, once a day">
                  <span className={`lamp ${u.auto ? 'signal' : ''}`} />
                  CHECK DAILY
                </button>
                <span className="grow" />
                {/* Not once the update is here and checked: INSTALL needs the room,
                    and the palette's "Check for updates now" still works. */}
                {u.phase !== 'ready' && (
                  <button className="btn btn-sm btn-secondary" disabled={u.checking || u.phase === 'downloading'}
                    onClick={() => void u.check(true)}>CHECK NOW</button>
                )}
                {found && u.notes && (
                  <button className="btn btn-sm btn-secondary" onClick={() => openLink(u.notes!)}
                    title="The release page on GitHub, in your browser">RELEASE NOTES ↗</button>
                )}
                {u.phase === 'available' && u.file && (
                  <button className="btn btn-sm btn-accent" disabled={u.checking} onClick={() => void u.download()}>
                    DOWNLOAD · {mb(u.file.size)}
                  </button>
                )}
                {u.phase === 'downloading' && (
                  <button className="btn btn-sm btn-secondary" onClick={() => u.cancel()}>CANCEL</button>
                )}
                {u.phase === 'ready' && (
                  <button className="btn btn-sm btn-secondary" onClick={() => u.showInFolder()}>SHOW IN FOLDER</button>
                )}
                {u.phase === 'ready' && u.readyKind === 'setup' && (
                  <button className="btn btn-sm btn-accent" onClick={() => void u.install()}>INSTALL {u.latest}</button>
                )}
              </div>
            </>
          ) : (
            <p className="about-note">Updates are checked by the desktop app.</p>
          )}
        </Section>

        <Section title="SIGNED BUILDS">
          <div className="statgrid">
            {(info?.keys ?? []).map((k) => (
              <div key={k.thumbprint} className="statgrid">
                <Row label="PUBLISHER">{k.name.toUpperCase()}</Row>
                <Row label="THUMBPRINT"><span className="about-thumb">{grouped(k.thumbprint)}</span></Row>
                <Row label="ISSUED BY">{k.issuer.toUpperCase()}</Row>
              </div>
            ))}
          </div>
          <p className="about-note">
            The installer, the portable app, the uninstaller, and J-Master with its libraries are signed
            with this certificate. Microsoft's Direct3D compiler (d3dcompiler_47.dll) keeps Microsoft's own
            signature. Windows may still call the publisher unknown, because it doesn't know the JMW
            Software root by default. J-Master checks its own updates against this key either way.
          </p>
        </Section>

        <Section title="HELP">
          {info && (
            <div className="statgrid">
              <Row label="WINDOWS">{info.windows.toUpperCase()}</Row>
              <Row label="ENGINE">ELECTRON {info.electron} · CHROMIUM {info.chrome.split('.')[0]}</Row>
            </div>
          )}
          <p className="about-note">
            Report a problem opens a new issue on GitHub in your browser, with the versions above filled in.
            Nothing else is sent: describe what happened there yourself.
          </p>
          <div className="drow about-actions">
            {bridge()?.reportProblem && (
              <button className="btn btn-sm btn-secondary" onClick={() => bridge()!.reportProblem()}>REPORT A PROBLEM ↗</button>
            )}
            <button className="btn btn-sm btn-secondary" onClick={() => openLink(REPO)}>SOURCE ON GITHUB ↗</button>
            <span className="grow" />
            <button className="btn btn-secondary" onClick={() => openAbout(false)}>DONE</button>
          </div>
        </Section>

        <div className="spec about-legal">GPL-3.0 · © 2026 JMW SOFTWARE / JAMWARE RECORDS</div>
      </div>
    </div>
  );
}
