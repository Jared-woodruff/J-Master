// The signed release list the update check reads: believed only when a
// pinned key signed it, and only for a J-Master release's own files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import {
  MANIFEST_CONTEXT, ManifestError, compareVersions, readManifest, releaseFileName, type ManifestProblem,
} from '../electron/release-manifest';
import { RELEASE_KEYS } from '../electron/release-key';

const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-87');
  return { pem: publicKey.export({ type: 'spki', format: 'pem' }) as string, privateKey };
};
const ours = pair();
const theirs = pair();

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

function release(version = '3.1.0', edit?: (m: any) => void): string {
  const m: any = {
    app: 'J-Master',
    version,
    tag: `v${version}`,
    date: '2026-12-21',
    files: (['x64', 'arm64'] as const).flatMap((arch) => (['setup', 'portable'] as const).map((kind) => ({
      name: releaseFileName(version, arch, kind), arch, kind, size: 120_000_000, sha256: sha(`${arch}-${kind}`),
    }))),
  };
  edit?.(m);
  return JSON.stringify(m);
}

/** A list as the release script writes it. */
function envelope(manifest: string, key: KeyObject = ours.privateKey, context = MANIFEST_CONTEXT): string {
  const signature = sign(null, Buffer.from(manifest, 'utf8'), { key, context: Buffer.from(context, 'utf8') });
  return JSON.stringify({ manifest, signature: signature.toString('base64'), signer: 'test', algorithm: 'ML-DSA-87', context }, null, 2);
}

function rejects(text: string, problem: ManifestProblem, keys = [ours.pem]) {
  assert.throws(() => readManifest(text, keys), (e: unknown) => e instanceof ManifestError && e.problem === problem);
}

test('a list signed with a pinned key gives the release and every file of it', () => {
  const r = readManifest(envelope(release('3.1.0')), [ours.pem]);
  assert.equal(r.version, '3.1.0');
  assert.equal(r.tag, 'v3.1.0');
  assert.equal(r.date, '2026-12-21');
  assert.deepEqual(r.files.map((f) => f.name), [
    'J-Master-Setup-3.1.0-x64.exe', 'J-Master-3.1.0-portable-x64.exe',
    'J-Master-Setup-3.1.0-arm64.exe', 'J-Master-3.1.0-portable-arm64.exe',
  ]);
  assert.equal(r.files[0].sha256, sha('x64-setup'));
});

test('any one of several pinned keys will do (a key change overlaps)', () => {
  assert.equal(readManifest(envelope(release()), [theirs.pem, ours.pem]).version, '3.1.0');
});

test('a list changed after signing is not believed', () => {
  const text = envelope(release());
  const env = JSON.parse(text);
  env.manifest = env.manifest.replace(sha('x64-setup'), sha('something else'));
  rejects(JSON.stringify(env), 'unsigned');
});

test('a list signed by anyone else, or for anything else, is not believed', () => {
  rejects(envelope(release(), theirs.privateKey), 'unsigned');
  rejects(envelope(release(), ours.privateKey, 'some other purpose'), 'unsigned');
  rejects(envelope(release(), ours.privateKey, ''), 'unsigned');
  rejects(envelope(release()), 'unsigned', [theirs.pem]);
  rejects(envelope(release()), 'unsigned', []);
  // A pinned key that isn't ML-DSA-87 never vouches for anything.
  const ed = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }) as string;
  rejects(envelope(release()), 'unsigned', [ed]);
});

test('a missing or cut-short signature is refused before anything is read', () => {
  const env = JSON.parse(envelope(release()));
  rejects(JSON.stringify({ ...env, signature: '' }), 'unsigned');
  rejects(JSON.stringify({ ...env, signature: env.signature.slice(0, 400) }), 'unsigned');
  rejects(JSON.stringify({ ...env, signature: 'not base64!' }), 'unsigned');
});

test('something that is not a release list at all (a Wi-Fi sign-in page) says so, not "unsigned"', () => {
  const env = JSON.parse(envelope(release()));
  rejects(JSON.stringify({ manifest: env.manifest }), 'unreadable');
  rejects('<html>Sign in to the hotel Wi-Fi</html>', 'unreadable');
  rejects('', 'unreadable');
  rejects('null', 'unreadable');
  rejects(' '.repeat(70 * 1024), 'unreadable');
});

test('a signed list that is not a J-Master release is still refused', () => {
  const bad: [string, (m: any) => void][] = [
    ['another app', (m) => { m.app = 'Something'; }],
    ['a version that is not x.y.z', (m) => { m.version = '3.1'; m.tag = 'v3.1'; }],
    ['a tag for another version', (m) => { m.tag = 'v9.9.9'; }],
    ['a file renamed', (m) => { m.files[0].name = 'setup.exe'; }],
    ['a file of another version', (m) => { m.files[1].name = 'J-Master-3.0.3-portable-x64.exe'; }],
    ['a path in a name', (m) => { m.files[0].name = '..\\J-Master-Setup-3.1.0-x64.exe'; }],
    ['a checksum that is not SHA-256', (m) => { m.files[0].sha256 = 'abc'; }],
    ['an empty file', (m) => { m.files[0].size = 0; }],
    ['a size that is not a whole number', (m) => { m.files[0].size = 1.5; }],
    ['an unknown architecture', (m) => { m.files[0].arch = 'ia32'; }],
    ['a file listed twice', (m) => { m.files[1] = { ...m.files[0] }; }],
    ['no files', (m) => { m.files = []; }],
    ['a bad date', (m) => { m.date = 'tomorrow'; }],
  ];
  for (const [why, edit] of bad) {
    assert.throws(() => readManifest(envelope(release('3.1.0', edit)), [ours.pem]),
      (e: unknown) => e instanceof ManifestError && e.problem === 'invalid', why);
  }
});

test('versions compare part by part, as numbers', () => {
  assert.ok(compareVersions('3.1.0', '3.0.3') > 0);
  assert.ok(compareVersions('3.10.0', '3.9.9') > 0);
  assert.ok(compareVersions('2.9.9', '3.0.0') < 0);
  assert.equal(compareVersions('3.1.0', '3.1.0'), 0);
});

test('the pinned key is the Jamware Records ML-DSA-87 key, unchanged', () => {
  assert.equal(RELEASE_KEYS.length, 1);
  const k = RELEASE_KEYS[0];
  assert.equal(k.name, 'Jamware Records');
  assert.equal(k.thumbprint, '8B7DB0092780E002ACD87FB8F457E82480361760');
  const key = createPublicKey(k.pem);
  assert.equal(key.asymmetricKeyType, 'ml-dsa-87');
  // The SubjectPublicKeyInfo's SHA-256, as the certificate in the store gives it.
  const spki = key.export({ type: 'spki', format: 'der' });
  assert.equal(createHash('sha256').update(spki).digest('hex'), '0354c0cc157b4107e6357ca2e71990ffca51cf0d7469ac98d97fb54836add781');
});
