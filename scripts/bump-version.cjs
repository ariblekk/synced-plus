// Bump the app version everywhere it is declared.
// Usage: node scripts/bump-version.cjs <X.Y.Z>
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const next = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(next || '')) {
  console.error('Usage: node scripts/bump-version.cjs <X.Y.Z>');
  process.exit(1);
}

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const write = (rel, content) => fs.writeFileSync(path.join(root, rel), content);

const files = ['package.json', 'src-tauri/Cargo.toml', 'src-tauri/tauri.conf.json', 'src/js/index.js'];
const versions = files.map(rel => {
  const content = read(rel);
  const match = content.match(/"version":\s*"(\d+\.\d+\.\d+)"|^version\s*=\s*"(\d+\.\d+\.\d+)"|CURRENT_VERSION\s*=\s*"(\d+\.\d+\.\d+)"/m);
  if (!match) throw new Error(`No version field found in ${rel}`);
  return { rel, content, current: match[1] || match[2] || match[3] };
});

const distinct = [...new Set(versions.map(v => v.current))];
if (distinct.length !== 1) {
  console.error(`Version mismatch across files: ${distinct.join(', ')}. Sync them manually first.`);
  process.exit(1);
}
const [current] = distinct;
if (current === next) {
  console.log(`Already at ${next}.`);
  process.exit(0);
}

for (const { rel, content, current: cur } of versions) {
  const updated = content
    .replace(`"version": "${cur}"`, `"version": "${next}"`)
    .replace(`version = "${cur}"`, `version = "${next}"`)
    .replace(`CURRENT_VERSION = "${cur}"`, `CURRENT_VERSION = "${next}"`);
  if (updated === content) throw new Error(`Failed to update version in ${rel}`);
  write(rel, updated);
  console.log(`${rel}: ${cur} -> ${next}`);
}
console.log('Done. Remember to add a CHANGELOG.md entry.');
