import { mkdir, readFile, readdir, copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const output = path.resolve('dist/licenses');
await mkdir(output, { recursive: true });
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const manifest = [];
for (const [directory, metadata] of Object.entries(lock.packages)) {
  if (!directory || metadata.dev) continue;
  const files = await readdir(directory).catch(() => []);
  const notices = files.filter((name) => /^(licen[sc]e|notice|copying)(\.|$)/i.test(name));
  const name = directory.split('node_modules/').at(-1);
  const destination = path.join(output, name.replaceAll('/', '__'));
  if (notices.length) {
    await mkdir(destination, { recursive: true });
    for (const notice of notices)
      await copyFile(path.join(directory, notice), path.join(destination, notice));
  }
  manifest.push({ name, version: metadata.version, license: metadata.license, notices });
}
await writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
await copyFile('THIRD_PARTY_NOTICES.md', path.join(output, 'THIRD_PARTY_NOTICES.md'));
console.log(`Preserved license metadata for ${manifest.length} runtime packages.`);
