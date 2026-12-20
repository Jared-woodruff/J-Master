// A release's own list of its files: J-Master-release.json, published with
// every release and signed with the Jamware Records code-signing key
// (ML-DSA-87). The update check reads nothing from a release until this
// signature checks out against a key pinned in the app, and an installer
// is only offered once its size and SHA-256 match the list.
//
// No imports beyond node:crypto, and only type syntax TypeScript can erase:
// scripts/verify-release.mjs runs this file as it is, so the release
// script checks a new list with the very code the app will use.
import { createPublicKey, verify } from 'node:crypto';

export const MANIFEST_NAME = 'J-Master-release.json';
/** Signed into every list, so a signature made for anything else never passes as one. */
export const MANIFEST_CONTEXT = 'J-Master release manifest v1';
/** Far more than a list will ever need; anything longer is not one. */
export const MAX_MANIFEST_BYTES = 64 * 1024;
const ML_DSA_87_SIGNATURE_BYTES = 4627;

export type Arch = 'x64' | 'arm64';
export type Kind = 'setup' | 'portable';

export interface ReleaseFile {
  name: string;
  arch: Arch;
  kind: Kind;
  size: number;
  sha256: string;
}

export interface Release {
  version: string;
  tag: string;
  /** Release day, YYYY-MM-DD. */
  date: string;
  files: ReleaseFile[];
}

/**
 * 'unreadable': not a release list at all (a sign-in page on hotel Wi-Fi,
 * a proxy's error). 'unsigned': shaped like one, but no pinned key signed
 * it. 'invalid': signed, but not a list this app can use.
 */
export type ManifestProblem = 'unreadable' | 'unsigned' | 'invalid';

export class ManifestError extends Error {
  readonly problem: ManifestProblem;
  constructor(problem: ManifestProblem, message: string) {
    super(message);
    this.name = 'ManifestError';
    this.problem = problem;
  }
}

/** The file name electron-builder gives each build (see "artifactName" in package.json). */
export function releaseFileName(version: string, arch: Arch, kind: Kind): string {
  return kind === 'setup' ? `J-Master-Setup-${version}-${arch}.exe` : `J-Master-${version}-portable-${arch}.exe`;
}

const VERSION = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/;

export function isVersion(v: unknown): v is string {
  return typeof v === 'string' && VERSION.test(v);
}

/** Below zero when a is older than b, zero when the same, above zero when newer. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The bytes a list's signature covers. */
export function manifestBytes(manifest: string): Buffer {
  return Buffer.from(manifest, 'utf8');
}

/**
 * Checks a downloaded J-Master-release.json and returns the release it
 * describes. Throws a ManifestError unless one of `keys` (PEM public keys)
 * signed it and every field is what a J-Master release has.
 */
export function readManifest(text: string, keys: readonly string[]): Release {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_MANIFEST_BYTES) {
    throw new ManifestError('unreadable', 'not a release list');
  }
  let envelope: unknown;
  try { envelope = JSON.parse(text); } catch { throw new ManifestError('unreadable', 'not a release list'); }
  const env = envelope as { manifest?: unknown; signature?: unknown } | null;
  if (!env || typeof env !== 'object' || typeof env.manifest !== 'string' || typeof env.signature !== 'string') {
    throw new ManifestError('unreadable', 'not a release list');
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(env.signature)) throw new ManifestError('unsigned', 'no signature');
  const signature = Buffer.from(env.signature, 'base64');
  if (signature.length !== ML_DSA_87_SIGNATURE_BYTES) throw new ManifestError('unsigned', 'no signature');

  const data = manifestBytes(env.manifest);
  const context = Buffer.from(MANIFEST_CONTEXT, 'utf8');
  const trusted = keys.some((pem) => {
    try {
      const key = createPublicKey(pem);
      return key.asymmetricKeyType === 'ml-dsa-87' && verify(null, data, { key, context }, signature);
    } catch {
      return false;
    }
  });
  if (!trusted) throw new ManifestError('unsigned', 'not signed by the J-Master release key');

  // Signed: now its content is worth reading, and still checked field by field.
  let parsed: unknown;
  try { parsed = JSON.parse(env.manifest); } catch { throw new ManifestError('invalid', 'unreadable release list'); }
  const m = parsed as Record<string, unknown> | null;
  if (!m || typeof m !== 'object' || m.app !== 'J-Master') throw new ManifestError('invalid', 'not a J-Master release');
  const version = m.version;
  if (!isVersion(version)) throw new ManifestError('invalid', 'bad version');
  if (m.tag !== `v${version}`) throw new ManifestError('invalid', 'bad tag');
  const date = m.date;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ManifestError('invalid', 'bad date');
  if (!Array.isArray(m.files) || m.files.length === 0 || m.files.length > 8) throw new ManifestError('invalid', 'bad file list');

  const files: ReleaseFile[] = [];
  for (const raw of m.files as unknown[]) {
    const f = raw as Record<string, unknown> | null;
    const arch = f?.arch;
    const kind = f?.kind;
    if (arch !== 'x64' && arch !== 'arm64') throw new ManifestError('invalid', 'bad architecture');
    if (kind !== 'setup' && kind !== 'portable') throw new ManifestError('invalid', 'bad file kind');
    if (f!.name !== releaseFileName(version, arch, kind)) throw new ManifestError('invalid', 'bad file name');
    const size = f!.size;
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0 || size > 2 ** 31) {
      throw new ManifestError('invalid', 'bad file size');
    }
    const sha256 = f!.sha256;
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw new ManifestError('invalid', 'bad checksum');
    if (files.some((g) => g.arch === arch && g.kind === kind)) throw new ManifestError('invalid', 'file listed twice');
    files.push({ name: f!.name as string, arch, kind, size, sha256 });
  }
  return { version, tag: `v${version}`, date, files };
}
