// Checks a release the way J-Master's update check does: the signed list
// (J-Master-release.json) against the key pinned in the app, then every
// file it names, byte for byte. scripts/release.ps1 runs it on each new
// release; it works just as well on a release downloaded from GitHub:
//
//   node scripts/verify-release.mjs <folder holding the release files>
//
// It runs the app's own TypeScript as it is, so it needs Node 22.18+ or 23.6+.
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { MANIFEST_NAME, readManifest } from '../electron/release-manifest.ts';
import { RELEASE_KEYS } from '../electron/release-key.ts';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/verify-release.mjs <folder holding the release files>');
  process.exit(2);
}

let release;
try {
  release = readManifest(readFileSync(join(dir, MANIFEST_NAME), 'utf8'), RELEASE_KEYS.map((k) => k.pem));
} catch (err) {
  console.error(`${MANIFEST_NAME}: ${err.message}`);
  process.exit(1);
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

let bad = 0;
for (const f of release.files) {
  const path = join(dir, f.name);
  let ok = false;
  try {
    ok = statSync(path).size === f.size && (await sha256(path)) === f.sha256;
  } catch { /* missing: not ok */ }
  if (!ok) bad++;
  console.log(`${ok ? 'ok ' : 'BAD'}  ${f.name}  ${f.size} bytes  sha256 ${f.sha256}`);
}
console.log(`J-Master ${release.version} (${release.date}): list signed by ${RELEASE_KEYS.map((k) => k.name).join(' / ')}, `
  + `${release.files.length - bad} of ${release.files.length} files match it.`);
process.exit(bad === 0 ? 0 : 1);
