import { build } from 'esbuild';
import { writeBSeries } from './src/designs/b-series.mjs';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
const { metafile } = await build({
  entryPoints: ['src/main.js', 'src/style.css'],
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2022', 'safari16'],
  outdir: 'dist',
  entryNames: '[name]-[hash]',
  assetNames: '[name]-[hash]',
  loader: { '.woff2': 'file' },
  legalComments: 'linked',
  metafile: true,
});
const built = Object.keys(metafile.outputs).map((p) => basename(p));
const pick = (re) => built.find((f) => re.test(f));
const html = readFileSync('src/index.html', 'utf8')
  .replace('%JS%', pick(/^main-.*\.js$/))
  .replace('%CSS%', pick(/^style-.*\.css$/));
writeFileSync('dist/index.html', html);
writeBSeries(html);
cpSync('src/icon.svg', 'dist/icon.svg');
writeFileSync('dist/robots.txt', 'User-agent: *\nDisallow: /\n');
