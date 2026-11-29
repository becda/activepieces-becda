// Builds the piece the way Activepieces ships its own pieces: one bundled file,
// src/index.js, with no runtime dependencies. Output: dist/package (the npm package)
// and, with --pack, dist/<name>-<version>.tgz (the file for "Install piece").
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = join(root, 'dist', 'package');

rmSync(join(root, 'dist'), { recursive: true, force: true });
mkdirSync(join(out, 'src'), { recursive: true });

await build({
  entryPoints: [join(root, 'src', 'index.ts')],
  outfile: join(out, 'src', 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  minify: true,
  // The Activepieces engine finds the piece by its class name ("Piece"); minifying must keep names.
  keepNames: true,
  legalComments: 'none',
  logLevel: 'warning',
});

const published = {
  name: pkg.name,
  version: pkg.version,
  description: pkg.description,
  license: pkg.license,
  keywords: pkg.keywords,
  homepage: pkg.homepage,
  author: pkg.author,
  repository: pkg.repository,
  main: './src/index.js',
  dependencies: {},
  publishConfig: { access: 'public' },
  files: ['src/index.js', 'package.json', 'README.md', 'LICENSE.md'],
};
writeFileSync(join(out, 'package.json'), JSON.stringify(published, null, 2) + '\n');
copyFileSync(join(root, 'README.md'), join(out, 'README.md'));
copyFileSync(join(root, 'LICENSE.md'), join(out, 'LICENSE.md'));

if (process.argv.includes('--pack')) {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npm, ['pack', out, '--pack-destination', join(root, 'dist')], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}
console.log(`built ${pkg.name}@${pkg.version} -> dist/package/src/index.js`);
