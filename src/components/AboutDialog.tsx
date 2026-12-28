// About: this copy, the update check, who signs the builds, and the way to
// report a problem. Opened from Help or the search.
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { useUpdates } from '../state/updates';
import { Tick } from './Choice';
import { Sheet } from './Sheet';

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

/** "just now", "12 minutes ago", "5 hours ago", or the day. */
function ago(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} ${min === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.round(min / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  return `on ${new Date(ms).toISOString().slice(0, 10)}`;
}

/** A thumbprint in fours, as it is easiest to compare by eye. */
const grouped = (hex: string) => hex.replace(/(.{4})(?=.)/g, '$1 ');

export function AboutDialog() {
  const open = useStore((s) => s.aboutOpen);
  return open ? <About /> : null;
}

function About() {
  const [info, setInfo] = useState<AboutInfo | null>(null);
  useEffect(() => { bridge()?.about?.().then((i: AboutInfo) => setInfo(i), () => {}); }, []);
  const version = info?.version ?? __APP_VERSION__;
  return (
    <Sheet title="J-Master" className="about" onClose={() => useStore.getState().openAbout(false)}
      lead={`Version ${version}${info?.portable ? ', the portable app' : ''}`}>
      {bridge()?.checkUpdate ? <Updates /> : <p className="note">Updates are checked by the desktop app.</p>}

      <section>
        <h2>Help</h2>
        <p>Something wrong, or an idea? The report opens on GitHub in your browser, with the versions of J-Master and Windows filled in. Nothing else is sent: you write what happened.</p>
        <div className="drow">
          {bridge()?.reportProblem && <button type="button" className="btn btn-secondary" onClick={() => bridge()!.reportProblem()}>Report a problem</button>}
          <button type="button" className="btn btn-ghost" onClick={() => openLink(REPO)}>See the source code</button>
        </div>
      </section>

      <details className="more">
        <summary>About this copy</summary>
        <dl className="facts">
          {info && (
            <>
              <div><dt>Made for</dt><dd>{info.arch}{info.emulated ? ', running on ARM64' : ''}</dd></div>
              <div><dt>Windows</dt><dd>{info.windows}</dd></div>
              <div><dt>Runs on</dt><dd>Electron {info.electron}, Chromium {info.chrome.split('.')[0]}</dd></div>
            </>
          )}
          {(info?.keys ?? []).map((k) => [
            <div key={k.thumbprint}><dt>Signed by</dt><dd>{k.name}, certificate from {k.issuer}</dd></div>,
            <div key={`${k.thumbprint}-t`}><dt>Thumbprint</dt><dd className="about-thumb">{grouped(k.thumbprint)}</dd></div>,
          ])}
        </dl>
        <p className="note">
          The installer, the portable app, the uninstaller, and J-Master with its libraries carry this signature. Microsoft’s Direct3D compiler
          (d3dcompiler_47.dll) keeps Microsoft’s own. Windows may still call the publisher unknown, because it doesn’t know the JMW Software
          root by default. J-Master checks its own updates against this certificate either way.
        </p>
        <p className="note">The marks of the streaming services come from Simple Icons and belong to their owners.</p>
      </details>

      <p className="note">Free software under the GPL 3.0. © 2026 JMW Software and Jamware Records.</p>
    </Sheet>
  );
}

function Updates() {
  const u = useUpdates();
  const pct = u.file && u.file.size > 0 ? Math.min(1, u.received / u.file.size) : 0;
  // An update once found stays shown while the next check is out.
  const found = u.phase === 'available' || u.phase === 'downloading' || u.phase === 'ready';
  const said = found ? `J-Master ${u.latest} is out, from ${u.date}.`
    : u.checking ? 'Checking…'
    : u.phase === 'current' ? 'You have the newest version.'
    : u.phase === 'failed' ? `${u.problem ?? 'The check failed'}.`
    : 'Not checked yet.';

  return (
    <section>
      <h2>Updates</h2>
      <p role="status">{said}{!found && !u.checking && u.lastCheck > 0 && <span className="note"> Checked {ago(u.lastCheck)}.</span>}</p>
      {u.phase === 'downloading' && u.file && (
        <div className="rendering">
          <span>Downloading</span><span className="num">{Math.round(pct * 100)}%</span>
          <div className="progress-track" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)}>
            <div className="progress-fill" style={{ width: `${pct * 100}%` }} />
          </div>
        </div>
      )}
      {u.phase === 'ready' && u.readyName && (
        <p>
          {u.readyName} is in your Downloads folder, and it is the one Jamware Records signed.{' '}
          {u.readyKind === 'setup' ? 'Installing closes J-Master. The installer can start it again.' : 'Put it in the place of the copy you have.'}
        </p>
      )}
      {/* A download or check that failed while an update is on offer. */}
      {found && u.problem && <p className="note warn" role="status">{u.problem}.</p>}
      {u.phase === 'available' && !u.file && <p className="note">There is no build of it for this PC. The page of the release lists what there is.</p>}
      <div className="drow">
        {u.phase === 'available' && u.file && (
          <button type="button" className="btn btn-accent" disabled={u.checking} onClick={() => void u.download()}>Download it, {mb(u.file.size)}</button>
        )}
        {u.phase === 'downloading' && <button type="button" className="btn btn-secondary" onClick={() => u.cancel()}>Stop</button>}
        {u.phase === 'ready' && u.readyKind === 'setup' && (
          <button type="button" className="btn btn-accent" onClick={() => void u.install()}>Install {u.latest}</button>
        )}
        {u.phase === 'ready' && <button type="button" className="btn btn-secondary" onClick={() => u.showInFolder()}>Show in folder</button>}
        {!found && <button type="button" className="btn btn-secondary" disabled={u.checking} onClick={() => void u.check(true)}>Check now</button>}
        {found && u.notes && (
          <button type="button" className="btn btn-ghost" onClick={() => openLink(u.notes!)} title="Opens the release on GitHub, in your browser">What is new</button>
        )}
        <Tick label="Check every day" on={u.auto} onChange={(on) => u.setAuto(on)} />
      </div>
      <p className="note">
        A check asks GitHub for the signed list of files of the newest release. Nothing about you or your music is sent, and only an update
        with the right signature is ever installed.
      </p>
    </section>
  );
}
