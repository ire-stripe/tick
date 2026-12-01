// Downloads one pinned, licensed webfont at build time. No package scripts run.
const { execFileSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, join, resolve } = require('node:path');

const name = '@fontsource/dm-serif-display';
const version = '5.3.0';
const output = resolve(__dirname, '..', 'coming-soon');
if (!existsSync(join(output, 'index.html'))) throw new Error('Missing coming-soon/index.html');

const tmp = mkdtempSync(join(tmpdir(), 'tick-holding-font-'));
try {
  const manifest = JSON.parse(execFileSync('npm', [
    'pack', '--ignore-scripts', '--json', '--fetch-retries=1', '--fetch-timeout=20000',
    '--registry=https://registry.npmjs.org', `${name}@${version}`,
  ], { cwd: tmp, encoding: 'utf8', timeout: 55000 }));
  const pkg = manifest.length === 1 && manifest[0];
  if (!pkg || pkg.name !== name || pkg.version !== version || typeof pkg.filename !== 'string' ||
      basename(pkg.filename) !== pkg.filename || !/^fontsource-dm-serif-display-[\d.]+\.tgz$/.test(pkg.filename)) {
    throw new Error(`Unexpected package while obtaining ${name}@${version}`);
  }
  const tarball = join(tmp, pkg.filename);
  const list = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).split(/\r?\n/);
  const fontPath = 'package/files/dm-serif-display-latin-400-normal.woff2';
  const licensePath = list.find(file => /^package\/(license|ofl)(\.txt|\.md)?$/i.test(file));
  if (!list.includes(fontPath) || !licensePath) throw new Error('DM Serif Display font or its OFL license is missing');
  const readAsset = path => execFileSync('tar', ['-xOzf', tarball, path]);
  const font = readAsset(fontPath);
  const license = readAsset(licensePath);
  if (font.length < 48 || font.toString('ascii', 0, 4) !== 'wOF2' || font.readUInt32BE(8) !== font.length ||
      !/SIL OPEN FONT LICENSE/i.test(license.toString('utf8'))) {
    throw new Error('Invalid WOFF2 font or missing SIL Open Font License text');
  }
  const fonts = join(output, 'fonts');
  mkdirSync(fonts, { recursive: true });
  writeFileSync(join(fonts, 'dm-serif-display-latin-400.woff2'), font);
  writeFileSync(join(fonts, 'dm-serif-display-OFL.txt'), license);
  console.log(`Prepared ${name}@${version} regular Latin for same-origin serving.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
